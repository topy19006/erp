import ExcelJS from 'exceljs'
import { readFile } from 'fs/promises'
import type Database from 'better-sqlite3'
import Decimal from 'decimal.js'
import type { UserRole } from '@shared/constants'
import { toMoneyInt, fromMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { getMappedAccountCode, postHardenedJournalEntry, requireAccountingRole } from './accCore'

/**
 * المطابقة البنكية: كشف البنك (CSV أو Excel) بيتقارن ببنود الحساب البنكي في الدفاتر.
 * المطابقة الآلية بتقابل المبلغ والاتجاه والتاريخ، والمراجعة اليدوية بتكمّل الباقي،
 * وأي فرق حقيقي بيتسجل بقيد تسوية متوازن قبل ما يتقفل الكشف.
 */

export interface BankStatementRowInput {
  txDate: string
  description: string
  reference: string
  /** موجب = إيداع في البنك، سالب = سحب. */
  amountEgp: number
}

export interface ParsedBankStatement {
  rows: BankStatementRowInput[]
  skipped: Array<{ line: number; reason: string }>
}

const DATE_HEADERS = ['تاريخ', 'التاريخ', 'date', 'tx date', 'transaction date', 'value date']
const DESC_HEADERS = ['البيان', 'بيان', 'الوصف', 'description', 'details', 'narration']
const REF_HEADERS = ['مرجع', 'المرجع', 'رقم العملية', 'reference', 'ref', 'cheque', 'الشيك']
const AMOUNT_HEADERS = ['المبلغ', 'مبلغ', 'amount', 'value']
const DEBIT_HEADERS = ['مدين', 'سحب', 'خصم', 'debit', 'withdrawal', 'paid out']
const CREDIT_HEADERS = ['دائن', 'إيداع', 'deposit', 'credit', 'paid in']

function normalizeHeader(value: string): string {
  return value
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function headerIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map(normalizeHeader)
  for (const candidate of candidates) {
    const target = normalizeHeader(candidate)
    const exact = normalized.indexOf(target)
    if (exact >= 0) return exact
  }
  for (const candidate of candidates) {
    const target = normalizeHeader(candidate)
    const partial = normalized.findIndex((h) => h.includes(target))
    if (partial >= 0) return partial
  }
  return -1
}

/** يقبل 2026-01-31 و31/01/2026 و31-01-2026 و2026/01/31. */
export function parseStatementDate(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(value)
  if (iso) {
    const year = iso[1]
    const month = iso[2]
    const day = iso[3]
    if (year && month && day) return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  }
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(value)
  if (dmy) {
    const day = dmy[1]
    const month = dmy[2]
    const year = dmy[3]
    if (day && month && year) return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  }
  const serial = /^\d{5}$/.exec(value)
  if (serial) {
    // أرقام Excel التسلسلية (عدد الأيام من 1899-12-30)
    const ms = (Number(value) - 25569) * 86400000
    const date = new Date(ms)
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10)
  }
  return null
}

/** يقبل 1,234.56 و1234.56 و(1234.56) للسالب و1.234,56 الأوروبي. */
export function parseStatementAmount(raw: string): number | null {
  let value = raw.trim().replace(/\s/g, '')
  if (!value) return null
  let negative = false
  if (/^\(.*\)$/.test(value)) {
    negative = true
    value = value.slice(1, -1)
  }
  if (value.startsWith('-')) {
    negative = true
    value = value.slice(1)
  }
  const lastComma = value.lastIndexOf(',')
  const lastDot = value.lastIndexOf('.')
  if (lastComma > lastDot) {
    // صيغة أوروبية: 1.234,56
    value = value.replace(/\./g, '').replace(',', '.')
  } else {
    value = value.replace(/,/g, '')
  }
  if (!/^\d+(\.\d+)?$/.test(value)) return null
  const num = Number(value)
  if (!Number.isFinite(num)) return null
  return negative ? -num : num
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        quoted = !quoted
      }
    } else if (char === delimiter && !quoted) {
      cells.push(current)
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current)
  return cells.map((cell) => cell.trim())
}

