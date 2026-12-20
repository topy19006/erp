import type Database from 'better-sqlite3'
import {
  getInventoryCostMethod,
  getLayerBalancesMap,
  getOwnStockValueInt
} from '@main/modules/inventory/costLayers'
import { getMappedAccountCode } from './accCore'
import { reconcileSubledgersToControlAccounts } from './accTreasury'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function getFullTrialBalance(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
) {
  const accounts = sqlite
    .prepare(`SELECT id, code, name, account_type AS accountType FROM accounts ORDER BY code ASC`)
    .all() as Array<{ id: number; code: string; name: string; accountType: string }>

  const rows = accounts.map((a) => {
    const open = sqlite
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
         FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id
         WHERE jl.account_id = ? AND substr(je.created_at, 1, 10) < ?`
      )
      .get(a.id, fromDate) as { dr: number; cr: number }

    const period = sqlite
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
         FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id
         WHERE jl.account_id = ? AND substr(je.created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(a.id, fromDate, toDate) as { dr: number; cr: number }

    const closeDr = open.dr + period.dr
    const closeCr = open.cr + period.cr
    return {
      accountId: a.id,
      code: a.code,
      name: a.name,
      accountType: a.accountType,
      openingDebitInt: open.dr,
      openingCreditInt: open.cr,
      periodDebitInt: period.dr,
      periodCreditInt: period.cr,
      closingDebitInt: closeDr,
      closingCreditInt: closeCr
    }
  })

  const totalPeriodDebitInt = rows.reduce((s, r) => s + r.periodDebitInt, 0)
  const totalPeriodCreditInt = rows.reduce((s, r) => s + r.periodCreditInt, 0)
  const totalClosingDebitInt = rows.reduce((s, r) => s + r.closingDebitInt, 0)
  const totalClosingCreditInt = rows.reduce((s, r) => s + r.closingCreditInt, 0)

  return {
    rows,
    totalPeriodDebitInt,
    totalPeriodCreditInt,
    totalClosingDebitInt,
    totalClosingCreditInt
  }
}

export function getIncomeStatement(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string,
  opts?: { department?: string; includeElimination?: boolean }
) {
  const elimCode = getMappedAccountCode(sqlite, 'internal_elimination')
  const dept = opts?.department?.trim() || null
  const includeElim = opts?.includeElimination ?? true

  const rows = sqlite
    .prepare(
      `SELECT a.code, a.name, a.account_type AS accountType,
              COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.account_type IN ('revenue', 'expense')
         AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
         AND (? IS NULL OR jl.department = ?)
         AND (? = 1 OR a.code != ?)
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(fromDate, toDate, dept, dept, includeElim ? 1 : 0, elimCode) as Array<{
    code: string
    name: string
    accountType: 'revenue' | 'expense'
    dr: number
    cr: number
  }>

  const revenues = rows
    .filter((r) => r.accountType === 'revenue')
    .map((r) => ({ code: r.code, name: r.name, amountInt: r.cr - r.dr }))
  const expenses = rows
    .filter((r) => r.accountType === 'expense')
    .map((r) => ({ code: r.code, name: r.name, amountInt: r.dr - r.cr }))

  const totalRevenueInt = revenues.reduce((s, r) => s + r.amountInt, 0)
  const totalExpenseInt = expenses.reduce((s, e) => s + e.amountInt, 0)
  const netIncomeInt = totalRevenueInt - totalExpenseInt

  // فواتير صادرة في الفترة من غير قيد محاسبي مرحّل: الفرق بين دفاتر الأستاذ
  // والفواتير لازم يبقى ظاهر للمستخدم بدل ما يبقى رقم غامض.
  const unposted = sqlite
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(i.total_amount_int), 0) AS totalInt
       FROM invoices i
       WHERE i.status != 'cancelled'
         AND substr(i.issued_at, 1, 10) BETWEEN ? AND ?
         AND NOT EXISTS (
           SELECT 1 FROM journal_entries je
           WHERE je.reference_type = 'invoice'
             AND je.reference_id = CAST(i.id AS TEXT)
             AND je.is_posted = 1
         )`
    )
    .get(fromDate, toDate) as { n: number; totalInt: number }

  return {
    revenues,
    expenses,
    totalRevenueInt,
    totalExpenseInt,
    netIncomeInt,
    unpostedInvoicesCount: unposted.n,
    unpostedInvoicesTotalInt: unposted.totalInt
  }
}

export function getBalanceSheet(sqlite: Database.Database, asOfDate: string) {
  const rows = sqlite
    .prepare(
      `SELECT a.code, a.name, a.account_type AS accountType,
              COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id AND substr(je.created_at, 1, 10) <= ?
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(asOfDate) as Array<{
    code: string
    name: string
    accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'
    dr: number
    cr: number
  }>

  const assets = rows
    .filter((r) => r.accountType === 'asset')
    .map((r) => ({ code: r.code, name: r.name, amountInt: r.dr - r.cr }))
  const liabilities = rows
    .filter((r) => r.accountType === 'liability')
    .map((r) => ({ code: r.code, name: r.name, amountInt: r.cr - r.dr }))
  const equity = rows
    .filter((r) => r.accountType === 'equity')
    .map((r) => ({ code: r.code, name: r.name, amountInt: r.cr - r.dr }))

  const revInt = rows
    .filter((r) => r.accountType === 'revenue')
    .reduce((s, r) => s + (r.cr - r.dr), 0)
  const expInt = rows
    .filter((r) => r.accountType === 'expense')
    .reduce((s, r) => s + (r.dr - r.cr), 0)
  const currentPeriodProfitInt = revInt - expInt

  const totalAssetsInt = assets.reduce((s, a) => s + a.amountInt, 0)
  const totalLiabilitiesInt = liabilities.reduce((s, l) => s + l.amountInt, 0)
  const totalEquityInt = equity.reduce((s, e) => s + e.amountInt, 0) + currentPeriodProfitInt

  return {
    assets,
    liabilities,
    equity,
    currentPeriodProfitInt,
    totalAssetsInt,
    totalLiabilitiesInt,
    totalEquityInt,
    totalLiabilitiesAndEquityInt: totalLiabilitiesInt + totalEquityInt
  }
}

export function getAccountDrilldown(
  sqlite: Database.Database,
  accountCode: string,
  fromDate: string,
  toDate: string
) {
  const lines = sqlite
    .prepare(
      `SELECT je.id AS entryId, je.entry_number AS entryNumber, je.description,
              je.reference_type AS referenceType, je.reference_id AS referenceId,
              jl.debit_int AS debitInt, jl.credit_int AS creditInt, jl.department,
              substr(je.created_at, 1, 10) AS entryDate
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.code = ? AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
       ORDER BY je.id ASC`
    )
    .all(accountCode, fromDate, toDate) as Array<{
    entryId: number
    entryNumber: string
    description: string
    referenceType: string
    referenceId: string
    debitInt: number
    creditInt: number
    department: string | null
    entryDate: string
  }>

  const totalDebitInt = lines.reduce((s, l) => s + l.debitInt, 0)
  const totalCreditInt = lines.reduce((s, l) => s + l.creditInt, 0)
  return { lines, totalDebitInt, totalCreditInt }
}

export function getAccountingControlsReport(sqlite: Database.Database) {
  const thresholdEgp = getSettingNum(sqlite, 'acc_large_entry_threshold_egp', 50000)
  const thresholdInt = thresholdEgp * 10000

  const manualEntries = sqlite
    .prepare(
      `SELECT id, entry_number AS entryNumber, description, created_at AS createdAt
       FROM journal_entries WHERE journal_type = 'manual' ORDER BY id DESC`
    )
    .all()

  const reversedEntries = sqlite
    .prepare(
      `SELECT id, entry_number AS entryNumber, reversed_entry_id AS reversedEntryId, created_at AS createdAt
       FROM journal_entries WHERE reversed_entry_id IS NOT NULL ORDER BY id DESC`
    )
    .all()

  const reopenedPeriods = sqlite
    .prepare(
      `SELECT id, name_ar AS nameAr, reopen_reason AS reopenReason
       FROM acc_fiscal_periods WHERE reopen_reason != ''`
    )
    .all()

  const largeEntries = sqlite
    .prepare(
      `SELECT je.id, je.entry_number AS entryNumber, je.description, SUM(jl.debit_int) AS totalInt
       FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
       GROUP BY je.id HAVING totalInt >= ?`
    )
    .all(thresholdInt)

  const duplicateBills = sqlite
    .prepare(
      `SELECT bill_number AS docNo, COUNT(*) AS cnt FROM acc_supplier_bills GROUP BY bill_number HAVING cnt > 1`
    )
    .all()

  const duplicateCheques = sqlite
    .prepare(
      `SELECT cheque_number AS docNo, COUNT(*) AS cnt FROM acc_cheques GROUP BY cheque_number HAVING cnt > 1`
    )
    .all()

  return {
    manualEntries,
    reversedEntries,
    reopenedPeriods,
    largeEntries,
    duplicateBills,
    duplicateCheques
  }
}

export function runAccountingIntegrityCheck(sqlite: Database.Database) {
  const issues: Array<{ code: string; severity: 'critical' | 'warning'; message: string }> = []

  // 1. Unbalanced journal entries
  const unbal = sqlite
    .prepare(
      `SELECT je.entry_number AS entryNumber, SUM(jl.debit_int) AS dr, SUM(jl.credit_int) AS cr
       FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
       GROUP BY je.id HAVING dr != cr`
    )
    .all() as Array<{ entryNumber: string; dr: number; cr: number }>
  for (const u of unbal) {
    issues.push({
      code: 'UNBALANCED_JOURNAL',
      severity: 'critical',
      message: `قيد غير متوازن: ${u.entryNumber} (مدين ${u.dr} != دائن ${u.cr})`
    })
  }

  // 2. Account balance column vs sum of journal lines
  const accMismatches = sqlite
    .prepare(
      `SELECT a.code, a.name, a.account_type AS accountType, a.balance_int AS cachedBal,
              COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       GROUP BY a.id`
    )
    .all() as Array<{
    code: string
    name: string
    accountType: string
    cachedBal: number
    dr: number
    cr: number
  }>
  for (const a of accMismatches) {
    const expected = a.accountType === 'asset' || a.accountType === 'expense' ? a.dr - a.cr : a.cr - a.dr
    if (a.cachedBal !== expected) {
      issues.push({
        code: 'ACCOUNT_BALANCE_CORRUPT',
        severity: 'critical',
        message: `عدم تطابق رصيد الحساب ${a.code} (${a.name}): المسجل ${a.cachedBal} != المحسوب ${expected}`
      })
    }
  }

  // 3. Sub-ledger vs control accounts
  const sub = reconcileSubledgersToControlAccounts(sqlite)
  if (sub.arSubledgerInt !== sub.arControlInt) {
    issues.push({
      code: 'AR_SUBLEDGER_MISMATCH',
      severity: 'critical',
      message: `عدم تطابق ذمم العملاء (${sub.arSubledgerInt}) مع حساب المراقبة (${sub.arControlInt})`
    })
  }
  if (sub.apSubledgerInt !== sub.apControlInt) {
    issues.push({
      code: 'AP_SUBLEDGER_MISMATCH',
      severity: 'critical',
      message: `عدم تطابق ذمم الموردين (${sub.apSubledgerInt}) مع حساب المراقبة (${sub.apControlInt})`
    })
  }

  // 4. Own Inventory Valuation vs Inventory Ledger 1300
  const invCode = getMappedAccountCode(sqlite, 'inventory')
  const invLedger = (
    sqlite.prepare(`SELECT balance_int AS b FROM accounts WHERE code = ?`).get(invCode) as { b: number }
  ).b
  const ownItems = sqlite
    .prepare(
      `SELECT i.id AS itemId,
              COALESCE((SELECT SUM(sb.qty_int) FROM stock_balances sb WHERE sb.item_id = i.id AND sb.owner_type = 'own'), 0) AS qtyInt,
              i.avg_cost_int AS avgCostInt
       FROM items i WHERE i.deleted_at IS NULL AND i.is_active = 1`
    )
    .all() as Array<{ itemId: number; qtyInt: number; avgCostInt: number }>
  const costMethod = getInventoryCostMethod(sqlite)
  const layerBalances = costMethod === 'fifo' ? getLayerBalancesMap(sqlite) : undefined
  const stockValInt = ownItems.reduce(
    (s, it) =>
      s +
      getOwnStockValueInt(sqlite, costMethod, it.itemId, it.qtyInt, it.avgCostInt, layerBalances),
    0
  )
  if (Math.abs(stockValInt - invLedger) > 100) {
    issues.push({
      code: 'INVENTORY_LEDGER_MISMATCH',
      severity: 'warning',
      message: `فرق بين تقييم المخزون (${stockValInt}) وحساب المخزون (${invLedger})`
    })
  }

  return {
    healthy: issues.length === 0,
    issueCount: issues.length,
    issues
  }
}

/**
 * دفتر الأستاذ الكامل: لكل حساب رصيد افتتاحي قبل الفترة، وبنود الفترة بالمدين
 * والدائن والرصيد الجاري، ورصيد ختامي — بنفس اتجاه طبيعة الحساب.
 * لو اتبعت كود حساب واحد يرجّع الحساب ده بس؛ من غيره يرجّع كل الحسابات اللي عليها حركة.
 */
export function getGeneralLedger(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string,
  opts?: { accountCode?: string; department?: string }
) {
  const accountCode = opts?.accountCode?.trim() || null
  const department = opts?.department?.trim() || null

  const accounts = sqlite
    .prepare(
      `SELECT id, code, name, account_type AS accountType, normal_side AS normalSide
       FROM accounts
       WHERE (? IS NULL OR code = ?)
       ORDER BY code ASC`
    )
    .all(accountCode, accountCode) as Array<{
    id: number
    code: string
    name: string
    accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'
    normalSide: string
  }>

  const result = accounts.map((account) => {
    const debitNature = account.accountType === 'asset' || account.accountType === 'expense'
    const openRow = sqlite
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         WHERE jl.account_id = ? AND substr(je.created_at, 1, 10) < ?
           AND (? IS NULL OR jl.department = ?)`
      )
      .get(account.id, fromDate, department, department) as { dr: number; cr: number }

    const movements = sqlite
      .prepare(
        `SELECT je.id AS entryId, je.entry_number AS entryNumber,
                substr(je.created_at, 1, 10) AS entryDate, je.description,
                je.reference_type AS referenceType, je.reference_id AS referenceId,
                COALESCE(jl.department, '') AS department,
                jl.debit_int AS debitInt, jl.credit_int AS creditInt
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         WHERE jl.account_id = ? AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
           AND (? IS NULL OR jl.department = ?)
         ORDER BY je.created_at ASC, jl.id ASC`
      )
      .all(account.id, fromDate, toDate, department, department) as Array<{
      entryId: number
      entryNumber: string
      entryDate: string
      description: string
      referenceType: string
      referenceId: string
      department: string
      debitInt: number
      creditInt: number
    }>

    const openingBalanceInt = debitNature
      ? openRow.dr - openRow.cr
      : openRow.cr - openRow.dr
    let running = openingBalanceInt
    const rows = movements.map((row) => {
      running += debitNature ? row.debitInt - row.creditInt : row.creditInt - row.debitInt
      return { ...row, balanceAfterInt: running }
    })

    const periodDebitInt = movements.reduce((sum, row) => sum + row.debitInt, 0)
    const periodCreditInt = movements.reduce((sum, row) => sum + row.creditInt, 0)
    const closingBalanceInt = debitNature
      ? openingBalanceInt + periodDebitInt - periodCreditInt
      : openingBalanceInt + periodCreditInt - periodDebitInt

    return {
      accountId: account.id,
      code: account.code,
      name: account.name,
      accountType: account.accountType,
      debitNature,
      openingBalanceInt,
      periodDebitInt,
      periodCreditInt,
      closingBalanceInt,
      movements: rows
    }
  })

  const withMovement = accountCode
    ? result
    : result.filter(
        (account) =>
          account.movements.length > 0 ||
          account.openingBalanceInt !== 0 ||
          account.closingBalanceInt !== 0
      )

  return {
    fromDate,
    toDate,
    accounts: withMovement,
    totalDebitInt: withMovement.reduce((sum, account) => sum + account.periodDebitInt, 0),
    totalCreditInt: withMovement.reduce((sum, account) => sum + account.periodCreditInt, 0)
  }
}
