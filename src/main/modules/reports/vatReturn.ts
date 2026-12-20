import type Database from 'better-sqlite3'
import { fromMoneyInt } from '@shared/money'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import { getCompanyBranding } from '@main/modules/system/service'
import type { DocxDocument } from '@main/services/documentsExport'

/**
 * إقرار ضريبة القيمة المضافة الشهري.
 *
 * المصدر هو دفتر الأستاذ (حساب ض.ق.م مخرجات ومدخلات)، لأن ده اللي المصلحة
 * بتطابقه، مش الفواتير لوحدها: أي قيد ضريبة اترحّل (فاتورة، مصروف، إشعار دائن)
 * بيظهر في شهر الترحيل. وبيتضاف له بيان المبيعات والمشتريات الخاضعة للضريبة
 * من الفواتير والمصروفات للعرض في نفس الإقرار.
 *
 * النسبة والبيانات من إعدادات المستخدم — مفيش نسبة محروقة في الكود.
 */

/** المرجع القانوني المعروض على الشاشة والمطبوع. */
export const VAT_LEGAL_REFERENCE =
  'قانون ضريبة القيمة المضافة رقم ٦٧ لسنة ٢٠١٦ وتعديلاته، وآخرها القانون رقم ١٤٩ لسنة ٢٠٢٦'

export interface VatReturnMonthRow {
  /** YYYY-MM */
  month: string
  monthLabel: string
  /** وعاء المبيعات الخاضعة (من الفواتير الصادرة). */
  salesBaseInt: number
  /** ضريبة المبيعات من الفواتير. */
  salesVatInt: number
  /** وعاء المشتريات والمصروفات الخاضعة (من المصروفات وفواتير الموردين). */
  purchasesBaseInt: number
  /** ضريبة المدخلات من المستندات. */
  purchasesVatInt: number
  /** ضريبة المخرجات المرحّلة في الدفاتر. */
  outputVatInt: number
  /** ضريبة المدخلات المرحّلة في الدفاتر. */
  inputVatInt: number
  /** الصافي المستحق (موجب = مستحق للمصلحة، سالب = رصيد دائن للمنشأة). */
  netVatInt: number
}

export interface VatReturnDto {
  fromDate: string
  toDate: string
  vatRatePct: number
  legalReference: string
  preparedAt: string
  company: {
    name: string
    taxId: string
    commercialReg: string
    activity: string
    address: string
    phone: string
  }
  months: VatReturnMonthRow[]
  totals: {
    salesBaseInt: number
    salesVatInt: number
    purchasesBaseInt: number
    purchasesVatInt: number
    outputVatInt: number
    inputVatInt: number
    netVatInt: number
  }
}

function getSetting(sqlite: Database.Database, key: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? ''
}

function monthLabel(month: string): string {
  const names = [
    'يناير',
    'فبراير',
    'مارس',
    'أبريل',
    'مايو',
    'يونيو',
    'يوليو',
    'أغسطس',
    'سبتمبر',
    'أكتوبر',
    'نوفمبر',
    'ديسمبر'
  ]
  const [yearRaw, monthRaw] = month.split('-')
  const idx = Number(monthRaw) - 1
  const name = names[idx] ?? monthRaw ?? ''
  return `${name} ${yearRaw ?? ''}`.trim()
}

