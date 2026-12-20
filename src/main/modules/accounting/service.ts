import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { captureInvoiceCostSnapshot } from '@main/modules/costing/service'
import { getMappedAccountCode } from './accountMapping'
import { writeFile } from 'fs/promises'
import type {
  AccountDto,
  AccountLedgerDto,
  AccountingSummaryDto,
  InvoiceDto,
  InvoiceLineDto,
  JournalEntryDto,
  JournalLineDto,
  TrialBalanceRowDto
} from '@shared/contracts'
import { MONEY_SCALE, formatMoney, formatQty, fromMoneyInt, toMoneyInt, toQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { nextDocumentNumber } from './documents'
import { MISSING_COMPANY_NAME } from '@main/services/printShell'

type AccountType = AccountDto['accountType']

interface JournalLineInput {
  accountCode: string
  debitInt: number
  creditInt: number
  department?: string | null
}

const DEFAULT_CHART: Array<[string, string, AccountType]> = [
  ['1100', 'الخزينة النقدية', 'asset'],
  ['1110', 'الحسابات البنكية', 'asset'],
  ['1200', 'ذمم العملاء', 'asset'],
  ['1300', 'المخزون والخامات', 'asset'],
  ['1310', 'إنتاج تحت التشغيل (WIP)', 'asset'],
  ['1320', 'إنتاج تام الصنع', 'asset'],
  ['2100', 'ذمم الموردين', 'liability'],
  ['2200', 'رواتب وأجور مستحقة', 'liability'],
  ['2300', 'ضريبة القيمة المضافة المستحقة', 'liability'],
  ['3100', 'رأس المال وحقوق الملكية', 'equity'],
  ['4100', 'إيرادات المبيعات', 'revenue'],
  ['4200', 'إيرادات أخرى', 'revenue'],
  ['4900', 'مقاصة الخدمات الداخلية', 'revenue'],
  ['5100', 'تكلفة المبيعات والإنتاج', 'expense'],
  ['5150', 'خسائر هالك وتالف المخزون', 'expense'],
  ['5210', 'مصروف الإيجار', 'expense'],
  ['5220', 'مصروف الكهرباء والمرافق', 'expense'],
  ['5230', 'مصروف الصيانة', 'expense'],
  ['5240', 'مصروف النقل والشحن', 'expense'],
  ['5250', 'مصروف المستلزمات', 'expense'],
  ['5260', 'مصروفات تشغيلية متنوعة', 'expense'],
  ['5300', 'مصروف الرواتب والأجور', 'expense']
]

/** Keeps old installations compatible while guaranteeing posting accounts are available. */
export function ensureDefaultChartOfAccounts(sqlite: Database.Database): void {
  const insert = sqlite.prepare(
    `INSERT OR IGNORE INTO accounts (code, name, account_type, balance_int) VALUES (?, ?, ?, 0)`
  )
  for (const account of DEFAULT_CHART) insert.run(...account)
}

function getAccountByCode(sqlite: Database.Database, code: string): AccountDto {
  const row = sqlite
    .prepare(
      `SELECT id, code, name, account_type AS accountType, balance_int AS balanceInt
       FROM accounts WHERE code = ?`
    )
    .get(code) as AccountDto | undefined
  if (!row) throw new Error(`الحساب غير موجود: ${code}`)
  return row
}

function isDebitNature(type: AccountType): boolean {
  return type === 'asset' || type === 'expense'
}

function accountDelta(type: AccountType, debitInt: number, creditInt: number): number {
  return isDebitNature(type) ? debitInt - creditInt : creditInt - debitInt
}

function assertJournalLines(lines: JournalLineInput[]): void {
  if (lines.length < 2) throw new Error('القيد اليومي يحتاج إلى سطرين على الأقل')
  // السطر يُعتبر مكرراً لو تكرر نفس الحساب داخل نفس مركز التكلفة (القسم).
  // نفس الحساب بأقسام مختلفة مسموح: توزيع مصروف واحد على أكثر من قسم (مثل الرواتب)
  // لازم يفضل مقسوماً حتى تعمل قوائم الدخل على مستوى القسم.
  const usedLines = new Set<string>()
  for (const line of lines) {
    if (!line.accountCode.trim()) throw new Error('يجب تحديد حساب لكل سطر')
    if (!Number.isSafeInteger(line.debitInt) || !Number.isSafeInteger(line.creditInt)) {
      throw new Error('قيم القيد غير صحيحة')
    }
    if (line.debitInt < 0 || line.creditInt < 0 || (line.debitInt > 0) === (line.creditInt > 0)) {
      throw new Error('كل سطر يجب أن يحتوي على مدين أو دائن موجب فقط')
    }
    const lineKey = `${line.accountCode}::${(line.department ?? '').trim()}`
    if (usedLines.has(lineKey)) {
      throw new Error('لا تكرر الحساب نفسه داخل القيد؛ اجمع المبلغ في سطر واحد')
    }
    usedLines.add(lineKey)
  }
}

// أرقام القيود المولدة بـ Date.now() ممكن تتكرر لو اتسجل قيدين في نفس المللي ثانية
// (مثلاً توريدين خامات ورا بعض)، و entry_number عليه UNIQUE فالتسجيل كان بيفشل.
// الدالة دي بتضمن رقم فريد بإضافة لاحقة رقمية عند التعارض.
function ensureUniqueEntryNumber(sqlite: Database.Database, entryNumber: string): string {
  const base = entryNumber.trim()
  const exists = sqlite.prepare(`SELECT 1 FROM journal_entries WHERE entry_number = ? LIMIT 1`)
  let candidate = base
  let suffix = 1
  while (exists.get(candidate)) {
    suffix += 1
    candidate = `${base}-${suffix}`
  }
  return candidate
}

/** السنة المالية تُشتق دائمًا من تاريخ القيد، ولا تُثبت على سنة محددة. */
export function fiscalYearOfDate(dateStr: string): number {
  const year = Number(dateStr.slice(0, 4))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error('تاريخ القيد غير صحيح')
  }
  return year
}

