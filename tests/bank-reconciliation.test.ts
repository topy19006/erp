import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { getTrialBalance, postSystemJournalEntry } from '@main/modules/accounting/service'
import {
  autoMatchReconciliation,
  getReconciliationSummary,
  importBankStatement,
  listBookCandidates,
  listReconciliationLines,
  matchStatementLine,
  parseBankStatementAmount,
  parseBankStatementDate,
  parseBankStatementFile,
  postReconciliationAdjustment,
  unmatchStatementLine
} from '@main/modules/accounting/bankReconciliation'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

function assertTrialBalanced(sqlite: Db): void {
  const trial = getTrialBalance(sqlite)
  const debit = trial.reduce((sum, row) => sum + row.debitBalanceInt, 0)
  const credit = trial.reduce((sum, row) => sum + row.creditBalanceInt, 0)
  expect(debit).toBe(credit)
}

function bankBalance(sqlite: Db): number {
  const row = sqlite.prepare(`SELECT balance_int AS b FROM accounts WHERE code = '1110'`).get() as {
    b: number
  }
  return row.b
}

describe('المطابقة البنكية', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-bank-recon-'))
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

  it('يفهم تواريخ ومبالغ الكشف بصيغ البنوك المختلفة', () => {
    expect(parseBankStatementDate('2026-03-05')).toBe('2026-03-05')
    expect(parseBankStatementDate('05/03/2026')).toBe('2026-03-05')
    expect(parseBankStatementDate('5-3-2026')).toBe('2026-03-05')
    expect(parseBankStatementDate('كلام')).toBeNull()

    expect(parseBankStatementAmount('1,234.56')).toBe(1234.56)
    expect(parseBankStatementAmount('(500.00)')).toBe(-500)
    expect(parseBankStatementAmount('-250')).toBe(-250)
    expect(parseBankStatementAmount('1.234,50')).toBe(1234.5)
    expect(parseBankStatementAmount('')).toBeNull()
  })

  it('يقرأ كشف CSV برؤوس عربية (مدين/دائن)', async () => {
    const file = join(tempDir, 'statement.csv')
    writeFileSync(
      file,
      [
        'التاريخ,البيان,المرجع,مدين,دائن',
        '01/03/2026,تحويل من الخزينة,TR-1,,1500.00',
        '03/03/2026,مصاريف بنكية,BK-9,120.00,'
      ].join('\n'),
      'utf8'
    )
    const parsed = await parseBankStatementFile(file)
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]).toMatchObject({ txDate: '2026-03-01', amountEgp: 1500, reference: 'TR-1' })
    expect(parsed.rows[1]).toMatchObject({ txDate: '2026-03-03', amountEgp: -120 })
    expect(parsed.skipped).toHaveLength(0)
  })

  it('يطابق البند الآلي مع قيد البنك ويترك الباقي للمراجعة', () => {
    // تحويل من الخزينة للبنك 1500 في 2026-03-01
    postSystemJournalEntry(sqlite, {
      journalType: 'manual',
      entryDate: '2026-03-01',
      description: 'تحويل من الخزينة إلى البنك',
      referenceType: 'manual_journal',
      referenceId: 'TR-1',
      lines: [
        { accountCode: '1110', debitInt: 1_500_0000, creditInt: 0 },
        { accountCode: '1100', debitInt: 0, creditInt: 1_500_0000 }
      ]
    })

    const { reconciliationId, matched } = importBankStatement(sqlite, 1, 'accountant', {
      bankAccountCode: '1110',
      periodFrom: '2026-03-01',
      periodTo: '2026-03-31',
      statementOpeningEgp: 0,
      statementClosingEgp: 1380,
      fileName: 'statement.csv',
      rows: [
        { txDate: '2026-03-02', description: 'تحويل من الخزينة', reference: 'TR-1', amountEgp: 1500 },
        { txDate: '2026-03-03', description: 'مصاريف بنكية', reference: 'BK-9', amountEgp: -120 }
      ]
    })

    expect(matched).toBe(1)
    const lines = listReconciliationLines(sqlite, reconciliationId)
    expect(lines.filter((line) => line.isCleared)).toHaveLength(1)
    expect(lines.find((line) => line.reference === 'TR-1')?.matchType).toBe('auto')

    const summary = getReconciliationSummary(sqlite, reconciliationId)
    expect(summary.statementLinesCount).toBe(2)
    expect(summary.matchedCount).toBe(1)
    expect(summary.unmatchedStatementCount).toBe(1)
    expect(formatMoney(summary.unmatchedStatementTotalInt)).toBe('-120.00')
    assertTrialBalanced(sqlite)
  })

  it('يقفل بند الكشف بقيد تسوية متوازن ويصفّر فرق المطابقة', () => {
    postSystemJournalEntry(sqlite, {
      journalType: 'manual',
      entryDate: '2026-03-01',
      description: 'تحويل من الخزينة إلى البنك',
      referenceType: 'manual_journal',
      referenceId: 'TR-2',
      lines: [
        { accountCode: '1110', debitInt: 1_500_0000, creditInt: 0 },
        { accountCode: '1100', debitInt: 0, creditInt: 1_500_0000 }
      ]
    })
    const { reconciliationId } = importBankStatement(sqlite, 1, 'accountant', {
      bankAccountCode: '1110',
      periodFrom: '2026-03-01',
      periodTo: '2026-03-31',
      statementOpeningEgp: 0,
      statementClosingEgp: 1380,
      rows: [
        { txDate: '2026-03-01', description: 'تحويل من الخزينة', reference: 'TR-2', amountEgp: 1500 },
        { txDate: '2026-03-03', description: 'مصاريف بنكية', reference: 'BK-9', amountEgp: -120 }
      ]
    })

    const bankChargesLine = listReconciliationLines(sqlite, reconciliationId).find(
      (line) => line.reference === 'BK-9'
    )!
    const posted = postReconciliationAdjustment(sqlite, 1, 'accountant', {
      lineId: bankChargesLine.id,
      accountCode: '5260',
      description: 'مصاريف بنكية من كشف الحساب'
    })
    expect(posted.entryNumber).toMatch(/^JE-\d{4}-\d{4}$/)

    const summary = getReconciliationSummary(sqlite, reconciliationId)
    expect(summary.unmatchedStatementCount).toBe(0)
    expect(summary.matchedCount).toBe(2)
    // البنك في الدفاتر بقى 1500 - 120 = 1380 زي رصيد الكشف
    expect(formatMoney(bankBalance(sqlite))).toBe('1380.00')
    expect(formatMoney(summary.bookClosingInt)).toBe('1380.00')
    expect(formatMoney(summary.differenceInt)).toBe('0.00')
    assertTrialBalanced(sqlite)
  })

  it('يفك المطابقة اليدوية ويرفض مطابقة مبلغ مختلف', () => {
    postSystemJournalEntry(sqlite, {
      journalType: 'manual',
      entryDate: '2026-03-05',
      description: 'إيداع بنكي',
      referenceType: 'manual_journal',
      referenceId: 'DEP-1',
      lines: [
        { accountCode: '1110', debitInt: 700_0000, creditInt: 0 },
        { accountCode: '1200', debitInt: 0, creditInt: 700_0000 }
      ]
    })
    const { reconciliationId } = importBankStatement(sqlite, 1, 'accountant', {
      bankAccountCode: '1110',
      periodFrom: '2026-03-01',
      periodTo: '2026-03-31',
      statementOpeningEgp: 0,
      statementClosingEgp: 650,
      rows: [
        { txDate: '2026-03-20', description: 'إيداع عميل', reference: '', amountEgp: 650 },
        { txDate: '2026-03-21', description: 'إيداع آخر', reference: '', amountEgp: 700 }
      ]
    })

    const line = listReconciliationLines(sqlite, reconciliationId).find(
      (row) => row.amountEgp === '650.00'
    )!
    const candidate = listBookCandidates(sqlite, reconciliationId).find((row) => row.netInt === 700_0000)!
    expect(() =>
      matchStatementLine(sqlite, 1, 'accountant', line.id, candidate.journalEntryId)
    ).toThrow(/مبلغ القيد لا يساوي مبلغ بند الكشف/)

    const exact = listReconciliationLines(sqlite, reconciliationId).find(
      (row) => row.amountEgp === '700.00'
    )!
    matchStatementLine(sqlite, 1, 'accountant', exact.id, candidate.journalEntryId)
    expect(
      listReconciliationLines(sqlite, reconciliationId).find((row) => row.id === exact.id)?.matchType
    ).toBe('manual')

    unmatchStatementLine(sqlite, 1, 'accountant', exact.id)
    expect(
      listReconciliationLines(sqlite, reconciliationId).find((row) => row.id === exact.id)?.isCleared
    ).toBe(false)
    assertTrialBalanced(sqlite)
  })

  it('المطابقة الآلية لا تطابق بندين بقيد واحد', () => {
    postSystemJournalEntry(sqlite, {
      journalType: 'manual',
      entryDate: '2026-03-02',
      description: 'إيداع 300',
      referenceType: 'manual_journal',
      referenceId: 'DEP-2',
      lines: [
        { accountCode: '1110', debitInt: 300_0000, creditInt: 0 },
        { accountCode: '1200', debitInt: 0, creditInt: 300_0000 }
      ]
    })
    const { reconciliationId } = importBankStatement(sqlite, 1, 'accountant', {
      bankAccountCode: '1110',
      periodFrom: '2026-03-01',
      periodTo: '2026-03-31',
      statementOpeningEgp: 0,
      statementClosingEgp: 300,
      rows: [
        { txDate: '2026-03-02', description: 'إيداع', reference: '', amountEgp: 300 },
        { txDate: '2026-03-03', description: 'إيداع مكرر', reference: '', amountEgp: 300 }
      ]
    })
    expect(autoMatchReconciliation(sqlite, reconciliationId).matched).toBe(0)
    const summary = getReconciliationSummary(sqlite, reconciliationId)
    expect(summary.matchedCount).toBe(1)
    expect(summary.unmatchedStatementCount).toBe(1)
  })
})