/** كل شهور الفترة بالترتيب، حتى لو مفيش حركة في شهر. */
function monthsBetween(fromDate: string, toDate: string): string[] {
  const start = new Date(`${fromDate.slice(0, 7)}-01T00:00:00Z`)
  const end = new Date(`${toDate.slice(0, 7)}-01T00:00:00Z`)
  const out: string[] = []
  const cursor = new Date(start.getTime())
  while (cursor <= end && out.length < 120) {
    out.push(`${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`)
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return out
}

/**
 * بيانات الإقرار لفترة. الشهور من تاريخ الترحيل (created_at) لأن الإقرار
 * بيتقدم عن الفترة اللي القيود اتسجلت فيها فعلاً.
 */
export function buildVatReturn(
  sqlite: Database.Database,
  input: { fromDate: string; toDate: string }
): VatReturnDto {
  const branding = getCompanyBranding(sqlite)
  const vatRatePct = Number(getSetting(sqlite, 'vat_rate_pct') || 14)
  const vatOutCode = getMappedAccountCode(sqlite, 'vat_output')
  const vatInCode = getMappedAccountCode(sqlite, 'vat_input')

  const ledgerRows = sqlite
    .prepare(
      `SELECT substr(je.created_at, 1, 7) AS month,
              COALESCE(SUM(CASE WHEN a.code = ? THEN jl.credit_int - jl.debit_int ELSE 0 END), 0) AS outputInt,
              COALESCE(SUM(CASE WHEN a.code = ? THEN jl.debit_int - jl.credit_int ELSE 0 END), 0) AS inputInt
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.code IN (?, ?)
         AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
       GROUP BY month`
    )
    .all(vatOutCode, vatInCode, vatOutCode, vatInCode, input.fromDate, input.toDate) as Array<{
    month: string
    outputInt: number
    inputInt: number
  }>
  const ledgerByMonth = new Map(ledgerRows.map((r) => [r.month, r]))

  const salesRows = sqlite
    .prepare(
      `SELECT substr(inv.issued_at, 1, 7) AS month,
              COALESCE(SUM(COALESCE(t.subtotal_amount_int, inv.total_amount_int)), 0) AS baseInt,
              COALESCE(SUM(COALESCE(t.vat_amount_int, 0)), 0) AS vatInt
       FROM invoices inv
       LEFT JOIN invoice_tax_details t ON t.invoice_id = inv.id
       WHERE inv.status != 'cancelled'
         AND substr(inv.issued_at, 1, 10) BETWEEN ? AND ?
       GROUP BY month`
    )
    .all(input.fromDate, input.toDate) as Array<{ month: string; baseInt: number; vatInt: number }>
  const salesByMonth = new Map(salesRows.map((r) => [r.month, r]))

  const purchaseRows = sqlite
    .prepare(
      `SELECT substr(expense_date, 1, 7) AS month,
              -- مبلغ المصروف في الداتابيز شامل الضريبة، فوعاء الضريبة = المبلغ - الضريبة
              COALESCE(SUM(amount_int - vat_amount_int), 0) AS baseInt,
              COALESCE(SUM(vat_amount_int), 0) AS vatInt
       FROM expenses
       WHERE deleted_at IS NULL AND status != 'reversed' AND vat_amount_int > 0
         AND substr(expense_date, 1, 10) BETWEEN ? AND ?
       GROUP BY month`
    )
    .all(input.fromDate, input.toDate) as Array<{ month: string; baseInt: number; vatInt: number }>
  const purchasesByMonth = new Map(purchaseRows.map((r) => [r.month, r]))

  const months = monthsBetween(input.fromDate, input.toDate).map((month): VatReturnMonthRow => {
    const ledger = ledgerByMonth.get(month)
    const sales = salesByMonth.get(month)
    const purchases = purchasesByMonth.get(month)
    const outputVatInt = ledger?.outputInt ?? 0
    const inputVatInt = ledger?.inputInt ?? 0
    return {
      month,
      monthLabel: monthLabel(month),
      salesBaseInt: sales?.baseInt ?? 0,
      salesVatInt: sales?.vatInt ?? 0,
      purchasesBaseInt: purchases?.baseInt ?? 0,
      purchasesVatInt: purchases?.vatInt ?? 0,
      outputVatInt,
      inputVatInt,
      netVatInt: outputVatInt - inputVatInt
    }
  })

  const totals = months.reduce(
    (acc, row) => ({
      salesBaseInt: acc.salesBaseInt + row.salesBaseInt,
      salesVatInt: acc.salesVatInt + row.salesVatInt,
      purchasesBaseInt: acc.purchasesBaseInt + row.purchasesBaseInt,
      purchasesVatInt: acc.purchasesVatInt + row.purchasesVatInt,
      outputVatInt: acc.outputVatInt + row.outputVatInt,
      inputVatInt: acc.inputVatInt + row.inputVatInt,
      netVatInt: acc.netVatInt + row.netVatInt
    }),
    {
      salesBaseInt: 0,
      salesVatInt: 0,
      purchasesBaseInt: 0,
      purchasesVatInt: 0,
      outputVatInt: 0,
      inputVatInt: 0,
      netVatInt: 0
    }
  )

  return {
    fromDate: input.fromDate,
    toDate: input.toDate,
    vatRatePct,
    legalReference: VAT_LEGAL_REFERENCE,
    preparedAt: new Date().toISOString(),
    company: {
      name: branding.companyName,
      taxId: branding.companyTaxId,
      commercialReg: branding.companyCommercialReg,
      activity: getSetting(sqlite, 'company_activity'),
      address: branding.companyAddress,
      phone: branding.companyPhone
    },
    months,
    totals
  }
}

function money(valueInt: number): string {
  return fromMoneyInt(valueInt).toFixed(2)
}

/**
 * نفس بيانات الإقرار بشكل مستند مطبوع: بيانات المنشأة، ملخص الإقرار،
 * التوزيع الشهري، والمرجع القانوني — PDF وExcel من نفس البلوكات.
 */
export function buildVatReturnDocument(data: VatReturnDto): DocxDocument {
  const missing = '—'
  const company: Array<Array<string>> = [
    ['اسم المنشأة', data.company.name || missing],
    ['الرقم التسجيلي الضريبي', data.company.taxId || missing],
    ['السجل التجاري', data.company.commercialReg || missing],
    ['النشاط', data.company.activity || missing],
    ['العنوان', data.company.address || missing],
    ['الهاتف', data.company.phone || missing],
    ['نسبة الضريبة المطبقة', `${data.vatRatePct}%`],
    ['الفترة', `${data.fromDate} إلى ${data.toDate}`]
  ]

  const summary: Array<Array<string>> = [
    ['البند', 'المبلغ (ج.م)'],
    ['وعاء المبيعات الخاضعة للضريبة', money(data.totals.salesBaseInt)],
    ['ضريبة المخرجات', money(data.totals.outputVatInt)],
    ['وعاء المشتريات والمصروفات الخاضعة', money(data.totals.purchasesBaseInt)],
    ['ضريبة المدخلات', money(data.totals.inputVatInt)],
    ['صافي الضريبة المستحقة', money(data.totals.netVatInt)]
  ]

  const monthly: Array<Array<string>> = [
    [
      'الشهر',
      'وعاء المبيعات',
      'ضريبة المبيعات',
      'وعاء المشتريات',
      'ضريبة المدخلات (مستندات)',
      'ضريبة المخرجات (دفاتر)',
      'ضريبة المدخلات (دفاتر)',
      'الصافي المستحق'
    ],
    ...data.months.map((row) => [
      row.monthLabel,
      money(row.salesBaseInt),
      money(row.salesVatInt),
      money(row.purchasesBaseInt),
      money(row.purchasesVatInt),
      money(row.outputVatInt),
      money(row.inputVatInt),
      money(row.netVatInt)
    ]),
    [
      'الإجمالي',
      money(data.totals.salesBaseInt),
      money(data.totals.salesVatInt),
      money(data.totals.purchasesBaseInt),
      money(data.totals.purchasesVatInt),
      money(data.totals.outputVatInt),
      money(data.totals.inputVatInt),
      money(data.totals.netVatInt)
    ]
  ]

  return {
    title: `إقرار ضريبة القيمة المضافة — ${data.fromDate} إلى ${data.toDate}`,
    blocks: [
      { kind: 'heading', text: 'بيانات المنشأة' },
      { kind: 'table', rows: company },
      { kind: 'heading', text: 'ملخص الإقرار' },
      { kind: 'table', rows: summary },
      { kind: 'heading', text: 'التوزيع الشهري' },
      { kind: 'table', rows: monthly },
      { kind: 'note', text: `المرجع: ${data.legalReference}` },
      {
        kind: 'note',
        text: 'أرقام الضريبة من قيود اليومية المرحّلة (حساب ض.ق.م مخرجات ومدخلات)، وبيان المبيعات والمشتريات من الفواتير والمصروفات المسجلة. الإقرار المقدَّم للمصلحة لازم يراجعه المحاسب المسؤول قبل التقديم.'
      }
    ]
  }
}
