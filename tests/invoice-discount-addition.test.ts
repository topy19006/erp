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

/** رصيد حساب بالكود من ميزان المراجعة (بالقرش). */
function accountBalance(sqlite: Db, code: string): number {
  const row = sqlite
    .prepare(`SELECT balance_int AS balanceInt FROM accounts WHERE code = ?`)
    .get(code) as { balanceInt: number } | undefined
  return row?.balanceInt ?? 0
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
    sqlite.exec(`DELETE FROM journal_lines; DELETE FROM journal_entries; UPDATE accounts SET balance_int = 0;`)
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
    expect(formatMoney(invoice.subtotalAmountInt)).toBe('1000.00')
    expect(formatMoney(invoice.discountAmountInt)).toBe('100.00')
    expect(formatMoney(invoice.vatAmountInt)).toBe('126.00')
    expect(formatMoney(invoice.totalAmountInt)).toBe('1026.00')

    expect(formatMoney(accountBalance(sqlite, '1200'))).toBe('1026.00')
    expect(formatMoney(accountBalance(sqlite, '4100'))).toBe('900.00')
    expect(formatMoney(accountBalance(sqlite, '2300'))).toBe('126.00')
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
    expect(formatMoney(invoice.vatAmountInt)).toBe('66.50')
    expect(formatMoney(invoice.totalAmountInt)).toBe('541.50')
    expect(invoice.additionNote).toBe('شحن')

    expect(formatMoney(accountBalance(sqlite, '4100'))).toBe('450.00')
    expect(formatMoney(accountBalance(sqlite, '4200'))).toBe('25.00')
    expect(formatMoney(accountBalance(sqlite, '2300'))).toBe('66.50')
    assertTrialBalanced(sqlite)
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

    expect(formatMoney(accountBalance(sqlite, '4100'))).toBe('0.00')
    expect(formatMoney(accountBalance(sqlite, '4200'))).toBe('0.00')
    expect(formatMoney(accountBalance(sqlite, '2300'))).toBe('0.00')
    expect(formatMoney(accountBalance(sqlite, '1200'))).toBe('0.00')
    assertTrialBalanced(sqlite)

    const listed = listInvoices(sqlite).find((row) => row.id === invoice.id)
    expect(listed?.status).toBe('reversed')
    expect(listed?.discountKind).toBe('percent')
  })
})
