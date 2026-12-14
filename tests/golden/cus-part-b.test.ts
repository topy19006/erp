import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import { savePartyMaster } from '@main/modules/customers/master'
import {
  addPartyActivityLog,
  getCustomer360,
  getCustomerReminders,
  searchCustomerDirectory
} from '@main/modules/customers/customer360'
import { getCustomerReportData } from '@main/modules/customers/reports'
import {
  exportCustomerReportToFile,
  exportCustomerStatementPdf,
  renderCustomerStatementHtml
} from '@main/services/cusReportsExport'

function setupCusPartBDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_cusb', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)
  return { ctx, userId, nowIso }
}

describe('CUS Part B — Customer 360, statement, aging, custody, reminders & PDF', () => {
  it('reconciles statement to ledger, computes aging buckets, lists all-department orders, and hides financials from operator', () => {
    const { ctx, userId, nowIso } = setupCusPartBDb()

    const p = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'company',
      name: 'عميل 360 الشامل',
      creditLimitEgp: 500,
      openingBalanceEgp: 200,
      openingBalanceType: 'debit',
      openingBalanceDate: '2026-01-01'
    })
    const custRow = ctx.sqlite
      .prepare(`SELECT legacy_customer_id AS custId FROM parties WHERE id = ?`)
      .get(p.id) as { custId: number }
    const custId = custRow.custId

    // All 4 departments
    for (const [idx, dept] of ['sewing', 'silkscreen', 'dtf', 'lc'].entries()) {
      ctx.sqlite
        .prepare(
          `INSERT INTO production_orders
             (order_number, customer_id, department, status, start_date, due_date, qty,
              estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
           VALUES (?, ?, ?, 'completed', '2026-11-01', '2026-11-10', 10, 500000, 500000, 1000000, 500000, 5000, ?)`
        )
        .run(`ORD-${dept}-${idx}`, custId, dept, nowIso)
    }

    // Invoices across aging buckets: 15 days ago (0-30), 45 days ago (31-60), 100 days ago (90+)
    const d15 = new Date(Date.now() - 15 * 86400000).toISOString().slice(0, 10)
    const d45 = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10)
    const d100 = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10)

    const i1 = ctx.sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
         VALUES ('INV-1', ?, 'issued', 1000000, 400000, '2026-10-01', ?)`
      )
      .run(custId, d15)
    ctx.sqlite
      .prepare(
        `INSERT INTO invoice_payments (invoice_id, amount_int, method, paid_at)
         VALUES (?, 400000, 'cash', '2026-10-06')`
      )
      .run(Number(i1.lastInsertRowid))

    ctx.sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
         VALUES ('INV-2', ?, 'issued', 500000, 0, '2026-09-01', ?)`
      )
      .run(custId, d45)
    ctx.sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
         VALUES ('INV-3', ?, 'issued', 300000, 0, '2026-07-01', ?)`
      )
      .run(custId, d100)

    const c360 = getCustomer360(ctx.sqlite, 'admin', p.id)
    expect(c360.orders).toHaveLength(4)
    expect(c360.orders.map((o) => o.department).sort()).toEqual(['dtf', 'lc', 'sewing', 'silkscreen'])

    // Ledger closing balance = opening (200 EGP) + 100 + 50 + 30 - 40 = 340 EGP = 3,400,000
    expect(c360.financial.statementClosingBalanceInt).toBe(3400000)
    expect(c360.overview.balanceInt).toBe(3400000)

    // Aging buckets
    expect(c360.financial.aging!.b0_30).toBe(600000)
    expect(c360.financial.aging!.b31_60).toBe(500000)
    expect(c360.financial.aging!.b90Plus).toBe(300000)

    // Operator role cannot see financials or profit
    const op360 = getCustomer360(ctx.sqlite, 'operator', p.id)
    expect(op360.overview.balanceInt).toBeNull()
    expect(op360.financial.statement).toHaveLength(0)
    expect(op360.orders[0]!.profitInt).toBeNull()
  })

  it('reconciles custody tab to inventory custody balances, triggers reminders & dormant rule, and generates A4 PDF at Arabic path', async () => {
    const { ctx, userId, nowIso } = setupCusPartBDb()

    const p = savePartyMaster(ctx.sqlite, userId, {
      partyRole: 'customer',
      partyType: 'company',
      name: 'عميل العهدة والخمول',
      creditLimitEgp: 100,
      openingBalanceEgp: 250,
      openingBalanceType: 'debit'
    })
    const custId = (
      ctx.sqlite.prepare(`SELECT legacy_customer_id AS custId FROM parties WHERE id = ?`).get(p.id) as {
        custId: number
      }
    ).custId

    // Receive customer custody item via inventory service
    ctx.sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
         VALUES ('FAB-CUST', 'قماش أمانة', 'متر', 'fabric', 0, 0, 0, 0, ?)`
      )
      .run(nowIso)
    const itemId = (ctx.sqlite.prepare(`SELECT id FROM items WHERE sku = 'FAB-CUST'`).get() as { id: number }).id

    executeInventoryOperation(ctx.sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'customer',
      ownerCustomerId: custId,
      qty: 50,
      unitCost: 0,
      deliveryNoteNo: 'DN-1',
      reason: 'استلام أمانة عميل',
      colorLot: '',
      paymentMethod: 'cash'
    })

    // Age custody updated_at by 45 days to trigger cus_custody_alert_days (30)
    const oldDate = new Date(Date.now() - 45 * 86400000).toISOString()
    ctx.sqlite
      .prepare(`UPDATE stock_balances SET updated_at = ? WHERE owner_customer_id = ?`)
      .run(oldDate, custId)

    // Add due follow-up activity
    addPartyActivityLog(ctx.sqlite, userId, {
      partyId: p.id,
      activityType: 'call',
      summary: 'متابعة تحصيل',
      followUpDate: '2026-01-01'
    })

    const c360 = getCustomer360(ctx.sqlite, 'admin', p.id)
    expect(c360.custody.reconciliation.receivedInt).toBe(50000)
    expect(c360.custody.reconciliation.remainingInt).toBe(50000)
    expect(c360.custody.balances).toHaveLength(1)

    const dirSearch = searchCustomerDirectory(ctx.sqlite, 'admin', { hasCustody: true })
    expect(dirSearch.some((x) => x.id === p.id)).toBe(true)

    const rem = getCustomerReminders(ctx.sqlite)
    expect(rem.followUps.length).toBeGreaterThanOrEqual(1)
    expect(rem.overCredit.length).toBeGreaterThanOrEqual(1)
    expect(rem.oldCustody.length).toBeGreaterThanOrEqual(1)

    // Dormant customer report (no orders)
    const dormant = getCustomerReportData(ctx.sqlite, 'admin', 'dormant_customers')
    expect(dormant.rows.some((r) => r.name === 'عميل العهدة والخمول')).toBe(true)

    // Statement HTML must have no internal costs
    const html = renderCustomerStatementHtml(ctx.sqlite, p.id)
    expect(html.replace(/<style[\s\S]*?<\/style>/gi, '')).not.toMatch(/تكلفة|هامش|cost|margin/i)

    const dir = mkdtempSync(join(tmpdir(), 'cus-pdf-'))
    const arabicPdf = join(dir, 'كشف-حساب-عميل.pdf')
    await exportCustomerStatementPdf(ctx.sqlite, p.id, arabicPdf)
    expect(statSync(arabicPdf).size).toBeGreaterThan(50)

    const xlsxPath = join(dir, 'تقرير-العملاء.xlsx')
    await exportCustomerReportToFile(ctx.sqlite, 'admin', 'top_customers', 'xlsx', xlsxPath)
    expect(statSync(xlsxPath).size).toBeGreaterThan(100)
  })
})
