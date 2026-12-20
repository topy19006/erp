import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  createAndIssueInvoice,
  getTrialBalance,
  listInvoices,
  reverseInvoice
} from '@main/modules/accounting/service'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

/** صافي مدين/دائن حساب معين على قيود فاتورة محددة (أو قيود عكسها). */
function invoiceAccount(
  sqlite: Db,
  invoiceId: number,
  accountCode: string,
  referenceTypes: string[] = ['invoice']
): { dr: number; cr: number } {
  const placeholders = referenceTypes.map(() => '?').join(',')
  return sqlite
    .prepare(
      `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE je.reference_id = ? AND je.reference_type IN (${placeholders}) AND a.code = ?`
    )
    .get(String(invoiceId), ...referenceTypes, accountCode) as { dr: number; cr: number }
}

function assertTrialBalanced(sqlite: Db): void {
  const trial = getTrialBalance(sqlite)
  const debit = trial.reduce((sum, row) => sum + row.debitBalanceInt, 0)
  const credit = trial.reduce((sum, row) => sum + row.creditBalanceInt, 0)
  expect(debit).toBe(credit)
}

function firstCustomerId(sqlite: Db): number {
  const row = sqlite
    .prepare(`SELECT id FROM customers WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`)
    .get() as { id: number } | undefined
  if (row) return row.id
  const info = sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES (?, ?, ?, 0, ?)`
    )
    .run('T-DISC', 'عميل خصم', '01000000000', new Date().toISOString())
  return Number(info.lastInsertRowid)
}

describe('خصم وإضافة الفاتورة وأثرهما على الضريبة والقيد', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-invoice-discount-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    // بيانات البذرة فيها قيود افتتاحية؛ الاختبارات بتحسب من الصفر فبنفضّي الدفاتر
    sqlite.exec(
      `DELETE FROM journal_lines; DELETE FROM journal_entries; UPDATE accounts SET balance_int = 0;`
    )
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يحسب نسبة الخصم قبل الضريبة ويرحّل قيداً متوازناً', () => {
    const customerId = firstCustomerId(sqlite)
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId,
      totalAmount: 1000,
      vatRate: 14,
      discountKind: 'percent',
      discountValue: 10,
      dueDate: '2026-12-31'
    })

    // 1000 - 10% = 900 خاضعة للضريبة، ضريبة 14% = 126، الإجمالي 1026
    expect(formatMoney(invoice.discountAmountInt)).toBe('100.00')
    expect(formatMoney(invoice.subtotalAmountInt)).toBe('900.00')
    expect(formatMoney(invoice.vatAmountInt)).toBe('126.00')
    expect(formatMoney(invoice.totalAmountInt)).toBe('1026.00')

    // القيد نفسه: ذمم مدين بالإجمالي، إيراد بالصافي، ضريبة على الوعاء بعد الخصم
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '1200').dr)).toBe('1026.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '4100').cr)).toBe('900.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '2300').cr)).toBe('126.00')
    assertTrialBalanced(sqlite)
  })

  it('يخصم مبلغاً ثابتاً ويضيف الشحن للوعاء الضريبي في حساب مستقل', () => {
    const customerId = firstCustomerId(sqlite)
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId,
      totalAmount: 500,
      vatRate: 14,
      discountKind: 'amount',
      discountValue: 50,
      additionAmount: 25,
      additionNote: 'شحن',
      dueDate: '2026-12-31'
    })

    // 500 - 50 + 25 = 475 خاضعة للضريبة، ضريبة 66.5، الإجمالي 541.5
    expect(formatMoney(invoice.discountAmountInt)).toBe('50.00')
    expect(formatMoney(invoice.additionAmountInt)).toBe('25.00')
    expect(formatMoney(invoice.subtotalAmountInt)).toBe('450.00')
    expect(formatMoney(invoice.vatAmountInt)).toBe('66.50')
    expect(formatMoney(invoice.totalAmountInt)).toBe('541.50')
    expect(invoice.additionNote).toBe('شحن')

    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '4100').cr)).toBe('450.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '4200').cr)).toBe('25.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '2300').cr)).toBe('66.50')
    assertTrialBalanced(sqlite)
  })

  it('يوزّع خصم الفاتورة على السطور نسبياً ومجموع السطور يساوي الإيراد', () => {
    const customerId = firstCustomerId(sqlite)
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId,
      vatRate: 14,
      dueDate: '2026-12-31',
      lines: [
        { description: 'قماش قطن', unit: 'متر', quantity: 100, unitPrice: 10, discount: 0 },
        { description: 'قماش كتان', unit: 'متر', quantity: 50, unitPrice: 20, discount: 0 }
      ],
      // مجموع السطور 2000، خصم 200 = 10% => كل سطر يتحمّل 10%
      discountKind: 'percent',
      discountValue: 10,
      additionAmount: 100,
      additionNote: 'شحن'
    })

    expect(formatMoney(invoice.subtotalAmountInt)).toBe('1800.00')
    expect(formatMoney(invoice.discountAmountInt)).toBe('200.00')
    // الوعاء الضريبي = 1800 + 100 = 1900، ضريبة 14% = 266، الإجمالي = 2166
    expect(formatMoney(invoice.vatAmountInt)).toBe('266.00')
    expect(formatMoney(invoice.totalAmountInt)).toBe('2166.00')

    const lineNets = invoice.lines.map((line) => line.netInt)
    expect(lineNets).toEqual([9000000, 9000000]) // ٩٠٠٫٠٠ ج بمقياس MONEY_SCALE (١٠٠٠٠)
    expect(lineNets.reduce((sum, value) => sum + value, 0)).toBe(invoice.subtotalAmountInt)

    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '4100').cr)).toBe('1800.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '4200').cr)).toBe('100.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '2300').cr)).toBe('266.00')
    expect(formatMoney(invoiceAccount(sqlite, invoice.id, '1200').dr)).toBe('2166.00')
    assertTrialBalanced(sqlite)
  })

  it('يرفض إجمالي معلن مش مطابق لمجموع السطور', () => {
    const customerId = firstCustomerId(sqlite)
    expect(() =>
      createAndIssueInvoice(sqlite, 1, {
        customerId,
        totalAmount: 999,
        vatRate: 14,
        dueDate: '2026-12-31',
        lines: [
          { description: 'قماش', unit: 'متر', quantity: 10, unitPrice: 10, discount: 0 }
        ]
      })
    ).toThrow(/مش مطابق لمجموع السطور/)
  })

  it('يرفض خصماً أكبر من قيمة الفاتورة ونسبة أكبر من 100', () => {
    const customerId = firstCustomerId(sqlite)
    expect(() =>
      createAndIssueInvoice(sqlite, 1, {
        customerId,
        totalAmount: 100,
        vatRate: 14,
        discountKind: 'amount',
        discountValue: 150,
        dueDate: '2026-12-31'
      })
    ).toThrow(/الخصم أكبر من قيمة الفاتورة/)

    expect(() =>
      createAndIssueInvoice(sqlite, 1, {
        customerId,
        totalAmount: 100,
        vatRate: 14,
        discountKind: 'percent',
        discountValue: 120,
        dueDate: '2026-12-31'
      })
    ).toThrow(/نسبة الخصم/)
  })

  it('عكس الفاتورة يرجّع الخصم والإضافة ويسيب الميزان متوازن', () => {
    const customerId = firstCustomerId(sqlite)
    const invoice = createAndIssueInvoice(sqlite, 1, {
      customerId,
      totalAmount: 800,
      vatRate: 14,
      discountKind: 'percent',
      discountValue: 5,
      additionAmount: 40,
      additionNote: 'خدمات تغليف',
      dueDate: '2026-12-31'
    })
    reverseInvoice(sqlite, 1, invoice.id)

    // العكس يصفّر صافي الفاتورة والقيود العكسية على كل حساب
    const both = ['invoice', 'invoice_reversal']
    for (const code of ['1200', '4100', '4200', '2300']) {
      const row = invoiceAccount(sqlite, invoice.id, code, both)
      expect(row.dr - row.cr).toBe(0)
    }
    assertTrialBalanced(sqlite)

    const listed = listInvoices(sqlite).find((row) => row.id === invoice.id)
    expect(listed?.status).toBe('reversed')
    expect(listed?.discountKind).toBe('percent')
  })
})
