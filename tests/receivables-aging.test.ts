import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import { getCustomerReportData } from '@main/modules/customers/reports'
import { toMoneyInt } from '@shared/money'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const tx = ctx.sqlite.transaction(() => {
    for (const m of STARTUP_MIGRATIONS) {
      if (m.sql) ctx.sqlite.exec(m.sql)
      if (m.apply) m.apply(ctx.sqlite)
    }
  })
  tx()

  const nowIso = new Date().toISOString()
  const c = ctx.sqlite
    .prepare(`INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('C-AG', 'عميل التقادم', '', 0, ?)`)
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)
  return { ctx, customerId, nowIso }
}

function addInvoice(
  ctx: ReturnType<typeof setup>['ctx'],
  customerId: number,
  number: string,
  dueDate: string,
  totalEgp: number,
  paidEgp = 0
): void {
  ctx.sqlite
    .prepare(
      `INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
       VALUES (?, ?, 'issued', ?, ?, ?, ?)`
    )
    .run(number, customerId, toMoneyInt(totalEgp), toMoneyInt(paidEgp), dueDate, dueDate)
}

describe('تقادم مديونيات العملاء (حل 21)', () => {
  it('بيقسّم المفتوح على خانات ٠-٣٠ / ٣١-٦٠ / ٦١-٩٠ / أكثر من ٩٠', () => {
    const { ctx, customerId } = setup()
    const today = new Date()
    const iso = (daysAgo: number): string => {
      const d = new Date(today)
      d.setDate(d.getDate() - daysAgo)
      return d.toISOString().slice(0, 10)
    }
    addInvoice(ctx, customerId, 'INV-AG-1', iso(10), 100) // ٠-٣٠
    addInvoice(ctx, customerId, 'INV-AG-2', iso(45), 200) // ٣١-٦٠
    addInvoice(ctx, customerId, 'INV-AG-3', iso(75), 300) // ٦١-٩٠
    addInvoice(ctx, customerId, 'INV-AG-4', iso(150), 400) // أكثر من ٩٠
    addInvoice(ctx, customerId, 'INV-AG-5', iso(-20), 500) // غير مستحق بعد
    addInvoice(ctx, customerId, 'INV-AG-6', iso(40), 600, 600) // مسددة بالكامل: مستبعدة

    const report = getCustomerReportData(ctx.sqlite, 'admin', 'receivables_aging')
    const row = report.rows.find((r) => r.name === 'عميل التقادم') as Record<string, number>
    expect(row).toBeDefined()
    expect(row.d0_30Egp).toBe(100)
    expect(row.d31_60Egp).toBe(200)
    expect(row.d61_90Egp).toBe(300)
    expect(row.d90PlusEgp).toBe(400)
    expect(row.currentEgp).toBe(500)
    expect(row.totalEgp).toBe(1500)
    expect(report.columns.map((c) => c.key)).toContain('d90PlusEgp')
    ctx.sqlite.close()
  })

  it('الفاتورة المعكوسة مش بتدخل التقادم', () => {
    const { ctx, customerId } = setup()
    addInvoice(ctx, customerId, 'INV-AG-7', '2026-01-01', 250)
    ctx.sqlite.prepare(`UPDATE invoices SET status = 'reversed' WHERE invoice_number = 'INV-AG-7'`).run()
    const report = getCustomerReportData(ctx.sqlite, 'admin', 'receivables_aging')
    expect(report.rows.filter((r) => r.name === 'عميل التقادم')).toHaveLength(0)
    ctx.sqlite.close()
  })
})
