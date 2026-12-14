import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import {
  getMappedAccountCode,
  postHardenedJournalEntry,
  requireAccountingRole,
  reverseJournalEntryHardened,
  setFiscalPeriodStatus
} from './accCore'

function getSettingStr(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? row.value : fallback
}

export function settleMonthlyOverhead(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: { department: string; actualOverheadEgp: number; appliedOverheadEgp: number; entryDate: string }
) {
  requireAccountingRole(actorRole)
  const actualInt = toMoneyInt(input.actualOverheadEgp)
  const appliedInt = toMoneyInt(input.appliedOverheadEgp)
  const varianceInt = actualInt - appliedInt // >0 under-applied, <0 over-applied
  if (varianceInt === 0) return { varianceInt: 0, entryId: null }

  const targetSetting = getSettingStr(sqlite, 'acc_overhead_variance_target', 'cogs')
  const targetKey = targetSetting === 'wip' ? 'wip' : 'cogs'
  const targetCode = getMappedAccountCode(sqlite, targetKey)
  const varCode = getMappedAccountCode(sqlite, 'overhead_variance')
  const absVar = Math.abs(varianceInt)

  const je = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
    journalType: 'adjustment',
    entryDate: input.entryDate,
    description: `تسوية انحراف المصاريف الصناعية (${input.department})`,
    referenceType: 'overhead_settlement',
    referenceId: input.department,
    lines:
      varianceInt > 0
        ? [
            { accountCode: targetCode, debitInt: absVar, creditInt: 0, department: input.department },
            { accountCode: varCode, debitInt: 0, creditInt: absVar, department: input.department }
          ]
        : [
            { accountCode: varCode, debitInt: absVar, creditInt: 0, department: input.department },
            { accountCode: targetCode, debitInt: 0, creditInt: absVar, department: input.department }
          ]
  })

  return { varianceInt, entryId: je.entryId }
}

export function getMonthEndCloseChecklist(sqlite: Database.Database, periodId: number) {
  const period = sqlite
    .prepare(`SELECT id, name_ar AS nameAr, start_date AS startDate, end_date AS endDate, status FROM acc_fiscal_periods WHERE id = ?`)
    .get(periodId) as
    | { id: number; nameAr: string; startDate: string; endDate: string; status: string }
    | undefined
  if (!period) throw new Error('الفترة غير موجودة')

  const unbal = (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM (
           SELECT je.id, SUM(jl.debit_int) AS dr, SUM(jl.credit_int) AS cr
           FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
           GROUP BY je.id HAVING dr != cr
         )`
      )
      .get() as { cnt: number }
  ).cnt

  const openCounts = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM inv_count_sessions WHERE status = 'open'`).get() as {
      cnt: number
    }
  ).cnt

  const unpostedReceipts = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM inv_receipts WHERE status != 'posted'`).get() as {
      cnt: number
    }
  ).cnt

  const draftRecons = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM acc_bank_reconciliations WHERE status = 'draft'`).get() as {
      cnt: number
    }
  ).cnt

  const steps = [
    { key: 'trial_balance', label: 'توازن ميزان المراجعة (المدين = الدائن)', passed: unbal === 0, blocking: true },
    { key: 'inv_counts', label: 'اعتماد جميع جلسات الجرد المفتوحة', passed: openCounts === 0, blocking: true },
    { key: 'inv_receipts', label: 'ترحيل جميع مستندات الاستلام المخزني', passed: unpostedReceipts === 0, blocking: false },
    { key: 'bank_recon', label: 'إتمام وقفل التسوية البنكية', passed: draftRecons === 0, blocking: false }
  ]

  const readyToLock = steps.filter((s) => s.blocking).every((s) => s.passed)
  return { period, steps, readyToLock }
}

export function lockPeriodWithChecklist(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  periodId: number
) {
  const chk = getMonthEndCloseChecklist(sqlite, periodId)
  if (!chk.readyToLock) {
    const failed = chk.steps.filter((s) => s.blocking && !s.passed).map((s) => s.label)
    throw new Error(`لا يمكن إقفال الفترة قبل إتمام: ${failed.join('، ')}`)
  }
  setFiscalPeriodStatus(sqlite, actorUserId, actorRole, periodId, 'locked')
}