function rowsFromMatrix(matrix: string[][]): ParsedBankStatement {
  const rows: BankStatementRowInput[] = []
  const skipped: Array<{ line: number; reason: string }> = []
  const headerRowIndex = matrix.findIndex((row) => row.some((cell) => cell.trim().length > 0))
  if (headerRowIndex < 0) return { rows, skipped }
  const headers = matrix[headerRowIndex]
  if (!headers) return { rows, skipped }
  const dateIdx = headerIndex(headers, DATE_HEADERS)
  const descIdx = headerIndex(headers, DESC_HEADERS)
  const refIdx = headerIndex(headers, REF_HEADERS)
  const amountIdx = headerIndex(headers, AMOUNT_HEADERS)
  const debitIdx = headerIndex(headers, DEBIT_HEADERS)
  const creditIdx = headerIndex(headers, CREDIT_HEADERS)

  if (dateIdx < 0 || (amountIdx < 0 && debitIdx < 0 && creditIdx < 0)) {
    throw new Error(
      'تعذر التعرف على أعمدة الكشف: لازم عمود تاريخ وعمود مبلغ (أو مدين/دائن) في رأس الجدول'
    )
  }

  for (let i = headerRowIndex + 1; i < matrix.length; i += 1) {
    const row = matrix[i]
    if (!row || row.every((cell) => !cell.trim())) continue
    const txDate = parseStatementDate(row[dateIdx] ?? '')
    if (!txDate) {
      skipped.push({ line: i + 1, reason: 'تاريخ غير مفهوم' })
      continue
    }
    let amount: number | null = null
    if (amountIdx >= 0) {
      amount = parseStatementAmount(row[amountIdx] ?? '')
    }
    if (amount === null && (debitIdx >= 0 || creditIdx >= 0)) {
      const debit = debitIdx >= 0 ? parseStatementAmount(row[debitIdx] ?? '') : null
      const credit = creditIdx >= 0 ? parseStatementAmount(row[creditIdx] ?? '') : null
      if (debit && debit !== 0) amount = -Math.abs(debit)
      else if (credit && credit !== 0) amount = Math.abs(credit)
      else if (debit === 0 && credit === 0) amount = 0
    }
    if (amount === null) {
      skipped.push({ line: i + 1, reason: 'مبلغ غير مفهوم' })
      continue
    }
    rows.push({
      txDate,
      description: (descIdx >= 0 ? (row[descIdx] ?? '') : '').trim(),
      reference: (refIdx >= 0 ? (row[refIdx] ?? '') : '').trim(),
      amountEgp: amount
    })
  }
  return { rows, skipped }
}

/** يقرأ كشف حساب CSV أو Excel ويرجّع صفوفه بدون أي كتابة في قاعدة البيانات. */
export async function parseBankStatementFile(filePath: string): Promise<ParsedBankStatement> {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(filePath)
    const sheet = workbook.worksheets[0]
    if (!sheet) throw new Error('ملف الإكسل لا يحتوي على أي ورقة')
    const matrix: string[][] = []
    sheet.eachRow((row) => {
      const cells: string[] = []
      row.eachCell({ includeEmpty: true }, (cell) => {
        const value = cell.value
        if (value === null || value === undefined) cells.push('')
        else if (value instanceof Date) cells.push(value.toISOString().slice(0, 10))
        else if (typeof value === 'object' && 'result' in value) {
          cells.push(String(value.result ?? ''))
        }
        else cells.push(String(value))
      })
      matrix.push(cells)
    })
    return rowsFromMatrix(matrix)
  }
  const raw = await readFile(filePath, 'utf8')
  const content = raw.replace(/^\uFEFF/, '')
  const firstLine = content.split(/\r?\n/)[0] ?? ''
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ','
  const matrix = content
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => splitCsvLine(line, delimiter))
  return rowsFromMatrix(matrix)
}

export interface BankReconciliationSummary {
  reconciliationId: number
  bankAccountCode: string
  periodFrom: string
  periodTo: string
  statementOpeningInt: number
  statementClosingInt: number
  bookClosingInt: number
  differenceInt: number
  statementLinesCount: number
  matchedCount: number
  unmatchedStatementCount: number
  unmatchedStatementTotalInt: number
  unmatchedBookCount: number
  unmatchedBookTotalInt: number
  status: string
}

