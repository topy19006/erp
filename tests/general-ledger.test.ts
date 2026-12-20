import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { getTrialBalance, postSystemJournalEntry } from '@main/modules/accounting/service'
import { getGeneralLedger } from '@main/modules/accounting/accStatements'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

function post(
  sqlite: Db,
  entryDate: string,
  referenceId: string,
  lines: Array<{ accountCode: string; debitInt: number; creditInt: number; department?: string }>
): void {
  postSystemJournalEntry(sqlite, {
    journalType: 'manual',
    entryDate,
    description: referenceId,
    referenceType: 'manual_journal',
    referenceId,
    lines
  })
}

describe('دفتر الأستاذ الكامل', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-gl-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.exec(`DELETE FROM journal_lines; DELETE FROM journal_entries; UPDATE accounts SET balance_int = 0;`)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يعرض الرصيد الافتتاحي والحركة والرصيد الختامي والرصيد الجاري', () => {
    post(sqlite, '2026-01-10', 'GL-JAN', [
      { accountCode: '1110', debitInt: 1000_0000, creditInt: 0 },
      { accountCode: '3100', debitInt: 0, creditInt: 1000_0000 }
    ])
    post(sqlite, '2026-02-05', 'GL-FEB-1', [
      { accountCode: '5220', debitInt: 300_0000, creditInt: 0 },
      { accountCode: '1110', debitInt: 0, creditInt: 300_0000 }
    ])
    post(sqlite, '2026-02-20', 'GL-FEB-2', [
      { accountCode: '5220', debitInt: 200_0000, creditInt: 0 },
      { accountCode: '1110', debitInt: 0, creditInt: 200_0000 }
    ])

    const ledger = getGeneralLedger(sqlite, '2026-02-01', '2026-02-28', { accountCode: '1110' })
    expect(ledger.accounts).toHaveLength(1)
    const bank = ledger.accounts[0]
    if (!bank) throw new Error('دفتر الأستاذ رجع بدون الحساب المطلوب')
    expect(formatMoney(bank.openingBalanceInt)).toBe('1000.00')
    expect(formatMoney(bank.periodDebitInt)).toBe('0.00')
    expect(formatMoney(bank.periodCreditInt)).toBe('500.00')
    expect(formatMoney(bank.closingBalanceInt)).toBe('500.00')
    expect(bank.movements).toHaveLength(2)
    expect(formatMoney(bank.movements[0]?.balanceAfterInt ?? 0)).toBe('700.00')
    expect(formatMoney(bank.movements[1]?.balanceAfterInt ?? 0)).toBe('500.00')
  })

  it('الرصيد الختامي يطابق ميزان المراجعة لنفس الحساب', () => {
    post(sqlite, '2026-03-01', 'GL-3', [
      { accountCode: '1200', debitInt: 400_0000, creditInt: 0 },
      { accountCode: '4100', debitInt: 0, creditInt: 400_0000 }
    ])
    const ledger = getGeneralLedger(sqlite, '2026-03-01', '2026-03-31', { accountCode: '1200' })
    const account = ledger.accounts[0]
    if (!account) throw new Error('دفتر الأستاذ رجع بدون حساب العملاء')
    const trial = getTrialBalance(sqlite).find((row) => row.code === '1200')
    if (!trial) throw new Error('حساب العملاء مش موجود في ميزان المراجعة')
    expect(account.closingBalanceInt).toBe(trial.balanceInt)
    expect(formatMoney(account.closingBalanceInt)).toBe('400.00')
  })

  it('يفلتر بمركز التكلفة ويستثني الحسابات بدون حركة في وضع كل الحسابات', () => {
    post(sqlite, '2026-04-02', 'GL-CC-1', [
      { accountCode: '5250', debitInt: 120_0000, creditInt: 0, department: 'sewing' },
      { accountCode: '1100', debitInt: 0, creditInt: 120_0000, department: 'sewing' }
    ])
    post(sqlite, '2026-04-03', 'GL-CC-2', [
      { accountCode: '5250', debitInt: 80_0000, creditInt: 0, department: 'dtf' },
      { accountCode: '1100', debitInt: 0, creditInt: 80_0000, department: 'dtf' }
    ])

    const sewingOnly = getGeneralLedger(sqlite, '2026-04-01', '2026-04-30', {
      accountCode: '5250',
      department: 'sewing'
    })
    const sewingAccount = sewingOnly.accounts[0]
    if (!sewingAccount) throw new Error('فلتر مركز التكلفة رجع بدون حساب')
    expect(formatMoney(sewingAccount.periodDebitInt)).toBe('120.00')

    const all = getGeneralLedger(sqlite, '2026-04-01', '2026-04-30')
    const codes = all.accounts.map((account) => account.code)
    expect(codes).toContain('5250')
    expect(codes).toContain('1100')
    expect(codes).not.toContain('5220')
  })
})