export function runYearEndClose(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  yearCode: number
) {
  requireAccountingRole(actorRole)
  const fy = sqlite
    .prepare(`SELECT id, status FROM acc_fiscal_years WHERE year_code = ?`)
    .get(yearCode) as { id: number; status: string } | undefined
  if (!fy) throw new Error('السنة المالية غير موجودة')
  if (fy.status === 'closed') throw new Error('تم إقفال هذه السنة المالية مسبقاً')

  const revExp = sqlite
    .prepare(
      `SELECT code, account_type AS accountType, balance_int AS balanceInt
       FROM accounts
       WHERE account_type IN ('revenue', 'expense') AND balance_int != 0`
    )
    .all() as Array<{ code: string; accountType: 'revenue' | 'expense'; balanceInt: number }>

  const retCode = getMappedAccountCode(sqlite, 'retained_earnings')
  const closeDate = `${yearCode}-12-31`

  const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = []
  let netIncomeInt = 0
  for (const a of revExp) {
    if (a.accountType === 'revenue') {
      // Revenue has credit balance; close by debiting if > 0
      if (a.balanceInt > 0) {
        lines.push({ accountCode: a.code, debitInt: a.balanceInt, creditInt: 0 })
        netIncomeInt += a.balanceInt
      } else {
        lines.push({ accountCode: a.code, debitInt: 0, creditInt: -a.balanceInt })
        netIncomeInt += a.balanceInt
      }
    } else {
      // Expense has debit balance; close by crediting if > 0
      if (a.balanceInt > 0) {
        lines.push({ accountCode: a.code, debitInt: 0, creditInt: a.balanceInt })
        netIncomeInt -= a.balanceInt
      } else {
        lines.push({ accountCode: a.code, debitInt: -a.balanceInt, creditInt: 0 })
        netIncomeInt -= a.balanceInt
      }
    }
  }

  let closingEntryId: number | null = null
  if (lines.length > 0) {
    if (netIncomeInt > 0) {
      lines.push({ accountCode: retCode, debitInt: 0, creditInt: netIncomeInt })
    } else if (netIncomeInt < 0) {
      lines.push({ accountCode: retCode, debitInt: -netIncomeInt, creditInt: 0 })
    }
    const je = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'closing',
      entryDate: closeDate,
      description: `قيد إقفال السنة المالية ${yearCode} إلى الأرباح المحتجزة`,
      referenceType: 'year_end_close',
      referenceId: String(yearCode),
      lines
    })
    closingEntryId = je.entryId
  }

  sqlite.prepare(`UPDATE acc_fiscal_years SET status = 'closed' WHERE id = ?`).run(fy.id)
  sqlite.prepare(`UPDATE acc_fiscal_periods SET status = 'locked' WHERE fiscal_year_id = ?`).run(fy.id)

  // Open next fiscal year + 12 periods
  const nextYr = yearCode + 1
  const nextExists = sqlite.prepare(`SELECT id FROM acc_fiscal_years WHERE year_code = ?`).get(nextYr)
  if (!nextExists) {
    const nyRes = sqlite
      .prepare(`INSERT INTO acc_fiscal_years (year_code, start_date, end_date, status) VALUES (?, ?, ?, 'open')`)
      .run(nextYr, `${nextYr}-01-01`, `${nextYr}-12-31`)
    const nyId = Number(nyRes.lastInsertRowid)
    const insP = sqlite.prepare(
      `INSERT INTO acc_fiscal_periods (fiscal_year_id, period_number, name_ar, start_date, end_date, status)
       VALUES (?, ?, ?, ?, ?, 'open')`
    )
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0')
      const lastDay = new Date(nextYr, m, 0).getDate()
      insP.run(nyId, m, `فترة ${nextYr}-${mm}`, `${nextYr}-${mm}-01`, `${nextYr}-${mm}-${lastDay}`)
    }
  }

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_YEAR_END_CLOSE',
    tableName: 'acc_fiscal_years',
    recordId: String(yearCode),
    newValue: { netIncomeInt, closingEntryId }
  })

  return { netIncomeInt, closingEntryId, nextYear: nextYr }
}

