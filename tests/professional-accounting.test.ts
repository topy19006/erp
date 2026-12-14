import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { mkdtempSync, rmSync } from 'fs'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  createAndIssueInvoice,
  createManualJournal,
  getAccountLedger,
  getAccountingSummary,
  getTrialBalance,
  listJournalEntries,
  recordInvoicePayment,
  reverseInvoice
} from '@main/modules/accounting/service'
import { createExpense, softDeleteExpense } from '@main/modules/expenses/service'
import { formatMoney } from '@shared/money'

describe('Professional accounting workflow', () => {
  let tempDir: string
  let dbPath: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-professional-accounting-'))
    dbPath = join(tempDir, 'allam.db')
    const { sqlite } = openDatabase(dbPath)
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.close()
  })

  afterEach(() => rmSync(tempDir, { recursive: true, force: true }))

  it('posts VAT, bank collections, and auditable invoice reversals without breaking trial balance', () => {
    const { sqlite } = openDatabase(dbPath)
    const invoice = createAndIssueInvoice(sqlite, 1, {
      invoiceNumber: 'INV-VAT-001',
      customerId: 1,
      totalAmount: 1000,
      vatRate: 14,
      dueDate: '2026-12-31'
    })
    expect(formatMoney(invoice.subtotalAmountInt)).toBe('1000.00')
    expect(formatMoney(invoice.vatAmountInt)).toBe('140.00')
    expect(formatMoney(invoice.totalAmountInt)).toBe('1140.00')

    recordInvoicePayment(sqlite, 1, { invoiceId: invoice.id, amount: 400, method: 'bank' })
    reverseInvoice(sqlite, 1, invoice.id)

    const trial = getTrialBalance(sqlite)
    expect(trial.reduce((sum, row) => sum + row.debitBalanceInt, 0)).toBe(
      trial.reduce((sum, row) => sum + row.creditBalanceInt, 0)
    )
    expect(listJournalEntries(sqlite).filter((entry) => entry.referenceId === String(invoice.id)).length).toBeGreaterThanOrEqual(3)
    sqlite.close()
  })

  it('keeps manual journals and expense reversals visible in the ledger', () => {
    const { sqlite } = openDatabase(dbPath)
    createManualJournal(sqlite, 1, {
      entryNumber: 'JE-MANUAL-001',
      description: 'إثبات إيراد متنوع',
      entryDate: '2026-11-27',
      lines: [
        { accountCode: '1100', debit: 250, credit: 0 },
        { accountCode: '4200', debit: 0, credit: 250 }
      ]
    })
    const expense = createExpense(sqlite, 1, {
      title: 'صيانة دورية',
      category: 'maintenance',
      amount: 150,
      paymentMethod: 'cash',
      expenseDate: '2026-11-27',
      notes: ''
    })
    softDeleteExpense(sqlite, 1, expense.id)

    const cashAccount = getTrialBalance(sqlite).find((account) => account.code === '1100')!
    const ledger = getAccountLedger(sqlite, cashAccount.id)
    expect(ledger.movements.some((movement) => movement.entryNumber === 'JE-MANUAL-001')).toBe(true)
    expect(getAccountingSummary(sqlite).trialDifferenceInt).toBe(0)
    sqlite.close()
  })
})
