import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { fromMoneyInt } from '@shared/money'
import { getMappedAccountCode } from './accountMapping'

/**
 * قائمة التدفقات النقدية (الطريقة المباشرة) من القيود المرحّلة.
 * كل قيد بيمسّ حساب نقدي بيتوزّع صافي حركته النقدية على أقسام القائمة حسب
 * طبيعة الحسابات المقابلة: تشغيلية، استثمارية، تمويلية.
 * التوزيع نسبي على مبالغ الحسابات المقابلة، فمجموع الأقسام = صافي حركة النقد
 * بالضبط، ومجموع (رصيد أول المدة + صافي الحركة) = رصيد آخر المدة في الدفاتر.
 */

export type CashFlowSection = 'operating' | 'investing' | 'financing'

export interface CashFlowItem {
  accountCode: string
  accountName: string
  amountInt: number
}

export interface CashFlowStatement {
  fromDate: string
  toDate: string
  cashAccountCodes: string[]
  openingCashInt: number
  closingCashInt: number
  netChangeInt: number
  operating: CashFlowItem[]
  investing: CashFlowItem[]
  financing: CashFlowItem[]
  totalOperatingInt: number
  totalInvestingInt: number
  totalFinancingInt: number
  /** فرق فحص: (رصيد أول المدة + صافي الحركة) − رصيد آخر المدة في الدفاتر. */
  checkDifferenceInt: number
}

/** أكواد الحسابات النقدية: كل خزائن/بنوك النظام + حسابات الربط النقدية. */
export function cashAccountCodes(sqlite: Database.Database): string[] {
  const codes = new Set<string>()
  const boxes = sqlite
    .prepare(`SELECT DISTINCT account_code AS code FROM acc_cash_boxes WHERE is_active = 1`)
    .all() as Array<{ code: string }>
  for (const box of boxes) if (box.code) codes.add(box.code)
  for (const key of ['cash_main', 'bank_main', 'petty_cash']) {
    try {
      codes.add(getMappedAccountCode(sqlite, key))
    } catch {
      // ربط غير موجود في قاعدة قديمة — نتخطاه بدل ما نفشل التقرير
    }
  }
  return [...codes].sort()
}

/**
 * تصنيف قسم التدفق حسب الحساب المقابل (متوافق مع IAS 7):
 * - أصول ثابتة وإهلاكها وأرباح/خسائر بيع الأصول = استثمارية.
 * - حقوق الملكية (رأس المال والتوزيعات) وكل القروض قصيرة وطويلة الأجل = تمويلية.
 * - الالتزامات التجارية والضريبية والمستحقة (موردين، شيكات، ضريبة، مستحقات)
 *   والباقي = تشغيلية.
 * السحب على المكشوف مش تمويل: الحساب البنكي المكشوف بيتسجل كخزينة/بنك في
 * acc_cash_boxes فبيعتبر جزءاً من النقد في القائمة (زي ما IAS 7 بيطلب).
 */
export function classifyCashFlowSection(accountType: string, accountCode: string): CashFlowSection {
  const code = accountCode.trim()
  if (accountType === 'equity') return 'financing'
  if (accountType === 'asset' && (code.startsWith('15') || code.startsWith('16'))) {
    return 'investing'
  }
  if (code === '4300' || code === '5290' || code === '5270' || code === '1590') {
    return 'investing'
  }
  if (accountType === 'liability') {
    // 25xx–29xx = قروض وتسهيلات (قصيرة وطويلة) → تمويلي
    if (/^2[5-9]/.test(code)) return 'financing'
    // 21xx–24xx = موردين وشيكات دفع وضريبة ومستحقات → تشغيلي
    return 'operating'
  }
  return 'operating'
}

interface CashMovement {
  entryId: number
  entryDate: string
  cashDeltaInt: number
  counterparts: Array<{
    accountCode: string
    accountName: string
    accountType: string
    amountInt: number
  }>
}

