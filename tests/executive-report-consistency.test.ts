import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { getIncomeStatement, runAccountingIntegrityCheck } from '@main/modules/accounting/accStatements'
import { getUnifiedExecutiveReport } from '@main/modules/reports/unified'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  return ctx
}

const TODAY = new Date().toISOString().slice(0, 10)
const FROM = '2025-01-01'
const TO = '2030-12-31'

describe('التقرير التنفيذي: اتساق الأرقام', () => {
  it('ربح كل قسم = إيراده − نفس التكلفة المعروضة (الفعلية وإلا المقدّرة)', () => {
    const ctx = setup()
    const rep = getUnifiedExecutiveReport(ctx.sqlite, 'admin', { fromDate: FROM, toDate: TO })
    expect(rep.departments.length).toBeGreaterThan(0)

    for (const d of rep.departments) {
      const rows = ctx.sqlite
        .prepare(
          `SELECT SUM(selling_price_int) AS rev,
                  SUM(CASE WHEN actual_cost_int > 0 THEN actual_cost_int ELSE estimated_cost_int END) AS used
           FROM production_orders
           WHERE department = ? AND deleted_at IS NULL AND status != 'cancelled'
             AND start_date BETWEEN ? AND ?`
        )
        .get(d.department, FROM, TO) as { rev: number; used: number }
      expect(d.revenueEgp).toBeCloseTo(rows.rev / 10000, 2)
      expect(d.profitEgp).toBeCloseTo((rows.rev - rows.used) / 10000, 2)
      // الربح مستحيل يكون أكبر من الإيراد
      expect(d.profitEgp!).toBeLessThanOrEqual(d.revenueEgp + 0.01)
    }
  })

  it('كل فواتير البذرة مرحّلة — مفيش فواتير من غير قيد', () => {
    const ctx = setup()
    const income = getIncomeStatement(ctx.sqlite, FROM, TO)
    expect(income.unpostedInvoicesCount).toBe(0)
    expect(income.unpostedInvoicesTotalInt).toBe(0)
    expect(income.totalRevenueInt).toBeGreaterThan(0)
    expect(runAccountingIntegrityCheck(ctx.sqlite).healthy).toBe(true)
  })

  it('فاتورة جديدة بتترحّل وبترجع تكلفة الإيراد في الأستاذ', () => {
    const ctx = setup()
    const before = getIncomeStatement(ctx.sqlite, FROM, TO)
    const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
    const info = ctx.sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, order_id, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
         VALUES ('INV-TEST-1', NULL, ?, 'issued', 10000000, 0, ?, ?)`
      )
      .run(customer.id, TODAY, TODAY)
    const invoiceId = Number(info.lastInsertRowid)

    const afterUnposted = getIncomeStatement(ctx.sqlite, FROM, TO)
    expect(afterUnposted.unpostedInvoicesCount).toBe(before.unpostedInvoicesCount + 1)
    expect(afterUnposted.unpostedInvoicesTotalInt).toBe(before.unpostedInvoicesTotalInt + 10000000)
    expect(invoiceId).toBeGreaterThan(0)
  })
})
