import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { createAndIssueInvoice, listInvoiceLines, listInvoices } from '@main/modules/accounting/service'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'

type Db = ReturnType<typeof openDatabase>['sqlite']

function customerId(sqlite: Db): number {
  const row = sqlite.prepare(`SELECT id FROM customers WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`).get() as
    | { id: number }
    | undefined
  if (row) return row.id
  const info = sqlite
    .prepare(`INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES (?, ?, ?, 0, ?)`)
    .run('T-CUST', 'عميل اختبار', '01000000000', new Date().toISOString())
  return Number(info.lastInsertRowid)
}

describe('سطور الفاتورة (snapshot وقت الإصدار)', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-inv-lines-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('بيحسب الإجماليات من السطور ويكتب القيد من مجموعها', () => {
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId: customerId(sqlite),
      dueDate: '2026-12-31',
      vatRate: 14,
      lines: [
        { description: 'تيشيرت قطن', quantity: 3, unitPrice: 100, unit: 'قطعة', itemCode: 'EG-1-TS' },
        { description: 'طباعة سلك', quantity: 2, unitPrice: 50, discount: 10, unit: 'قطعة' }
      ]
    })

    // 300 + (100 − 10) = 390 قبل الضريبة، والضريبة 14% = 54.6
    expect(invoice.subtotalAmountInt).toBe(390 * 10000)
    expect(invoice.vatAmountInt).toBe(54.6 * 10000)
    expect(invoice.totalAmountInt).toBe(444.6 * 10000)

    const lines = listInvoiceLines(sqlite, invoice.id)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({
      lineNo: 1,
      description: 'تيشيرت قطن',
      itemCode: 'EG-1-TS',
      unit: 'قطعة',
      qtyX1000: 3000,
      unitPriceInt: 100 * 10000,
      netInt: 300 * 10000,
      vatInt: 42 * 10000,
      totalInt: 342 * 10000,
      source: 'manual'
    })
    expect(lines[1]).toMatchObject({ discountInt: 10 * 10000, netInt: 90 * 10000, vatInt: 12.6 * 10000 })

    const entry = sqlite
      .prepare(`SELECT id FROM journal_entries WHERE reference_type = 'invoice' AND reference_id = ?`)
      .get(String(invoice.id)) as { id: number } | undefined
    expect(entry).toBeTruthy()
    const journal = sqlite
      .prepare(
        `SELECT a.code AS code, SUM(jl.debit_int) AS debit, SUM(jl.credit_int) AS credit
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         WHERE jl.journal_entry_id = ? GROUP BY a.code`
      )
      .all(entry!.id) as Array<{ code: string; debit: number; credit: number }>
    const byCode = new Map(journal.map((row) => [row.code, row]))
    expect(byCode.get('1200')?.debit).toBe(444.6 * 10000)
    expect(byCode.get('4100')?.credit).toBe(390 * 10000)
    expect(byCode.get('2300')?.credit).toBe(54.6 * 10000)
    const totalDebit = journal.reduce((sum, row) => sum + row.debit, 0)
    const totalCredit = journal.reduce((sum, row) => sum + row.credit, 0)
    expect(totalDebit).toBe(totalCredit)

    const tax = sqlite
      .prepare(`SELECT subtotal_amount_int AS subtotal, vat_amount_int AS vat FROM invoice_tax_details WHERE invoice_id = ?`)
      .get(invoice.id) as { subtotal: number; vat: number }
    expect(tax.subtotal).toBe(390 * 10000)
    expect(tax.vat).toBe(54.6 * 10000)
  })

  it('فاتورة بإجمالي بس (شاشة قديمة) بتاخد سطر مشتق واحد بنفس أرقامها', () => {
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId: customerId(sqlite),
      dueDate: '2026-12-31',
      totalAmount: 1000,
      vatRate: 14
    })

    expect(invoice.subtotalAmountInt).toBe(1000 * 10000)
    expect(invoice.vatAmountInt).toBe(140 * 10000)
    expect(invoice.totalAmountInt).toBe(1140 * 10000)
    const lines = listInvoiceLines(sqlite, invoice.id)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ lineNo: 1, source: 'derived', netInt: 1000 * 10000, vatInt: 140 * 10000 })
  })

  it('بترفض فاتورة إجماليها مش مطابق لمجموع سطورها', () => {
    expect(() =>
      createAndIssueInvoice(sqlite, 1, {
        customerId: customerId(sqlite),
        dueDate: '2026-12-31',
        totalAmount: 500,
        vatRate: 14,
        lines: [{ description: 'بند', quantity: 1, unitPrice: 400 }]
      })
    ).toThrow(/مش مطابق/)
  })

  it('بترفض خصم أكبر من قيمة السطر', () => {
    expect(() =>
      createAndIssueInvoice(sqlite, 1, {
        customerId: customerId(sqlite),
        dueDate: '2026-12-31',
        vatRate: 14,
        lines: [{ description: 'بند', quantity: 1, unitPrice: 100, discount: 150 }]
      })
    ).toThrow(/أكبر من قيمته/)
  })

  it('الترحيل بيملأ الفواتير القديمة بسطر واحد من بيانات الضريبة', () => {
    const customer = customerId(sqlite)
    const info = sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, order_id, production_order_id, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
         VALUES (?, NULL, NULL, ?, 'issued', ?, 0, ?, ?)`
      )
      .run('INV-LEGACY-1', customer, 1140 * 10000, '2026-01-05', '2026-02-05')
    const legacyId = Number(info.lastInsertRowid)
    sqlite
      .prepare(`INSERT INTO invoice_tax_details (invoice_id, subtotal_amount_int, vat_amount_int, vat_rate_pct_int) VALUES (?, ?, ?, ?)`)
      .run(legacyId, 1000 * 10000, 140 * 10000, 14 * 10000)

    const migration = STARTUP_MIGRATIONS.find((item) => item.id === '034_invoice_lines')
    expect(migration?.sql).toBeTruthy()
    sqlite.exec(migration!.sql!)

    const lines = listInvoiceLines(sqlite, legacyId)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      lineNo: 1,
      source: 'legacy_backfill',
      netInt: 1000 * 10000,
      vatInt: 140 * 10000,
      totalInt: 1140 * 10000
    })

    // إعادة تشغيل نفس الترحيل مايضيفش سطر تاني
    sqlite.exec(migration!.sql!)
    expect(listInvoiceLines(sqlite, legacyId)).toHaveLength(1)
  })

  it('listInvoices بترجّع سطور كل فاتورة مربوطة بها', () => {
    const customer = customerId(sqlite)
    const before = sqlite.prepare(`SELECT COALESCE(MAX(id), 0) AS maxId FROM invoices`).get() as { maxId: number }
    createAndIssueInvoice(sqlite, 1, {
      customerId: customer,
      dueDate: '2026-12-31',
      vatRate: 14,
      lines: [{ description: 'أ', quantity: 1, unitPrice: 10 }]
    })
    createAndIssueInvoice(sqlite, 1, {
      customerId: customer,
      dueDate: '2026-12-31',
      vatRate: 0,
      lines: [
        { description: 'ب', quantity: 1, unitPrice: 20 },
        { description: 'ج', quantity: 1, unitPrice: 30 }
      ]
    })
    const invoices = listInvoices(sqlite).filter((invoice) => invoice.id > before.maxId)
    expect(invoices).toHaveLength(2)
    expect(invoices.map((invoice) => invoice.lines.length).sort()).toEqual([1, 2])
  })
})