function loadCashMovements(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string,
  cashCodes: string[]
): CashMovement[] {
  const rows = sqlite
    .prepare(
      `SELECT je.id AS entryId, substr(je.created_at, 1, 10) AS entryDate,
              a.code AS accountCode, a.name AS accountName, a.account_type AS accountType,
              jl.debit_int AS debitInt, jl.credit_int AS creditInt
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE substr(je.created_at, 1, 10) BETWEEN ? AND ?
       ORDER BY je.id ASC, jl.id ASC`
    )
    .all(fromDate, toDate) as Array<{
    entryId: number
    entryDate: string
    accountCode: string
    accountName: string
    accountType: string
    debitInt: number
    creditInt: number
  }>

  const cashSet = new Set(cashCodes)
  const byEntry = new Map<number, CashMovement>()
  for (const row of rows) {
    const net = row.debitInt - row.creditInt
    if (cashSet.has(row.accountCode)) {
      const current = byEntry.get(row.entryId) ?? {
        entryId: row.entryId,
        entryDate: row.entryDate,
        cashDeltaInt: 0,
        counterparts: []
      }
      current.cashDeltaInt += net
      byEntry.set(row.entryId, current)
    } else {
      const current = byEntry.get(row.entryId) ?? {
        entryId: row.entryId,
        entryDate: row.entryDate,
        cashDeltaInt: 0,
        counterparts: []
      }
      current.counterparts.push({
        accountCode: row.accountCode,
        accountName: row.accountName,
        accountType: row.accountType,
        amountInt: net
      })
      byEntry.set(row.entryId, current)
    }
  }
  return [...byEntry.values()].filter((movement) => movement.cashDeltaInt !== 0)
}

function cashBalance(sqlite: Database.Database, cashCodes: string[], upToDate: string): number {
  if (cashCodes.length === 0) return 0
  const placeholders = cashCodes.map(() => '?').join(',')
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.code IN (${placeholders}) AND substr(je.created_at, 1, 10) <= ?`
    )
    .get(...cashCodes, upToDate) as { dr: number; cr: number }
  return row.dr - row.cr
}

export function getCashFlowStatement(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
): CashFlowStatement {
  const cashCodes = cashAccountCodes(sqlite)
  const movements = loadCashMovements(sqlite, fromDate, toDate, cashCodes)

  const buckets: Record<CashFlowSection, Map<string, CashFlowItem>> = {
    operating: new Map(),
    investing: new Map(),
    financing: new Map()
  }

  const addToBucket = (section: CashFlowSection, code: string, name: string, amountInt: number) => {
    if (amountInt === 0) return
    const existing = buckets[section].get(code)
    if (existing) existing.amountInt += amountInt
    else buckets[section].set(code, { accountCode: code, accountName: name, amountInt })
  }

  for (const movement of movements) {
    const totalWeight = movement.counterparts.reduce(
      (sum, line) => sum + Math.abs(line.amountInt),
      0
    )
    if (totalWeight === 0) continue
    // توزيع نسبي: مجموع الأقسام لازم يساوي صافي الحركة النقدية للقيد بالظبط.
    let allocated = 0
    const sorted = movement.counterparts
      .slice()
      .sort((a, b) => Math.abs(b.amountInt) - Math.abs(a.amountInt))
    for (let index = 0; index < sorted.length; index += 1) {
      const line = sorted[index]
      if (!line) continue
      const isLast = index === sorted.length - 1
      const share = isLast
        ? movement.cashDeltaInt - allocated
        : new Decimal(movement.cashDeltaInt)
            .times(Math.abs(line.amountInt))
            .div(totalWeight)
            .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
            .toNumber()
      allocated += share
      const section = classifyCashFlowSection(line.accountType, line.accountCode)
      addToBucket(section, line.accountCode, line.accountName, share)
    }
  }

  const toItems = (bucket: Map<string, CashFlowItem>) =>
    [...bucket.values()]
      .filter((item) => item.amountInt !== 0)
      .sort((a, b) => Math.abs(b.amountInt) - Math.abs(a.amountInt))

  const operating = toItems(buckets.operating)
  const investing = toItems(buckets.investing)
  const financing = toItems(buckets.financing)
  const totalOperatingInt = operating.reduce((sum, item) => sum + item.amountInt, 0)
  const totalInvestingInt = investing.reduce((sum, item) => sum + item.amountInt, 0)
  const totalFinancingInt = financing.reduce((sum, item) => sum + item.amountInt, 0)
  const netChangeInt = totalOperatingInt + totalInvestingInt + totalFinancingInt

  const openingCashInt = cashBalance(sqlite, cashCodes, previousDay(fromDate))
  const closingCashInt = cashBalance(sqlite, cashCodes, toDate)

  return {
    fromDate,
    toDate,
    cashAccountCodes: cashCodes,
    openingCashInt,
    closingCashInt,
    netChangeInt,
    operating,
    investing,
    financing,
    totalOperatingInt,
    totalInvestingInt,
    totalFinancingInt,
    checkDifferenceInt: openingCashInt + netChangeInt - closingCashInt
  }
}

function previousDay(dateStr: string): string {
  const date = new Date(`${dateStr}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return dateStr
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

/** نص المبلغ بعملة الفاتورة لعرضه في تصدير التقرير. */
export function cashFlowAmountText(amountInt: number): string {
  return fromMoneyInt(amountInt).toFixed(2)
}
