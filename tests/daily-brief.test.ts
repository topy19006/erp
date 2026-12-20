import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { toMoneyInt } from '@shared/money'
import { getDailyBrief, renderDailyBriefHtml } from '@main/modules/reports/dailyBrief'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  return { ctx, customerId: customer.id }
}

describe('الموجز اليومي (حل 25)', () => {
  it('بيجمع أوامر النهاردة والمحصّل والمتأخرات والتنبيهات', () => {
    const data = setup()
    const today = '2026-12-20'

    data.ctx.sqlite
      .prepare(
        `INSERT INTO production_orders
           (order_number, customer_id, department, status, start_date, due_date, qty,
            estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-T-001', ?, 'silk_screen', 'in_progress', '2026-12-15', ?, 100, 0, 0, 0, 0, 0, '2026-12-15T09:00:00Z')`
      )
      .run(data.customerId, today)

    data.ctx.sqlite
      .prepare(
        `INSERT INTO production_orders
           (order_number, customer_id, department, status, start_date, due_date, qty,
            estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-T-002', ?, 'dtf', 'in_progress', '2026-12-01', '2026-12-10', 50, 0, 0, 0, 0, 0, '2026-12-01T09:00:00Z')`
      )
      .run(data.customerId)

    const invoiceId = Number(
      data.ctx.sqlite
        .prepare(
          `INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
           VALUES ('INV-T-001', ?, 'issued', ?, ?, '2026-12-01', '2026-12-10')`
        )
        .run(data.customerId, toMoneyInt(1000), toMoneyInt(400)).lastInsertRowid
    )
    data.ctx.sqlite
      .prepare(
        `INSERT INTO invoice_payments (invoice_id, amount_int, method, paid_at)
         VALUES (?, ?, 'cash', ?)`
      )
      .run(invoiceId, toMoneyInt(400), `${today}T11:30:00`)

    const brief = getDailyBrief(data.ctx.sqlite, { date: today })

    expect(brief.date).toBe(today)
    expect(brief.ordersDueToday.map((o) => o.orderNumber)).toContain('PO-T-001')
    expect(brief.overdueOrders.map((o) => o.orderNumber)).toContain('PO-T-002')
    expect(brief.overdueOrders[0]!.daysLate).toBe(10)
    expect(brief.ordersInProgress).toBeGreaterThanOrEqual(2)

    const invoiceLine = brief.collections.find((c) => c.source === 'تحصيل فواتير')
    expect(invoiceLine?.amountEgp).toBeCloseTo(400, 2)
    expect(brief.collectedTotalEgp).toBeCloseTo(400, 2)

    expect(brief.overdueInvoices[0]!.invoiceNumber).toBe('INV-T-001')
    expect(brief.overdueInvoices[0]!.remainingEgp).toBeCloseTo(600, 2)
    expect(brief.totalReceivablesEgp).toBeGreaterThanOrEqual(600)
    expect(Array.isArray(brief.alerts)).toBe(true)
  })

  it('بيرندر صفحة عربية فيها كل الأقسام', () => {
    const data = setup()
    const brief = getDailyBrief(data.ctx.sqlite, { date: '2026-12-20' })
    const html = renderDailyBriefHtml(data.ctx.sqlite, brief)

    expect(html).toContain('الموجز اليومي')
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('أوامر النهاردة')
    expect(html).toContain('المحصّل النهاردة')
    expect(html).toContain('المتأخرات')
    expect(html).toContain('التنبيهات')
    expect(html).toContain('2026-12-20')
  })

  it('بيقول صريح إن مفيش أوامر النهاردة بدل جدول فاضي', () => {
    const data = setup()
    const brief = getDailyBrief(data.ctx.sqlite, { date: '2030-01-01' })
    const html = renderDailyBriefHtml(data.ctx.sqlite, brief)
    expect(brief.ordersDueToday).toHaveLength(0)
    expect(html).toContain('مفيش أوامر مستحقة النهاردة')
  })
})