/** يمنع الترحيل في فترة مالية مغلقة أو مقفولة، ويرجّع السنة المالية ورقم الفترة. */
export function assertPeriodOpenForDate(
  sqlite: Database.Database,
  dateStr: string
): { fiscalYear: number; periodId: number | null } {
  const d = dateStr.slice(0, 10)
  const fiscalYear = fiscalYearOfDate(d)
  const period = sqlite
    .prepare(
      `SELECT id, status, name_ar AS nameAr
       FROM acc_fiscal_periods
       WHERE start_date <= ? AND end_date >= ?
       LIMIT 1`
    )
    .get(d, d) as { id: number; status: string; nameAr: string } | undefined

  if (period && period.status !== 'open') {
    throw new Error(`الفترة المالية (${period.nameAr}) مغلقة أو مقفولة — لا يمكن الترحيل`)
  }
  return { fiscalYear, periodId: period?.id ?? null }
}

/** رقم القيد التالي بصيغة JE-YYYY-NNNN داخل السنة المالية. */
export function nextFiscalJournalNumber(sqlite: Database.Database, fiscalYear: number): string {
  const prefix = `JE-${fiscalYear}-`
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(entry_number, 9) AS INTEGER)), 0) + 1 AS nextSeq
       FROM journal_entries WHERE entry_number LIKE ?`
    )
    .get(`${prefix}%`) as { nextSeq: number }
  return `${prefix}${String(row.nextSeq).padStart(4, '0')}`
}

/**
 * المسار الوحيد لترحيل القيود من الوحدات التشغيلية (مخزون، إنتاج، مصروفات، عملاء، فواتير).
 * يتحقق من قفل الفترة المالية، ويشتق السنة المالية من تاريخ القيد، ويولّد رقم JE-YYYY-NNNN متسلسل.
 * فحص صلاحية المستخدم يقع على طبقة الـIPC الخاصة بكل وحدة، وليس هنا.
 */
export function postSystemJournalEntry(
  sqlite: Database.Database,
  input: {
    journalType?: 'manual' | 'system' | 'opening' | 'closing' | 'reversal' | 'adjustment'
    entryDate?: string
    createdAt?: string
    entryNumberOverride?: string
    description: string
    referenceType: string
    referenceId: string
    attachmentPath?: string
    reversedEntryId?: number | null
    lines: JournalLineInput[]
  }
): { entryId: number; entryNumber: string } {
  const entryDate = (input.entryDate ?? new Date().toISOString()).slice(0, 10)
  const { fiscalYear, periodId } = assertPeriodOpenForDate(sqlite, entryDate)
  const override = input.entryNumberOverride?.trim()
  const entryNumber = override && override.length > 0 ? override : nextFiscalJournalNumber(sqlite, fiscalYear)
  const entryId = postBalancedJournalEntry(sqlite, {
    entryNumber,
    description: input.description,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    lines: input.lines,
    // القيد بيتسجل بتاريخ القيد نفسه مش وقت التنفيذ: كل التقارير بتفلتر بـ created_at.
    createdAt: input.createdAt ?? `${entryDate}T12:00:00.000Z`
  })
  sqlite
    .prepare(
      `UPDATE journal_entries
       SET journal_type = ?, fiscal_year = ?, period_id = ?, is_posted = 1,
           reversed_entry_id = ?, attachment_path = ?
       WHERE id = ?`
    )
    .run(
      input.journalType ?? 'system',
      fiscalYear,
      periodId,
      input.reversedEntryId ?? null,
      input.attachmentPath ?? '',
      entryId
    )
  return { entryId, entryNumber }
}

export function postBalancedJournalEntry(
  sqlite: Database.Database,
  params: {
    entryNumber: string
    description: string
    referenceType: string
    referenceId: string
    lines: JournalLineInput[]
    createdAt?: string
  }
): number {
  ensureDefaultChartOfAccounts(sqlite)
  assertJournalLines(params.lines)
  const totalDebit = params.lines.reduce((sum, line) => sum + line.debitInt, 0)
  const totalCredit = params.lines.reduce((sum, line) => sum + line.creditInt, 0)
  if (totalDebit <= 0 || totalDebit !== totalCredit) {
    throw new Error('القيد اليومي غير متوازن (المدين لا يساوي الدائن)')
  }

  const info = sqlite
    .prepare(
      `INSERT INTO journal_entries (entry_number, description, reference_type, reference_id, posted, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`
    )
    .run(
      ensureUniqueEntryNumber(sqlite, params.entryNumber),
      params.description.trim(),
      params.referenceType,
      params.referenceId,
      params.createdAt ?? new Date().toISOString()
    )
  const entryId = Number(info.lastInsertRowid)
  const insertLine = sqlite.prepare(
    `INSERT INTO journal_lines (journal_entry_id, account_id, debit_int, credit_int, department)
     VALUES (?, ?, ?, ?, ?)`
  )
  const updateBalance = sqlite.prepare(`UPDATE accounts SET balance_int = balance_int + ? WHERE id = ?`)
  for (const line of params.lines) {
    const account = getAccountByCode(sqlite, line.accountCode)
    insertLine.run(entryId, account.id, line.debitInt, line.creditInt, line.department ?? null)
    updateBalance.run(accountDelta(account.accountType, line.debitInt, line.creditInt), account.id)
  }
  return entryId
}

export function listAccounts(sqlite: Database.Database): AccountDto[] {
  ensureDefaultChartOfAccounts(sqlite)
  return sqlite
    .prepare(
      `SELECT id, code, name, account_type AS accountType, balance_int AS balanceInt
       FROM accounts ORDER BY code ASC`
    )
    .all() as AccountDto[]
}

export function listInvoiceLines(sqlite: Database.Database, invoiceId: number): InvoiceLineDto[] {
  return sqlite
    .prepare(
      `SELECT id, invoice_id AS invoiceId, line_no AS lineNo, item_id AS itemId,
              description, item_code AS itemCode, unit,
              qty_x1000 AS qtyX1000, unit_price_int AS unitPriceInt, discount_int AS discountInt,
              net_int AS netInt, vat_rate_pct_int AS vatRatePctInt, vat_int AS vatInt,
              total_int AS totalInt, source
       FROM invoice_lines WHERE invoice_id = ? ORDER BY line_no ASC`
    )
    .all(invoiceId) as InvoiceLineDto[]
}

export function listInvoices(sqlite: Database.Database): InvoiceDto[] {
  const rows = sqlite
    .prepare(
      `SELECT inv.id, inv.invoice_number AS invoiceNumber, inv.customer_id AS customerId,
              c.name AS customerName,
              COALESCE(inv.production_order_id, inv.order_id) AS orderId, inv.status,
              COALESCE(tax.subtotal_amount_int, inv.total_amount_int) AS subtotalAmountInt,
              COALESCE(tax.vat_amount_int, 0) AS vatAmountInt,
              COALESCE(tax.vat_rate_pct_int, 0) AS vatRatePctInt,
              COALESCE(inv.discount_kind, 'none') AS discountKind,
              COALESCE(inv.discount_value_int, 0) AS discountValueInt,
              COALESCE(inv.discount_amount_int, 0) AS discountAmountInt,
              COALESCE(inv.addition_amount_int, 0) AS additionAmountInt,
              COALESCE(inv.addition_note, '') AS additionNote,
              inv.total_amount_int AS totalAmountInt, inv.paid_amount_int AS paidAmountInt,
              (inv.total_amount_int - inv.paid_amount_int) AS remainingInt,
              inv.issued_at AS issuedAt, inv.due_date AS dueDate
       FROM invoices inv
       INNER JOIN customers c ON c.id = inv.customer_id
       LEFT JOIN invoice_tax_details tax ON tax.invoice_id = inv.id
       ORDER BY inv.id DESC`
    )
    .all() as Array<Omit<InvoiceDto, 'lines'>>

  const lineRows = sqlite
    .prepare(
      `SELECT id, invoice_id AS invoiceId, line_no AS lineNo, item_id AS itemId,
              description, item_code AS itemCode, unit,
              qty_x1000 AS qtyX1000, unit_price_int AS unitPriceInt, discount_int AS discountInt,
              net_int AS netInt, vat_rate_pct_int AS vatRatePctInt, vat_int AS vatInt,
              total_int AS totalInt, source
       FROM invoice_lines ORDER BY invoice_id ASC, line_no ASC`
    )
    .all() as InvoiceLineDto[]

  const byInvoice = new Map<number, InvoiceLineDto[]>()
  for (const line of lineRows) {
    const bucket = byInvoice.get(line.invoiceId)
    if (bucket) bucket.push(line)
    else byInvoice.set(line.invoiceId, [line])
  }

  return rows.map((row) => ({ ...row, lines: byInvoice.get(row.id) ?? [] }))
}

export function listJournalEntries(sqlite: Database.Database): JournalEntryDto[] {
  return sqlite
    .prepare(
      `SELECT je.id, je.entry_number AS entryNumber, je.description,
              je.reference_type AS referenceType, je.reference_id AS referenceId,
              je.posted, je.created_at AS createdAt,
              COALESCE(SUM(jl.debit_int), 0) AS totalDebitInt,
              COALESCE(SUM(jl.credit_int), 0) AS totalCreditInt
       FROM journal_entries je
       LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id
       GROUP BY je.id
       ORDER BY je.created_at DESC, je.id DESC`
    )
    .all() as JournalEntryDto[]
}

export function listJournalEntryLines(sqlite: Database.Database, journalEntryId: number): JournalLineDto[] {
  return sqlite
    .prepare(
      `SELECT jl.id, jl.journal_entry_id AS journalEntryId, jl.account_id AS accountId,
              a.code AS accountCode, a.name AS accountName,
              jl.debit_int AS debitInt, jl.credit_int AS creditInt
       FROM journal_lines jl
       INNER JOIN accounts a ON a.id = jl.account_id
       WHERE jl.journal_entry_id = ?
       ORDER BY jl.id ASC`
    )
    .all(journalEntryId) as JournalLineDto[]
}

export function createManualJournal(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    entryNumber: string
    description: string
    entryDate?: string
    lines: Array<{ accountCode: string; debit: number; credit: number; department?: string | null }>
  }
): JournalEntryDto {
  const lines = input.lines.map((line) => ({
    accountCode: line.accountCode,
    debitInt: toMoneyInt(line.debit),
    creditInt: toMoneyInt(line.credit),
    department: line.department?.trim() ? line.department.trim() : null
  }))
  const createdAt = input.entryDate ? `${input.entryDate}T12:00:00.000Z` : undefined
  const entryId = sqlite.transaction(() => {
    const id = postSystemJournalEntry(sqlite, {
      journalType: 'manual',
      entryNumberOverride: input.entryNumber,
      description: input.description,
      referenceType: 'manual_journal',
      referenceId: input.entryNumber,
      lines,
      createdAt
    }).entryId
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_MANUAL_JOURNAL',
      tableName: 'journal_entries',
      recordId: String(id),
      newValue: input
    })
    return id
  })()
  return listJournalEntries(sqlite).find((entry) => entry.id === entryId)!
}

export function getAccountLedger(sqlite: Database.Database, accountId: number): AccountLedgerDto {
  const account = sqlite
    .prepare(
      `SELECT id, code, name, account_type AS accountType, balance_int AS balanceInt
       FROM accounts WHERE id = ?`
    )
    .get(accountId) as AccountDto | undefined
  if (!account) throw new Error('الحساب غير موجود')

  const rows = sqlite
    .prepare(
      `SELECT jl.id, jl.journal_entry_id AS journalEntryId, jl.account_id AS accountId,
              a.code AS accountCode, a.name AS accountName, jl.debit_int AS debitInt,
              jl.credit_int AS creditInt, je.entry_number AS entryNumber,
              je.description, je.created_at AS createdAt
       FROM journal_lines jl
       INNER JOIN journal_entries je ON je.id = jl.journal_entry_id
       INNER JOIN accounts a ON a.id = jl.account_id
       WHERE jl.account_id = ?
       ORDER BY je.created_at ASC, jl.id ASC`
    )
    .all(accountId) as Array<JournalLineDto & { entryNumber: string; description: string; createdAt: string }>

  const movementTotal = rows.reduce(
    (sum, row) => sum + accountDelta(account.accountType, row.debitInt, row.creditInt),
    0
  )
  const openingBalanceInt = account.balanceInt - movementTotal
  let runningBalance = openingBalanceInt
  const movements = rows.map((row) => {
    runningBalance += accountDelta(account.accountType, row.debitInt, row.creditInt)
    return { ...row, balanceAfterInt: runningBalance }
  })
  return { account, openingBalanceInt, movements: movements.reverse() }
}

export function getTrialBalance(sqlite: Database.Database): TrialBalanceRowDto[] {
  return listAccounts(sqlite).map((account) => {
    const debitNature = isDebitNature(account.accountType)
    const debitBalanceInt = debitNature
      ? Math.max(account.balanceInt, 0)
      : Math.max(-account.balanceInt, 0)
    const creditBalanceInt = debitNature
      ? Math.max(-account.balanceInt, 0)
      : Math.max(account.balanceInt, 0)
    return { ...account, debitBalanceInt, creditBalanceInt }
  })
}

export function getAccountingSummary(sqlite: Database.Database): AccountingSummaryDto {
  const trial = getTrialBalance(sqlite)
  const byCode = (code: string) => trial.find((account) => account.code === code)?.balanceInt ?? 0
  const sumByType = (type: AccountType) =>
    trial.filter((account) => account.accountType === type).reduce((sum, account) => sum + account.balanceInt, 0)
  const totalDebit = trial.reduce((sum, row) => sum + row.debitBalanceInt, 0)
  const totalCredit = trial.reduce((sum, row) => sum + row.creditBalanceInt, 0)
  const revenueInt = sumByType('revenue')
  const expensesInt = sumByType('expense')
  return {
    cashAndBankInt: byCode('1100') + byCode('1110'),
    receivablesInt: byCode('1200'),
    liabilitiesInt: sumByType('liability'),
    revenueInt,
    expensesInt,
    netProfitInt: revenueInt - expensesInt,
    trialDifferenceInt: totalDebit - totalCredit
  }
}

export interface InvoiceLineInput {
  description: string
  itemId?: number
  itemCode?: string
  unit?: string
  quantity: number
  unitPrice: number
  discount?: number
  vatRate?: number
}

interface PreparedInvoiceLine {
  lineNo: number
  itemId: number | null
  description: string
  itemCode: string
  unit: string
  qtyX1000: number
  unitPriceInt: number
  discountInt: number
  netInt: number
  vatRatePctInt: number
  vatInt: number
  totalInt: number
  source: string
}

/**
 * يجهّز سطور الفاتورة كأرقام مقاسة. لو المستدعي مبعتش سطور،
 * بيتعمل سطر واحد مشتق من الإجمالي (توافق مع الشاشات القديمة)،
 * عشان كل فاتورة يبقى ليها سطور في قاعدة البيانات.
 */
function prepareInvoiceLines(
  input: {
    totalAmount?: number
    vatRate?: number
    lines?: InvoiceLineInput[]
  }
): { lines: PreparedInvoiceLine[]; subtotalAmountInt: number; vatAmountInt: number; totalAmountInt: number; vatRatePctInt: number } {
  const fallbackRate = input.vatRate ?? 0
  const rawLines: Array<InvoiceLineInput & { source?: string }> =
    input.lines && input.lines.length > 0
      ? input.lines.map((line) => ({ ...line, source: 'manual' }))
      : [
          {
            description: 'قيمة المبيعات',
            quantity: 1,
            unitPrice: input.totalAmount ?? 0,
            vatRate: fallbackRate,
            source: 'derived'
          }
        ]

  let subtotalAmountInt = 0
  let vatAmountInt = 0
  const rates = new Set<number>()
  const lines = rawLines.map((line, index) => {
    const qty = new Decimal(line.quantity)
    if (!qty.isFinite() || qty.lte(0)) throw new Error(`كمية السطر ${index + 1} يجب أن تكون أكبر من صفر`)
    const unitPriceInt = toMoneyInt(line.unitPrice)
    const salesTotalInt = toMoneyInt(qty.times(fromMoneyInt(unitPriceInt)))
    const discountInt = toMoneyInt(line.discount ?? 0)
    if (discountInt > salesTotalInt) throw new Error(`خصم السطر ${index + 1} أكبر من قيمته`)
    const netInt = salesTotalInt - discountInt
    const rate = line.vatRate ?? fallbackRate
    const vatRatePctInt = toMoneyInt(rate)
    const vatInt = toMoneyInt(fromMoneyInt(netInt).times(rate).div(100))
    const totalInt = netInt + vatInt
    rates.add(vatRatePctInt)
    subtotalAmountInt += netInt
    vatAmountInt += vatInt
    return {
      lineNo: index + 1,
      itemId: line.itemId ?? null,
      description: line.description.trim(),
      itemCode: (line.itemCode ?? '').trim(),
      unit: (line.unit ?? '').trim(),
      qtyX1000: toQtyInt(qty),
      unitPriceInt,
      discountInt,
      netInt,
      vatRatePctInt,
      vatInt,
      totalInt,
      source: line.source ?? 'manual'
    }
  })

  if (input.lines && input.lines.length > 0 && typeof input.totalAmount === 'number') {
    const declared = toMoneyInt(input.totalAmount)
    if (Math.abs(declared - subtotalAmountInt) > 1) {
      throw new Error('إجمالي الفاتورة مش مطابق لمجموع السطور')
    }
  }

  const totalAmountInt = subtotalAmountInt + vatAmountInt
  // نسبة الضريبة على مستوى الفاتورة: النسبة الموحّدة لو كل السطور بنفس النسبة،
  // وإلا نسبة فعّالة محسوبة (للعرض فقط؛ الحقيقة محفوظة في كل سطر).
  const vatRatePctInt =
    rates.size === 1
      ? Number([...rates][0] ?? 0)
      : subtotalAmountInt > 0
        ? toMoneyInt(fromMoneyInt(vatAmountInt).div(fromMoneyInt(subtotalAmountInt)).times(100))
        : 0
  return { lines, subtotalAmountInt, vatAmountInt, totalAmountInt, vatRatePctInt }
}

/** يقسّم مبلغاً على أوزان نسبية بأعداد صحيحة، والباقي بيتحمّل على آخر بند. */
function splitProportional(totalInt: number, weights: number[]): number[] {
  const sumWeights = weights.reduce((sum, weight) => sum + weight, 0)
  if (totalInt === 0 || sumWeights <= 0) return weights.map(() => 0)
  const parts: number[] = []
  let allocated = 0
  for (let index = 0; index < weights.length; index += 1) {
    if (index === weights.length - 1) {
      parts.push(totalInt - allocated)
      break
    }
    const part = new Decimal(totalInt)
      .times(weights[index] ?? 0)
      .div(sumWeights)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
    parts.push(part)
    allocated += part
  }
  return parts
}

export interface InvoiceAdjustmentInput {
  /** خصم على مستوى الفاتورة فوق خصم السطور. */
  discountKind?: 'none' | 'percent' | 'amount'
  discountValue?: number
  /** إضافة (شحن/خدمات) تدخل الوعاء الضريبي وتتحسب إيراداً مستقلاً. */
  additionAmount?: number
  additionNote?: string
}

/**
 * يطبّق خصم/إضافة الفاتورة على السطور الموزونة بنسب صافية:
 * - الخصم يتوزّع على السطور فيقلّل صافيها (الإيراد).
 * - الإضافة تتوزّع لأغراض الضريبة فقط، فتبقى إيراداً مستقلاً في حساب 4200.
 * النتيجة: مجموع صافي السطور = قيمة البيع بعد الخصم، والضريبة محسوبة على
 * (صافي السطر + نصيبه من الإضافة)، والإجمالي = الصافي + الإضافة + الضريبة.
 */
export function applyInvoiceAdjustments<
  T extends { netInt: number; vatRatePctInt: number; vatInt: number; totalInt: number }
>(
  lines: T[],
  input: InvoiceAdjustmentInput
): {
  lines: T[]
  grossSubtotalInt: number
  subtotalAmountInt: number
  vatAmountInt: number
  totalAmountInt: number
  discountAmountInt: number
  additionAmountInt: number
  discountKind: 'none' | 'percent' | 'amount'
  discountValueInt: number
  additionNote: string
} {
  const grossSubtotalInt = lines.reduce((sum, line) => sum + line.netInt, 0)
  const discountKind = input.discountKind ?? 'none'
  const discountValue = input.discountValue ?? 0
  if (discountValue < 0) throw new Error('الخصم لا يمكن أن يكون سالباً')
  let discountAmountInt = 0
  if (discountKind === 'percent') {
    if (discountValue > 100) throw new Error('نسبة الخصم يجب أن تكون بين صفر و100')
    discountAmountInt = toMoneyInt(
      fromMoneyInt(grossSubtotalInt).times(discountValue).div(100)
    )
  } else if (discountKind === 'amount') {
    discountAmountInt = toMoneyInt(discountValue)
  }
  if (discountAmountInt > grossSubtotalInt) throw new Error('الخصم أكبر من قيمة الفاتورة')
  const additionAmountInt = toMoneyInt(input.additionAmount ?? 0)
  if (additionAmountInt < 0) throw new Error('الإضافة لا يمكن أن تكون سالبة')
  if (discountAmountInt === 0 && additionAmountInt === 0) {
    return {
      lines,
      grossSubtotalInt,
      subtotalAmountInt: grossSubtotalInt,
      vatAmountInt: lines.reduce((sum, line) => sum + line.vatInt, 0),
      totalAmountInt: lines.reduce((sum, line) => sum + line.totalInt, 0),
      discountAmountInt: 0,
      additionAmountInt: 0,
      discountKind,
      discountValueInt: discountKind === 'none' ? 0 : toMoneyInt(discountValue),
      additionNote: ''
    }
  }

  const weights = lines.map((line) => line.netInt)
  const discounts = splitProportional(discountAmountInt, weights)
  const additions = splitProportional(additionAmountInt, weights)

  let subtotalAmountInt = 0
  let vatAmountInt = 0
  const adjusted = lines.map((line, index) => {
    const netInt = line.netInt - (discounts[index] ?? 0)
    const vatBaseInt = netInt + (additions[index] ?? 0)
    const vatInt = toMoneyInt(
      fromMoneyInt(vatBaseInt).times(fromMoneyInt(line.vatRatePctInt)).div(100)
    )
    subtotalAmountInt += netInt
    vatAmountInt += vatInt
    return {
      ...line,
      netInt,
      vatInt,
      totalInt: netInt + (additions[index] ?? 0) + vatInt
    }
  })

  return {
    lines: adjusted,
    grossSubtotalInt,
    subtotalAmountInt,
    vatAmountInt,
    totalAmountInt: subtotalAmountInt + additionAmountInt + vatAmountInt,
    discountAmountInt,
    additionAmountInt,
    discountKind,
    discountValueInt: discountKind === 'none' ? 0 : toMoneyInt(discountValue),
    additionNote: (input.additionNote ?? '').trim()
  }
}

export function createAndIssueInvoice(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    /** لو فاضي، النظام يولّد INV-YYYY-NNNN متسلسل. */
    invoiceNumber?: string
    customerId: number
    productionOrderId?: number
    /** قيمة البيع قبل الضريبة — تُحسب من السطور لو موجودة. */
    totalAmount?: number
    vatRate?: number
    dueDate: string
    /** سطور الفاتورة: بتتخزن كنسخة ثابتة وقت الإصدار. */
    lines?: InvoiceLineInput[]
    /** خصم على مستوى الفاتورة فوق خصم السطور (نسبة أو مبلغ). */
    discountKind?: 'none' | 'percent' | 'amount'
    discountValue?: number
    /** إضافة (شحن/خدمات) تدخل الوعاء الضريبي وتتحسب إيراداً مستقلاً. */
    additionAmount?: number
    additionNote?: string
  }
): InvoiceDto {
  const prepared = prepareInvoiceLines(input)
  const adjusted = applyInvoiceAdjustments(prepared.lines, input)
  const { subtotalAmountInt, vatAmountInt, totalAmountInt } = adjusted
  const vatRatePctInt = prepared.vatRatePctInt
  const issuedAt = new Date().toISOString().slice(0, 10)
  const nowIso = new Date().toISOString()
  const requestedNumber = (input.invoiceNumber ?? '').trim()
  const invoiceId = sqlite.transaction(() => {
    const customer = sqlite
      .prepare(`SELECT id FROM customers WHERE id = ? AND deleted_at IS NULL`)
      .get(input.customerId) as { id: number } | undefined
    if (!customer) throw new Error('العميل غير موجود')
    const invoiceNumber =
      requestedNumber.length > 0 ? requestedNumber : nextDocumentNumber(sqlite, 'invoice', issuedAt)
    const duplicate = sqlite.prepare(`SELECT 1 FROM invoices WHERE invoice_number = ?`).get(invoiceNumber)
    if (duplicate) throw new Error('رقم الفاتورة مستخدم بالفعل')
    const info = sqlite
      .prepare(
        `INSERT INTO invoices (invoice_number, order_id, production_order_id, customer_id, status,
                               total_amount_int, paid_amount_int, discount_kind, discount_value_int,
                               discount_amount_int, addition_amount_int, addition_note, issued_at, due_date)
         VALUES (?, NULL, ?, ?, 'issued', ?, 0, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        invoiceNumber,
        input.productionOrderId ?? null,
        input.customerId,
        totalAmountInt,
        adjusted.discountKind,
        adjusted.discountValueInt,
        adjusted.discountAmountInt,
        adjusted.additionAmountInt,
        adjusted.additionNote,
        issuedAt,
        input.dueDate
      )
    const id = Number(info.lastInsertRowid)
    sqlite
      .prepare(
        `INSERT INTO invoice_tax_details (invoice_id, subtotal_amount_int, vat_amount_int, vat_rate_pct_int)
         VALUES (?, ?, ?, ?)`
      )
      .run(id, subtotalAmountInt, vatAmountInt, vatRatePctInt)
    const insertLine = sqlite.prepare(
      `INSERT INTO invoice_lines (
         invoice_id, line_no, item_id, description, item_code, unit,
         qty_x1000, unit_price_int, discount_int, net_int,
         vat_rate_pct_int, vat_int, total_int, source, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const line of adjusted.lines) {
      insertLine.run(
        id,
        line.lineNo,
        line.itemId,
        line.description,
        line.itemCode,
        line.unit,
        line.qtyX1000,
        line.unitPriceInt,
        line.discountInt,
        line.netInt,
        line.vatRatePctInt,
        line.vatInt,
        line.totalInt,
        line.source,
        nowIso
      )
    }
    captureInvoiceCostSnapshot(sqlite, id, input.productionOrderId ?? null, actorUserId)
    sqlite.prepare(`UPDATE customers SET balance_int = balance_int + ? WHERE id = ?`).run(totalAmountInt, input.customerId)
    const journalLines: JournalLineInput[] = [
      { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: totalAmountInt, creditInt: 0 }
    ]
    // الإيراد بالصافي بعد خصم الفاتورة، والإضافة (شحن/خدمات) إيراد مستقل.
    if (subtotalAmountInt > 0) {
      journalLines.push({ accountCode: getMappedAccountCode(sqlite, 'sales_revenue'), debitInt: 0, creditInt: subtotalAmountInt })
    }
    if (adjusted.additionAmountInt > 0) {
      journalLines.push({ accountCode: getMappedAccountCode(sqlite, 'sales_additions'), debitInt: 0, creditInt: adjusted.additionAmountInt })
    }
    if (vatAmountInt > 0) journalLines.push({ accountCode: getMappedAccountCode(sqlite, 'vat_output'), debitInt: 0, creditInt: vatAmountInt })
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: `إصدار فاتورة مبيعات رقم ${invoiceNumber}`,
      referenceType: 'invoice',
      referenceId: String(id),
      lines: journalLines
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'ISSUE_INVOICE',
      tableName: 'invoices',
      recordId: String(id),
      newValue: {
        ...input,
        lines: adjusted.lines.length,
        grossSubtotalInt: adjusted.grossSubtotalInt,
        discountAmountInt: adjusted.discountAmountInt,
        additionAmountInt: adjusted.additionAmountInt,
        subtotalAmountInt,
        vatAmountInt,
        totalAmountInt
      }
    })
    return id
  })()
  return listInvoices(sqlite).find((invoice) => invoice.id === invoiceId)!
}

export function recordInvoicePayment(
  sqlite: Database.Database,
  actorUserId: number,
  input: { invoiceId: number; amount: number; method: 'cash' | 'bank' }
): InvoiceDto {
  const amountInt = toMoneyInt(input.amount)
  if (amountInt <= 0) throw new Error('مبلغ التحصيل يجب أن يكون أكبر من صفر')
  const nowIso = new Date().toISOString()
  sqlite.transaction(() => {
    const invoice = sqlite
      .prepare(
        `SELECT id, invoice_number AS invoiceNumber, customer_id AS customerId, status,
                total_amount_int AS totalAmountInt, paid_amount_int AS paidAmountInt
         FROM invoices WHERE id = ?`
      )
      .get(input.invoiceId) as
      | { id: number; invoiceNumber: string; customerId: number; status: string; totalAmountInt: number; paidAmountInt: number }
      | undefined
    if (!invoice) throw new Error('الفاتورة غير موجودة')
    if (invoice.status !== 'issued') throw new Error('لا يمكن التحصيل على فاتورة غير مصدرة أو معكوسة')
    const remaining = invoice.totalAmountInt - invoice.paidAmountInt
    if (amountInt > remaining) throw new Error('مبلغ التحصيل أكبر من المبلغ المتبقي على الفاتورة')
    sqlite
      .prepare(`INSERT INTO invoice_payments (invoice_id, amount_int, method, paid_at) VALUES (?, ?, ?, ?)`)
      .run(invoice.id, amountInt, input.method, nowIso)
    sqlite.prepare(`UPDATE invoices SET paid_amount_int = paid_amount_int + ? WHERE id = ?`).run(amountInt, invoice.id)
    sqlite.prepare(`UPDATE customers SET balance_int = balance_int - ? WHERE id = ?`).run(amountInt, invoice.customerId)
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: `تحصيل دفعة للفاتورة ${invoice.invoiceNumber}`,
      referenceType: 'payment',
      referenceId: String(invoice.id),
      lines: [
        { accountCode: input.method === 'cash' ? '1100' : '1110', debitInt: amountInt, creditInt: 0 },
        { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: 0, creditInt: amountInt }
      ]
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'RECORD_PAYMENT',
      tableName: 'invoices',
      recordId: String(invoice.id),
      newValue: input
    })
  })()
  return listInvoices(sqlite).find((invoice) => invoice.id === input.invoiceId)!
}

export function reverseInvoice(sqlite: Database.Database, actorUserId: number, invoiceId: number): InvoiceDto {
  sqlite.transaction(() => {
    const invoice = sqlite
      .prepare(
        `SELECT inv.id, inv.invoice_number AS invoiceNumber, inv.customer_id AS customerId, inv.status,
                inv.total_amount_int AS totalAmountInt, inv.paid_amount_int AS paidAmountInt,
                COALESCE(tax.subtotal_amount_int, inv.total_amount_int) AS subtotalAmountInt,
                COALESCE(tax.vat_amount_int, 0) AS vatAmountInt,
                COALESCE(inv.addition_amount_int, 0) AS additionAmountInt
         FROM invoices inv LEFT JOIN invoice_tax_details tax ON tax.invoice_id = inv.id WHERE inv.id = ?`
      )
      .get(invoiceId) as
      | { id: number; invoiceNumber: string; customerId: number; status: string; totalAmountInt: number; paidAmountInt: number; subtotalAmountInt: number; vatAmountInt: number; additionAmountInt: number }
      | undefined
    if (!invoice) throw new Error('الفاتورة غير موجودة')
    if (invoice.status !== 'issued') throw new Error('الفاتورة معكوسة بالفعل أو غير مصدرة')
    sqlite.prepare(`UPDATE invoices SET status = 'reversed' WHERE id = ?`).run(invoice.id)
    const unpaidInt = invoice.totalAmountInt - invoice.paidAmountInt
    if (unpaidInt > 0) sqlite.prepare(`UPDATE customers SET balance_int = balance_int - ? WHERE id = ?`).run(unpaidInt, invoice.customerId)
    const reversalLines: JournalLineInput[] = [
      { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: 0, creditInt: invoice.totalAmountInt }
    ]
    if (invoice.subtotalAmountInt > 0) {
      reversalLines.push({ accountCode: getMappedAccountCode(sqlite, 'sales_revenue'), debitInt: invoice.subtotalAmountInt, creditInt: 0 })
    }
    if (invoice.additionAmountInt > 0) {
      reversalLines.push({ accountCode: getMappedAccountCode(sqlite, 'sales_additions'), debitInt: invoice.additionAmountInt, creditInt: 0 })
    }
    if (invoice.vatAmountInt > 0) {
      reversalLines.push({ accountCode: getMappedAccountCode(sqlite, 'vat_output'), debitInt: invoice.vatAmountInt, creditInt: 0 })
    }
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: `إشعار دائن / عكس فاتورة رقم ${invoice.invoiceNumber}`,
      referenceType: 'invoice_reversal',
      referenceId: String(invoice.id),
      lines: reversalLines
    })
    const payments = sqlite
      .prepare(`SELECT method, SUM(amount_int) AS amountInt FROM invoice_payments WHERE invoice_id = ? GROUP BY method`)
      .all(invoice.id) as Array<{ method: 'cash' | 'bank'; amountInt: number }>
    for (const payment of payments) {
      if (payment.amountInt <= 0) continue
      postSystemJournalEntry(sqlite, {
        journalType: 'system',
        description: `استرداد تحصيل فاتورة معكوسة ${invoice.invoiceNumber}`,
        referenceType: 'invoice_refund',
        referenceId: String(invoice.id),
        lines: [
          { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: payment.amountInt, creditInt: 0 },
          { accountCode: payment.method === 'cash' ? '1100' : '1110', debitInt: 0, creditInt: payment.amountInt }
        ]
      })
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'REVERSE_INVOICE',
      tableName: 'invoices',
      recordId: String(invoice.id),
      oldValue: { status: invoice.status },
      newValue: { status: 'reversed', refundedAmountInt: invoice.paidAmountInt }
    })
  })()
  return listInvoices(sqlite).find((invoice) => invoice.id === invoiceId)!
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }
  return value.replace(/[&<>'"]/g, (char) => entities[char] ?? char)
}

export async function printInvoiceToPdf(
  invoice: InvoiceDto,
  filePath: string,
  branding?: { logoDataUrl?: string; companyName?: string; companyAddress?: string; companyPhone?: string; printFooterNote?: string },
  /**
   * إعداد «إجمالي السطر يشمل توزيع الخصم والإضافات» (افتراضي: نعم).
   * لما يبقى false: إجمالي السطر = (كمية × سعر) − خصم السطر + ضريبته،
   * وخصم الفاتورة والإضافات يظهروا في المجاميع بس. الأرقام المخزّنة ما بتتغيرش.
   */
  options?: { lineTotalsIncludeAdjustments?: boolean }
): Promise<void> {
  const includeAdjustments = options?.lineTotalsIncludeAdjustments !== false
  const { BrowserWindow } = await import('electron')
  const status = invoice.status === 'reversed' ? 'معكوسة / إشعار دائن' : 'مصدرة'
  const linesTable = invoice.lines.length
    ? `<table><thead><tr><th>#</th><th>البيان</th><th>الكمية</th><th>الوحدة</th><th>سعر الوحدة</th><th>الخصم</th><th>الضريبة</th><th>الإجمالي</th></tr></thead><tbody>${invoice.lines
        .map(
          (line) =>
            (() => {
              if (includeAdjustments) {
                return `<tr><td>${line.lineNo}</td><td>${escapeHtml(line.description)}${line.itemCode ? ` <span class="muted">(${escapeHtml(line.itemCode)})</span>` : ''}</td><td>${formatQty(line.qtyX1000)}</td><td>${escapeHtml(line.unit || '—')}</td><td>${formatMoney(line.unitPriceInt)}</td><td>${formatMoney(line.discountInt)}</td><td>${formatMoney(line.vatInt)}</td><td>${formatMoney(line.totalInt)}</td></tr>`
              }
              // الوضع التاني: إجمالي السطر من غير نصيبه من خصم الفاتورة والإضافات
              const baseInt = Math.round(
                (line.qtyX1000 / 1000) * line.unitPriceInt - line.discountInt
              )
              const vatInt = Math.round((baseInt * line.vatRatePctInt) / 100 / MONEY_SCALE) * MONEY_SCALE
              return `<tr><td>${line.lineNo}</td><td>${escapeHtml(line.description)}${line.itemCode ? ` <span class="muted">(${escapeHtml(line.itemCode)})</span>` : ''}</td><td>${formatQty(line.qtyX1000)}</td><td>${escapeHtml(line.unit || '—')}</td><td>${formatMoney(line.unitPriceInt)}</td><td>${formatMoney(line.discountInt)}</td><td>${formatMoney(vatInt)}</td><td>${formatMoney(baseInt + vatInt)}</td></tr>`
            })()
        )
        .join('')}</tbody></table>`
    : ''
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<style>@page { size:A4; margin:16mm; } body { font-family:'Cairo','Tahoma',Arial,sans-serif;color:#14213d;direction:rtl;font-size:13px; } .head { display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center;border-bottom:3px solid #1e40af;padding-bottom:12px;margin-bottom:20px; } .head .co { text-align:right; } .head .logo { text-align:center; } .head .logo img { height:46px;max-width:150px;object-fit:contain; } .head .docmeta { justify-self:end;text-align:left; } .brand { font-size:22px;font-weight:800;color:#1e3a8a; } .muted { color:#64748b;margin-top:4px; } .status { display:inline-block;padding:4px 9px;border-radius:999px;background:#e0e7ff;color:#1e3a8a;font-weight:700; } table { width:100%;border-collapse:collapse;margin-top:18px; } th,td { border:1px solid #cbd5e1;padding:9px;text-align:right;font-variant-numeric:tabular-nums; } th { background:#eff6ff;color:#1e3a8a; } .total td { font-weight:800;background:#f8fafc; } .nw { white-space:nowrap; } .docmeta { text-align:left; min-width:210px; }</style></head><body>
<div class="head"><div class="co"><div class="brand">${escapeHtml(branding?.companyName || MISSING_COMPANY_NAME)}</div><div class="muted">فاتورة مبيعات ضريبية${branding?.companyPhone ? ` · ${escapeHtml(branding.companyPhone)}` : ''}</div></div><div class="logo">${branding?.logoDataUrl ? `<img src="${branding.logoDataUrl}" alt="logo" />` : ''}</div><div class="docmeta"><div class="nw">رقم الفاتورة: <strong>${escapeHtml(invoice.invoiceNumber)}</strong></div><div class="muted nw">الإصدار: ${escapeHtml(invoice.issuedAt)}</div><div class="muted nw">الاستحقاق: ${escapeHtml(invoice.dueDate)}</div></div></div>
<p>العميل: <strong>${escapeHtml(invoice.customerName)}</strong> &nbsp; <span class="status">${status}</span></p>${linesTable}<table><thead><tr><th>البيان</th><th>القيمة (ج.م)</th></tr></thead><tbody>
<tr><td>إجمالي قيمة السطور</td><td>${formatMoney(invoice.subtotalAmountInt + invoice.discountAmountInt)}</td></tr>${invoice.discountAmountInt > 0 ? `<tr><td>خصم الفاتورة${invoice.discountKind === 'percent' ? ` (${formatMoney(invoice.discountValueInt)}%)` : ''}</td><td>- ${formatMoney(invoice.discountAmountInt)}</td></tr>` : ''}<tr><td>قيمة المبيعات بعد الخصم</td><td>${formatMoney(invoice.subtotalAmountInt)}</td></tr>${invoice.additionAmountInt > 0 ? `<tr><td>إضافات${invoice.additionNote ? ` (${escapeHtml(invoice.additionNote)})` : ''}</td><td>${formatMoney(invoice.additionAmountInt)}</td></tr>` : ''}<tr><td>ضريبة القيمة المضافة (${formatMoney(invoice.vatRatePctInt)}%)</td><td>${formatMoney(invoice.vatAmountInt)}</td></tr><tr class="total"><td>إجمالي الفاتورة</td><td>${formatMoney(invoice.totalAmountInt)}</td></tr><tr><td>إجمالي المحصل</td><td>${formatMoney(invoice.paidAmountInt)}</td></tr><tr class="total"><td>الرصيد المتبقي</td><td>${formatMoney(invoice.remainingInt)}</td></tr>
</tbody></table></body></html>`
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#444;padding:0 16mm;display:flex;justify-content:space-between;direction:rtl;font-family:Tahoma,Arial,sans-serif;"><span>${escapeHtml(branding?.printFooterNote || '')}</span><span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span></div>`
    })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}
