import { describe, it, expect } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts, postSystemJournalEntry } from '@main/modules/accounting/service'
import { buildVatReturn, VAT_LEGAL_REFERENCE } from '@main/modules/reports/vatReturn'
import { toMoneyInt } from '@shared/money'

/**
 * إقرار ض.ق.م: الضريبة من قيود اليومية المرحّلة، والتوزيع الشهري،
 * وبيانات المنشأة والنسبة من الإعدادات (مش محروقة في الكود).
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  // حساب ضريبة المدخلات (1330) مش في الدليل الافتراضي؛ بنتأكد إنه موجود قبل القيد
  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO accounts (code, name, account_type, balance_int)
       VALUES ('1330', 'ضريبة القيمة المضافة - مدخلات', 'asset', 0)`
    )
    .run()
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('CUS-VAT', 'عميل', '0100', 0, ?)`)
    .run(nowIso)
  const customerId = (
    ctx.sqlite.prepare(`SELECT id FROM customers WHERE code = 'CUS-VAT'`).get() as { id: number }
  ).id

  return { sqlite: ctx.sqlite, customerId }
}

describe('إقرار ضريبة القيمة المضافة', () => {
  it('بيجمع المخرجات والمدخلات بالشهور ويطلع الصافي صح', () => {
    const { sqlite, customerId } = setup()

    // فاتورة بيع في مارس: وعاء 10,000 وضريبة 1,400
    const inv = sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
         VALUES ('INV-VAT-1', ?, 'issued', ?, 0, '2026-03-10', '2026-04-10')`
      )
      .run(customerId, toMoneyInt(11400))
    sqlite
      .prepare(
        `INSERT INTO invoice_tax_details (invoice_id, subtotal_amount_int, vat_amount_int, vat_rate_pct_int)
         VALUES (?, ?, ?, 1400)`
      )
      .run(Number(inv.lastInsertRowid), toMoneyInt(10000), toMoneyInt(1400))

    // مصروف بضريبة مدخلات في مارس
    sqlite
      .prepare(
        `INSERT INTO expenses (title, category, amount_int, expense_date, vat_treatment, vat_amount_int, status, created_at)
         VALUES ('كهرباء', 'utilities', ?, '2026-03-12', 'taxable', ?, 'approved', ?)`
      )
      .run(toMoneyInt(3571), toMoneyInt(500), new Date().toISOString())

    // القيود المرحّلة: مخرجات 1,400 ومدخلات 500
    postSystemJournalEntry(sqlite, {
      entryDate: '2026-03-10',
      description: 'فاتورة بيع',
      referenceType: 'invoice',
      referenceId: 'INV-VAT-1',
      lines: [
        { accountCode: '1200', debitInt: toMoneyInt(1400), creditInt: 0 },
        { accountCode: '2300', debitInt: 0, creditInt: toMoneyInt(1400) }
      ]
    })
    postSystemJournalEntry(sqlite, {
      entryDate: '2026-03-12',
      description: 'كهرباء',
      referenceType: 'expense',
      referenceId: '1',
      lines: [
        { accountCode: '1330', debitInt: toMoneyInt(500), creditInt: 0 },
        { accountCode: '2100', debitInt: 0, creditInt: toMoneyInt(500) }
      ]
    })

    const report = buildVatReturn(sqlite, { fromDate: '2026-01-01', toDate: '2026-12-31' })
    expect(report.months).toHaveLength(12)
    const march = report.months.find((m) => m.month === '2026-03')
    expect(march).toBeDefined()
    expect(march?.outputVatInt).toBe(toMoneyInt(1400))
    expect(march?.inputVatInt).toBe(toMoneyInt(500))
    expect(march?.netVatInt).toBe(toMoneyInt(900))
    expect(march?.salesBaseInt).toBe(toMoneyInt(10000))
    expect(report.totals.netVatInt).toBe(toMoneyInt(900))
  })

  it('النسبة بتتقري من الإعدادات والمرجع القانوني بيظهر', () => {
    const { sqlite } = setup()
    sqlite.prepare(`UPDATE app_settings SET value = '15' WHERE key = 'vat_rate_pct'`).run()
    const report = buildVatReturn(sqlite, { fromDate: '2026-01-01', toDate: '2026-01-31' })
    expect(report.vatRatePct).toBe(15)
    expect(report.legalReference).toBe(VAT_LEGAL_REFERENCE)
    expect(VAT_LEGAL_REFERENCE).toContain('٦٧')
  })
})
