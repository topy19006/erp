import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { postHardenedJournalEntry } from '@main/modules/accounting/accCore'
import {
  createAndMatchBankReconciliation,
  getMonthEndCloseChecklist,
  lockBankReconciliation,
  lockPeriodWithChecklist,
  reverseYearEndClose,
  runYearEndClose,
  settleMonthlyOverhead
} from '@main/modules/accounting/accClosing'
import {
  getAccountDrilldown,
  getAccountingControlsReport,
  getBalanceSheet,
  getFullTrialBalance,
  getIncomeStatement,
  runAccountingIntegrityCheck
} from '@main/modules/accounting/accStatements'
import {
  exportFinancialStatementsPdf,
  exportTrialBalanceExcel
} from '@main/services/accPrintExport'
import { createCountSession, approveCountSession } from '@main/modules/inventory/inv2PartB'

function setupAccPartBDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1), ('manager', 'مدير عام', 1), ('accountant', 'محاسب', 1)`
    )
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('acc_b', 'hash', 'Accountant', 'accountant', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)
  return { ctx, userId }
}

describe('ACC Part B — overhead, closing, statements, bank recon, controls & integrity check', () => {
  it('computes overhead variance, ties statements to ledger, supports department P&L with/without elimination & drilldown, and exports Arabic PDF/Excel', async () => {
    const { ctx, userId } = setupAccPartBDb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-07-15`

    // Seed revenue, internal elimination, expense, and cash entries
    postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
      journalType: 'manual',
      entryDate: dt,
      description: 'مبيعات خياطة',
      referenceType: 'inv',
      referenceId: '1',
      lines: [
        { accountCode: '1110', debitInt: 10000000, creditInt: 0, department: 'sewing' }, // 1000 EGP
        { accountCode: '4100', debitInt: 0, creditInt: 10000000, department: 'sewing' }
      ]
    })
    postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
      journalType: 'system',
      entryDate: dt,
      description: 'تحويل داخلي',
      referenceType: 'internal',
      referenceId: '2',
      lines: [
        { accountCode: '5100', debitInt: 2000000, creditInt: 0, department: 'sewing' }, // 200 EGP
        { accountCode: '4900', debitInt: 0, creditInt: 2000000, department: 'sewing' }
      ]
    })

    // Overhead settlement: actual 300, applied 250 -> variance +50 EGP to COGS
    const ovh = settleMonthlyOverhead(ctx.sqlite, userId, 'accountant', {
      department: 'sewing',
      actualOverheadEgp: 300,
      appliedOverheadEgp: 250,
      entryDate: dt
    })
    expect(ovh.varianceInt).toBe(500000)

    // Trial balance ties
    const tb = getFullTrialBalance(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`)
    expect(tb.totalClosingDebitInt).toBe(tb.totalClosingCreditInt)
    expect(tb.totalPeriodDebitInt).toBe(tb.totalPeriodCreditInt)

    // Income statement with vs without elimination (4900)
    const isWith = getIncomeStatement(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`, {
      department: 'sewing',
      includeElimination: true
    })
    const isWithout = getIncomeStatement(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`, {
      department: 'sewing',
      includeElimination: false
    })
    expect(isWith.totalRevenueInt - isWithout.totalRevenueInt).toBe(2000000)

    // Balance sheet balances: Assets = Liabilities + Equity (including current period profit)
    const bs = getBalanceSheet(ctx.sqlite, `${yr}-12-31`)
    expect(bs.totalAssetsInt).toBe(bs.totalLiabilitiesAndEquityInt)

    // Drill-down totals match account balance
    const drill = getAccountDrilldown(ctx.sqlite, '1110', `${yr}-01-01`, `${yr}-12-31`)
    expect(drill.totalDebitInt - drill.totalCreditInt).toBe(10000000)

    // Bank reconciliation auto-matches +1000 EGP deposit
    const recon = createAndMatchBankReconciliation(ctx.sqlite, userId, 'accountant', {
      bankAccountCode: '1110',
      statementDate: dt,
      statementClosingEgp: 1000,
      lines: [{ txDate: dt, reference: 'DEP-1', amountEgp: 1000 }]
    })
    expect(recon.matchedCount).toBe(1)
    expect(recon.differenceInt).toBe(0)
    lockBankReconciliation(ctx.sqlite, userId, 'accountant', recon.reconciliationId)

    // Controls report captures manual entry
    const ctrl = getAccountingControlsReport(ctx.sqlite)
    expect(ctrl.manualEntries.length).toBeGreaterThanOrEqual(1)

    // PDF & Excel at Arabic path
    const dir = mkdtempSync(join(tmpdir(), 'acc-b-'))
    const pdfPath = join(dir, 'القوائم-المالية.pdf')
    await exportFinancialStatementsPdf(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`, pdfPath)
    expect(statSync(pdfPath).size).toBeGreaterThan(50)

    const xlsxPath = join(dir, 'ميزان-المراجعة.xlsx')
    await exportTrialBalanceExcel(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`, xlsxPath)
    expect(statSync(xlsxPath).size).toBeGreaterThan(100)
  })

  it('gates month-end close checklist, runs & reverses year-end close, and detects deliberate corruption in integrity check', () => {
    const { ctx, userId } = setupAccPartBDb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-08-10`

    postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
      journalType: 'system',
      entryDate: dt,
      description: 'إيراد',
      referenceType: 'inv',
      referenceId: '10',
      lines: [
        { accountCode: '1100', debitInt: 5000000, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 5000000 }
      ]
    })

    // Open inventory count blocks period lock
    const cs = createCountSession(ctx.sqlite, userId, { locationCode: 'MAIN', isBlind: false })
    const chk1 = getMonthEndCloseChecklist(ctx.sqlite, 8)
    expect(chk1.readyToLock).toBe(false)
    expect(() => lockPeriodWithChecklist(ctx.sqlite, userId, 'accountant', 8)).toThrow(/اعتماد/)

    approveCountSession(ctx.sqlite, userId, 'manager', cs.sessionId)
    lockPeriodWithChecklist(ctx.sqlite, userId, 'accountant', 8)

    // Year-end close moves revenue 500 EGP to retained earnings 3200 and opens next year
    const yec = runYearEndClose(ctx.sqlite, userId, 'admin', yr)
    expect(yec.netIncomeInt).toBe(5000000)
    expect(yec.nextYear).toBe(yr + 1)

    const retBal = (ctx.sqlite.prepare(`SELECT balance_int AS b FROM accounts WHERE code = '3200'`).get() as { b: number }).b
    expect(retBal).toBe(5000000)

    // Reverse year-end close (manager only)
    reverseYearEndClose(ctx.sqlite, userId, 'manager', yr, 'تعديل جرد')
    const retAfterRev = (ctx.sqlite.prepare(`SELECT balance_int AS b FROM accounts WHERE code = '3200'`).get() as { b: number }).b
    expect(retAfterRev).toBe(0)

    // Integrity check healthy before corruption
    expect(runAccountingIntegrityCheck(ctx.sqlite).healthy).toBe(true)

    // Deliberately corrupt account cached balance_int
    ctx.sqlite.prepare(`UPDATE accounts SET balance_int = balance_int + 99999 WHERE code = '1100'`).run()
    const badCheck = runAccountingIntegrityCheck(ctx.sqlite)
    expect(badCheck.healthy).toBe(false)
    expect(badCheck.issues.some((i) => i.code === 'ACCOUNT_BALANCE_CORRUPT')).toBe(true)
  })
})