function bankAccountId(sqlite: Database.Database, code: string): number {
  const row = sqlite.prepare(`SELECT id FROM accounts WHERE code = ?`).get(code) as
    | { id: number }
    | undefined
  if (!row) throw new Error(`حساب البنك غير موجود: ${code}`)
  return row.id
}

function bookMovements(
  sqlite: Database.Database,
  accountCode: string,
  fromDate: string,
  toDate: string
) {
  return sqlite
    .prepare(
      `SELECT jl.id AS journalLineId, je.id AS entryId, je.entry_number AS entryNumber,
              substr(je.created_at, 1, 10) AS entryDate, je.description,
              jl.debit_int AS debitInt, jl.credit_int AS creditInt
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.code = ? AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
       ORDER BY je.created_at ASC, jl.id ASC`
    )
    .all(accountCode, fromDate, toDate) as Array<{
    journalLineId: number
    entryId: number
    entryNumber: string
    entryDate: string
    description: string
    debitInt: number
    creditInt: number
  }>
}

function bookClosingInt(sqlite: Database.Database, accountCode: string, toDate: string): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.code = ? AND substr(je.created_at, 1, 10) <= ?`
    )
    .get(accountCode, toDate) as { dr: number; cr: number }
  return row.dr - row.cr
}

function daysBetween(a: string, b: string): number {
  const da = Date.parse(`${a}T00:00:00Z`)
  const db = Date.parse(`${b}T00:00:00Z`)
  if (Number.isNaN(da) || Number.isNaN(db)) return Number.MAX_SAFE_INTEGER
  return Math.abs(Math.round((da - db) / 86400000))
}

/**
 * المطابقة الآلية: نفس المبلغ ونفس الاتجاه، وأقرب تاريخ، وبند دفتر واحد لكل بند كشف.
 * أولوية للبنود اللي رقم القيد أو الشيك مذكور في البيان/المرجع.
 */
export function autoMatchReconciliation(
  sqlite: Database.Database,
  reconciliationId: number,
  dateWindowDays = 5
): { matched: number; remaining: number } {
  const rec = sqlite
    .prepare(
      `SELECT id, bank_account_code AS bankAccountCode, period_from AS periodFrom, period_to AS periodTo
       FROM acc_bank_reconciliations WHERE id = ?`
    )
    .get(reconciliationId) as
    | { id: number; bankAccountCode: string; periodFrom: string; periodTo: string }
    | undefined
  if (!rec) throw new Error('كشف المطابقة غير موجود')

  const lines = sqlite
    .prepare(
      `SELECT id, tx_date AS txDate, reference, description, amount_int AS amountInt,
              matched_journal_entry_id AS matchedEntryId, is_cleared AS isCleared
       FROM acc_bank_statement_lines
       WHERE reconciliation_id = ? AND (is_cleared = 0 OR matched_journal_entry_id IS NULL)
       ORDER BY tx_date ASC, id ASC`
    )
    .all(reconciliationId) as Array<{
    id: number
    txDate: string
    reference: string
    description: string
    amountInt: number
    matchedEntryId: number | null
    isCleared: number
  }>

  const used = new Set<number>()
  const movements = bookMovements(sqlite, rec.bankAccountCode, rec.periodFrom, rec.periodTo)
  const candidates = movements.map((row) => ({ ...row, netInt: row.debitInt - row.creditInt }))

  const alreadyMatched = sqlite
    .prepare(
      `SELECT matched_journal_entry_id AS entryId FROM acc_bank_statement_lines
       WHERE reconciliation_id = ? AND matched_journal_entry_id IS NOT NULL`
    )
    .all(reconciliationId) as Array<{ entryId: number }>
  for (const row of alreadyMatched) used.add(row.entryId)

  let matched = 0
  const update = sqlite.prepare(
    `UPDATE acc_bank_statement_lines
     SET matched_journal_entry_id = ?, is_cleared = 1, match_type = 'auto'
     WHERE id = ?`
  )
  const tx = sqlite.transaction(() => {
    for (const line of lines) {
      const sameAmount = candidates.filter(
        (c) => c.netInt === line.amountInt && !used.has(c.entryId)
      )
      if (sameAmount.length === 0) continue
      const haystack = `${line.reference} ${line.description}`.toLowerCase()
      const referenceHit = sameAmount.find((c) => haystack.includes(c.entryNumber.toLowerCase()))
      const nearest = sameAmount
        .slice()
        .sort(
          (a, b) => daysBetween(a.entryDate, line.txDate) - daysBetween(b.entryDate, line.txDate)
        )[0]
      const chosen =
        referenceHit ??
        (nearest && daysBetween(nearest.entryDate, line.txDate) <= dateWindowDays ? nearest : null)
      if (!chosen) continue
      used.add(chosen.entryId)
      update.run(chosen.entryId, line.id)
      matched += 1
    }
  })
  tx()
  return { matched, remaining: lines.length - matched }
}

export function matchStatementLine(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  lineId: number,
  journalEntryId: number
): void {
  requireAccountingRole(actorRole)
  const line = sqlite
    .prepare(
      `SELECT l.id, l.amount_int AS amountInt, l.reconciliation_id AS reconciliationId,
              r.bank_account_code AS bankAccountCode
       FROM acc_bank_statement_lines l
       JOIN acc_bank_reconciliations r ON r.id = l.reconciliation_id
       WHERE l.id = ?`
    )
    .get(lineId) as
    | { id: number; amountInt: number; reconciliationId: number; bankAccountCode: string }
    | undefined
  if (!line) throw new Error('بند الكشف غير موجود')

  const entry = sqlite
    .prepare(
      `SELECT je.id, (COALESCE(SUM(jl.debit_int), 0) - COALESCE(SUM(jl.credit_int), 0)) AS netInt
       FROM journal_entries je
       JOIN journal_lines jl ON jl.journal_entry_id = je.id
       JOIN accounts a ON a.id = jl.account_id
       WHERE je.id = ? AND a.code = ?
       GROUP BY je.id`
    )
    .get(journalEntryId, line.bankAccountCode) as { id: number; netInt: number } | undefined
  if (!entry) throw new Error('القيد المختار لا يمسّ الحساب البنكي لهذا الكشف')
  if (entry.netInt !== line.amountInt) {
    throw new Error('مبلغ القيد لا يساوي مبلغ بند الكشف')
  }
  const taken = sqlite
    .prepare(
      `SELECT 1 FROM acc_bank_statement_lines
       WHERE reconciliation_id = ? AND matched_journal_entry_id = ? AND id != ?`
    )
    .get(line.reconciliationId, journalEntryId, lineId)
  if (taken) throw new Error('هذا القيد مطابق بالفعل ببند آخر في نفس الكشف')

  sqlite
    .prepare(
      `UPDATE acc_bank_statement_lines
       SET matched_journal_entry_id = ?, is_cleared = 1, match_type = 'manual'
       WHERE id = ?`
    )
    .run(journalEntryId, lineId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_BANK_MATCH',
    tableName: 'acc_bank_statement_lines',
    recordId: String(lineId),
    newValue: { journalEntryId }
  })
}

export function unmatchStatementLine(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  lineId: number
): void {
  requireAccountingRole(actorRole)
  sqlite
    .prepare(
      `UPDATE acc_bank_statement_lines
       SET matched_journal_entry_id = NULL, is_cleared = 0, match_type = 'none'
       WHERE id = ?`
    )
    .run(lineId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_BANK_UNMATCH',
    tableName: 'acc_bank_statement_lines',
    recordId: String(lineId)
  })
}

/**
 * قيد تسوية لبند كشف مش موجود في الدفاتر (مصاريف بنكية، فوائد، فروق).
 * بيتسجل بقيد متوازن على تاريخ البند وبيتقفل عليه البند.
 */
export function postReconciliationAdjustment(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: { lineId: number; accountCode: string; description: string }
): { entryId: number; entryNumber: string } {
  requireAccountingRole(actorRole)
  const line = sqlite
    .prepare(
      `SELECT l.id, l.tx_date AS txDate, l.amount_int AS amountInt, l.description,
              l.reconciliation_id AS reconciliationId, r.bank_account_code AS bankAccountCode
       FROM acc_bank_statement_lines l
       JOIN acc_bank_reconciliations r ON r.id = l.reconciliation_id
       WHERE l.id = ?`
    )
    .get(input.lineId) as
    | {
        id: number
        txDate: string
        amountInt: number
        description: string
        reconciliationId: number
        bankAccountCode: string
      }
    | undefined
  if (!line) throw new Error('بند الكشف غير موجود')
  if (line.amountInt === 0) throw new Error('بند الكشف بمبلغ صفر لا يحتاج تسوية')
  const alreadyCleared = sqlite
    .prepare(`SELECT 1 FROM acc_bank_statement_lines WHERE id = ? AND is_cleared = 1`)
    .get(line.id)
  if (alreadyCleared) throw new Error('البند مطابق بالفعل — لا يمكن تسجيل تسوية عليه')
  const contra = sqlite.prepare(`SELECT id FROM accounts WHERE code = ?`).get(input.accountCode)
  if (!contra) throw new Error(`حساب التسوية غير موجود: ${input.accountCode}`)

  const amountInt = Math.abs(line.amountInt)
  const isDeposit = line.amountInt > 0
  const lines = isDeposit
    ? [
        { accountCode: line.bankAccountCode, debitInt: amountInt, creditInt: 0 },
        { accountCode: input.accountCode, debitInt: 0, creditInt: amountInt }
      ]
    : [
        { accountCode: input.accountCode, debitInt: amountInt, creditInt: 0 },
        { accountCode: line.bankAccountCode, debitInt: 0, creditInt: amountInt }
      ]

  const description =
    input.description.trim() ||
    `تسوية مطابقة بنكية: ${line.description || `بند كشف رقم ${line.id}`}`

  const posted = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
    journalType: 'adjustment',
    entryDate: line.txDate,
    description,
    referenceType: 'bank_reconciliation',
    referenceId: String(line.id),
    lines
  })

  sqlite
    .prepare(
      `UPDATE acc_bank_statement_lines
       SET matched_journal_entry_id = ?, is_cleared = 1, match_type = 'adjustment'
       WHERE id = ?`
    )
    .run(posted.entryId, line.id)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_BANK_ADJUSTMENT',
    tableName: 'acc_bank_statement_lines',
    recordId: String(line.id),
    newValue: { ...input, entryId: posted.entryId, amountInt }
  })
  return posted
}

/** ملخص المطابقة: أرصدة البنك والدفاتر والفروق المتبقية. */
export function getReconciliationSummary(
  sqlite: Database.Database,
  reconciliationId: number
): BankReconciliationSummary {
  const rec = sqlite
    .prepare(
      `SELECT id, bank_account_code AS bankAccountCode, period_from AS periodFrom,
              period_to AS periodTo, statement_opening_int AS statementOpeningInt,
              statement_closing_int AS statementClosingInt, status
       FROM acc_bank_reconciliations WHERE id = ?`
    )
    .get(reconciliationId) as
    | {
        id: number
        bankAccountCode: string
        periodFrom: string
        periodTo: string
        statementOpeningInt: number
        statementClosingInt: number
        status: string
      }
    | undefined
  if (!rec) throw new Error('كشف المطابقة غير موجود')

  const statement = sqlite
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN is_cleared = 1 THEN 1 ELSE 0 END), 0) AS matched,
              COALESCE(SUM(CASE WHEN is_cleared = 0 THEN 1 ELSE 0 END), 0) AS unmatched,
              COALESCE(SUM(CASE WHEN is_cleared = 0 THEN amount_int ELSE 0 END), 0) AS unmatchedTotal
       FROM acc_bank_statement_lines WHERE reconciliation_id = ?`
    )
    .get(reconciliationId) as {
    total: number
    matched: number
    unmatched: number
    unmatchedTotal: number
  }

  const matchedEntryIds = sqlite
    .prepare(
      `SELECT matched_journal_entry_id AS entryId FROM acc_bank_statement_lines
       WHERE reconciliation_id = ? AND matched_journal_entry_id IS NOT NULL`
    )
    .all(reconciliationId) as Array<{ entryId: number }>
  const usedEntries = new Set(matchedEntryIds.map((row) => row.entryId))
  const movements = bookMovements(sqlite, rec.bankAccountCode, rec.periodFrom, rec.periodTo)
  const unmatchedBook = movements.filter((row) => !usedEntries.has(row.entryId))
  const unmatchedBookTotalInt = unmatchedBook.reduce(
    (sum, row) => sum + row.debitInt - row.creditInt,
    0
  )

  const bookClosing = bookClosingInt(sqlite, rec.bankAccountCode, rec.periodTo)

  return {
    reconciliationId: rec.id,
    bankAccountCode: rec.bankAccountCode,
    periodFrom: rec.periodFrom,
    periodTo: rec.periodTo,
    statementOpeningInt: rec.statementOpeningInt,
    statementClosingInt: rec.statementClosingInt,
    bookClosingInt: bookClosing,
    differenceInt: rec.statementClosingInt - bookClosing,
    statementLinesCount: statement.total,
    matchedCount: statement.matched,
    unmatchedStatementCount: statement.unmatched,
    unmatchedStatementTotalInt: statement.unmatchedTotal,
    unmatchedBookCount: unmatchedBook.length,
    unmatchedBookTotalInt,
    status: rec.status
  }
}

