import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import { getGeneralLedger } from '@main/modules/accounting/accStatements'
import { getCashFlowStatement } from '@main/modules/accounting/cashFlow'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

describe('تاريخ القيد هو تاريخ الفترة', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-entry-date-'))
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

  it('قيد بتاريخ قديم بيتسجل بتاريخه ويتحسب في فترته', () => {
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      entryDate: '2026-02-10',
      description: 'إيراد فبراير',
      referenceType: 'manual_journal',
      referenceId: 'DATED-1',
      lines: [
        { accountCode: '1100', debitInt: 500_0000, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 500_0000 }
      ]
    })

    const stored = sqlite
      .prepare(`SELECT created_at AS createdAt FROM journal_entries WHERE reference_id = 'DATED-1'`)
      .get() as { createdAt: string }
    expect(stored.createdAt.slice(0, 10)).toBe('2026-02-10')

    const ledger = getGeneralLedger(sqlite, '2026-02-01', '2026-02-28', { accountCode: '1100' })
    const cashAccount = ledger.accounts[0]
    if (!cashAccount) throw new Error('دفتر الأستاذ رجع بدون حساب الخزينة')
    expect(formatMoney(cashAccount.periodDebitInt)).toBe('500.00')
    expect(formatMoney(cashAccount.closingBalanceInt)).toBe('500.00')

    const flow = getCashFlowStatement(sqlite, '2026-02-01', '2026-02-28')
    expect(formatMoney(flow.totalOperatingInt)).toBe('500.00')
    expect(formatMoney(flow.netChangeInt)).toBe('500.00')
    expect(flow.checkDifferenceInt).toBe(0)
  })

  it('قيد بلا تاريخ بياخد تاريخ اليوم', () => {
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: 'قيد اليوم',
      referenceType: 'manual_journal',
      referenceId: 'DATED-2',
      lines: [
        { accountCode: '1100', debitInt: 100_0000, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 100_0000 }
      ]
    })
    const stored = sqlite
      .prepare(`SELECT created_at AS createdAt FROM journal_entries WHERE reference_id = 'DATED-2'`)
      .get() as { createdAt: string }
    expect(stored.createdAt.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10))
  })
})