export function reverseYearEndClose(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  yearCode: number,
  reason: string
) {
  if (actorRole !== 'admin' && actorRole !== 'manager') {
    throw new Error('عكس الإقفال السنوي متاح للمدير فقط')
  }
  if (!reason.trim()) throw new Error('يجب كتابة سبب عكس الإقفال السنوي')

  const je = sqlite
    .prepare(
      `SELECT id FROM journal_entries WHERE reference_type = 'year_end_close' AND reference_id = ? ORDER BY id DESC LIMIT 1`
    )
    .get(String(yearCode)) as { id: number } | undefined

  sqlite.prepare(`UPDATE acc_fiscal_years SET status = 'open' WHERE year_code = ?`).run(yearCode)
  sqlite
    .prepare(
      `UPDATE acc_fiscal_periods SET status = 'open', reopen_reason = ?
       WHERE fiscal_year_id = (SELECT id FROM acc_fiscal_years WHERE year_code = ?)`
    )
    .run(reason, yearCode)

  if (je) {
    reverseJournalEntryHardened(sqlite, actorUserId, actorRole, je.id, `${yearCode}-12-31`, reason)
  }
}

export function createAndMatchBankReconciliation(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    bankAccountCode: string
    statementDate: string
    statementClosingEgp: number
    lines: Array<{ txDate: string; reference?: string; description?: string; amountEgp: number }>
  }
) {
  requireAccountingRole(actorRole)
  const bankAcc = sqlite
    .prepare(`SELECT id, balance_int AS balanceInt FROM accounts WHERE code = ?`)
    .get(input.bankAccountCode) as { id: number; balanceInt: number } | undefined
  if (!bankAcc) throw new Error('حساب البنك غير موجود')

  const stmtClosingInt = toMoneyInt(input.statementClosingEgp)
  const diffInt = stmtClosingInt - bankAcc.balanceInt

  const tx = sqlite.transaction(() => {
    const recRes = sqlite
      .prepare(
        `INSERT INTO acc_bank_reconciliations
           (bank_account_code, statement_date, statement_closing_int, ledger_balance_int, difference_int, status, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`
      )
      .run(
        input.bankAccountCode,
        input.statementDate,
        stmtClosingInt,
        bankAcc.balanceInt,
        diffInt,
        actorUserId,
        new Date().toISOString()
      )
    const reconciliationId = Number(recRes.lastInsertRowid)

    const ledgerLines = sqlite
      .prepare(
        `SELECT jl.journal_entry_id AS entryId, (jl.debit_int - jl.credit_int) AS netInt
         FROM journal_lines jl WHERE jl.account_id = ?`
      )
      .all(bankAcc.id) as Array<{ entryId: number; netInt: number }>

    const usedEntries = new Set<number>()
    let matchedCount = 0
    const insLine = sqlite.prepare(
      `INSERT INTO acc_bank_statement_lines
         (reconciliation_id, tx_date, reference, description, amount_int, matched_journal_entry_id, is_cleared)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )

    for (const l of input.lines) {
      const amtInt = toMoneyInt(l.amountEgp)
      const match = ledgerLines.find((ll) => ll.netInt === amtInt && !usedEntries.has(ll.entryId))
      if (match) {
        usedEntries.add(match.entryId)
        matchedCount++
      }
      insLine.run(
        reconciliationId,
        l.txDate,
        l.reference ?? '',
        l.description ?? '',
        amtInt,
        match?.entryId ?? null,
        match ? 1 : 0
      )
    }

    return {
      reconciliationId,
      matchedCount,
      unreconciledCount: input.lines.length - matchedCount,
      differenceInt: diffInt
    }
  })

  return tx()
}

export function lockBankReconciliation(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  reconciliationId: number
) {
  requireAccountingRole(actorRole)
  sqlite.prepare(`UPDATE acc_bank_reconciliations SET status = 'locked' WHERE id = ?`).run(reconciliationId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_BANK_RECON_LOCK',
    tableName: 'acc_bank_reconciliations',
    recordId: String(reconciliationId)
  })
}