export interface ReconciliationLineDto {
  id: number
  txDate: string
  description: string
  reference: string
  amountInt: number
  amountEgp: string
  matchedJournalEntryId: number | null
  matchType: string
  isCleared: boolean
}

export function listReconciliationLines(
  sqlite: Database.Database,
  reconciliationId: number
): ReconciliationLineDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, tx_date AS txDate, description, reference, amount_int AS amountInt,
              matched_journal_entry_id AS matchedJournalEntryId,
              COALESCE(match_type, 'none') AS matchType, is_cleared AS isCleared
       FROM acc_bank_statement_lines
       WHERE reconciliation_id = ?
       ORDER BY tx_date ASC, id ASC`
    )
    .all(reconciliationId) as Array<Omit<ReconciliationLineDto, 'amountEgp' | 'isCleared'> & {
    isCleared: number
  }>
  return rows.map((row) => ({
    ...row,
    amountEgp: fromMoneyInt(row.amountInt).toFixed(2),
    isCleared: row.isCleared === 1
  }))
}

/** بنود الدفاتر على الحساب البنكي في فترة الكشف — مرشحة للمطابقة اليدوية. */
export function listBookCandidates(
  sqlite: Database.Database,
  reconciliationId: number
): Array<{
  journalEntryId: number
  entryNumber: string
  entryDate: string
  description: string
  netInt: number
  netEgp: string
  matched: boolean
}> {
  const rec = sqlite
    .prepare(
      `SELECT bank_account_code AS bankAccountCode, period_from AS periodFrom, period_to AS periodTo
       FROM acc_bank_reconciliations WHERE id = ?`
    )
    .get(reconciliationId) as
    | { bankAccountCode: string; periodFrom: string; periodTo: string }
    | undefined
  if (!rec) throw new Error('كشف المطابقة غير موجود')
  const used = new Set(
    (
      sqlite
        .prepare(
          `SELECT matched_journal_entry_id AS entryId FROM acc_bank_statement_lines
           WHERE reconciliation_id = ? AND matched_journal_entry_id IS NOT NULL`
        )
        .all(reconciliationId) as Array<{ entryId: number }>
    ).map((row) => row.entryId)
  )
  return bookMovements(sqlite, rec.bankAccountCode, rec.periodFrom, rec.periodTo).map((row) => {
    const netInt = row.debitInt - row.creditInt
    return {
      journalEntryId: row.entryId,
      entryNumber: row.entryNumber,
      entryDate: row.entryDate,
      description: row.description,
      netInt,
      netEgp: fromMoneyInt(netInt).toFixed(2),
      matched: used.has(row.entryId)
    }
  })
}

/**
 * استيراد كشف الحساب: بيسجل كشف مطابقة جديد وبنوده، ثم بيشغّل المطابقة الآلية.
 * لا يُنشئ أي قيد — التسويات قرار محاسب صريح.
 */
export function importBankStatement(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    bankAccountCode: string
    periodFrom: string
    periodTo: string
    statementOpeningEgp: number
    statementClosingEgp: number
    fileName?: string
    rows: BankStatementRowInput[]
  }
): { reconciliationId: number; matched: number; remaining: number } {
  requireAccountingRole(actorRole)
  if (input.rows.length === 0) throw new Error('كشف الحساب لا يحتوي على أي بند صالح')
  const accountId = bankAccountId(sqlite, input.bankAccountCode)
  const openingInt = toMoneyInt(input.statementOpeningEgp)
  const closingInt = toMoneyInt(input.statementClosingEgp)

  const reconciliationId = sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO acc_bank_reconciliations
           (bank_account_code, statement_date, statement_opening_int, statement_closing_int,
            ledger_balance_int, difference_int, status, period_from, period_to, import_file_name,
            created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`
      )
      .run(
        input.bankAccountCode,
        input.periodTo,
        openingInt,
        closingInt,
        bookClosingInt(sqlite, input.bankAccountCode, input.periodTo),
        closingInt - bookClosingInt(sqlite, input.bankAccountCode, input.periodTo),
        input.periodFrom,
        input.periodTo,
        (input.fileName ?? '').trim(),
        actorUserId,
        new Date().toISOString()
      )
    const id = Number(info.lastInsertRowid)
    const insertLine = sqlite.prepare(
      `INSERT INTO acc_bank_statement_lines
         (reconciliation_id, tx_date, reference, description, amount_int,
          matched_journal_entry_id, is_cleared, direction, match_type)
       VALUES (?, ?, ?, ?, ?, NULL, 0, ?, 'none')`
    )
    for (const row of input.rows) {
      const amountInt = toMoneyInt(row.amountEgp)
      insertLine.run(
        id,
        row.txDate,
        row.reference,
        row.description,
        amountInt,
        amountInt >= 0 ? 'debit' : 'credit'
      )
    }
    return id
  })()

  const result = autoMatchReconciliation(sqlite, reconciliationId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_BANK_IMPORT',
    tableName: 'acc_bank_reconciliations',
    recordId: String(reconciliationId),
    newValue: {
      bankAccountCode: input.bankAccountCode,
      rows: input.rows.length,
      matched: result.matched
    }
  })
  // حساب البنك لازم يكون موجود (فحص مبكر بدل خطأ غامض أثناء الترحيل)
  void accountId
  return { reconciliationId, ...result }
}

export function listReconciliations(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT r.id, r.bank_account_code AS bankAccountCode, r.statement_date AS statementDate,
              r.statement_opening_int AS statementOpeningInt,
              r.statement_closing_int AS statementClosingInt,
              r.difference_int AS differenceInt, r.status,
              COALESCE(r.period_from, '') AS periodFrom, COALESCE(r.period_to, '') AS periodTo,
              COALESCE(r.import_file_name, '') AS importFileName,
              r.created_at AS createdAt
       FROM acc_bank_reconciliations r
       ORDER BY r.id DESC`
    )
    .all() as Array<{
    id: number
    bankAccountCode: string
    statementDate: string
    statementOpeningInt: number
    statementClosingInt: number
    differenceInt: number
    status: string
    periodFrom: string
    periodTo: string
    importFileName: string
    createdAt: string
  }>
}

/** كود حساب المصاريف البنكية الافتراضي للتسويات. */
export function defaultAdjustmentAccount(sqlite: Database.Database): string {
  return getMappedAccountCode(sqlite, 'bank_charges')
}

export function parseAmountOrThrow(value: number): number {
  const amountInt = toMoneyInt(value)
  return new Decimal(amountInt).div(10000).toNumber()
}
