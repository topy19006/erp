import type Database from 'better-sqlite3'
import { fromMoneyInt } from '@shared/money'

/**
 * شروط الدفع المرحلية (٣٠/٤٠/٣٠ قابلة للتعديل) + شرط فحص الجودة.
 * النسب متخزنة ×10000 زي باقي النسب في البرنامج (٣٠٪ = 300000).
 */
export interface PaymentTermLine {
  label: string
  pctInt: number
  amountInt: number
}

export interface PaymentTermsDto {
  orderId: number
  depositPctInt: number
  midPctInt: number
  finalPctInt: number
  totalPctInt: number
  qualityClause: string
  lines: PaymentTermLine[]
}

export const DEFAULT_QUALITY_CLAUSE =
  'التسليم مطابق للعينة المعتمدة وبعد اجتياز فحص الجودة؛ أي قطعة مخالفة للمواصفات تُستبدل على حساب المصنع.'

const TERM_LABELS = ['مقدم عند الاعتماد', 'دفعة قبل التسليم', 'الباقي عند التسليم']

/** بيقرأ «30/40/30» من الإعدادات؛ أي صيغة غلط بترجع ٣٠/٤٠/٣٠. */
export function parsePaymentTermsSetting(raw: string | null | undefined): {
  depositPctInt: number
  midPctInt: number
  finalPctInt: number
} {
  const parts = (raw ?? '')
    .split(/[\/\-,\s]+/)
    .map((p) => Number(p.trim().replace('%', '')))
    .filter((n) => Number.isFinite(n) && n >= 0)
  if (parts.length !== 3) return { depositPctInt: 300000, midPctInt: 400000, finalPctInt: 300000 }
  const [a, b, c] = parts as [number, number, number]
  return {
    depositPctInt: Math.round(a * 10000),
    midPctInt: Math.round(b * 10000),
    finalPctInt: Math.round(c * 10000)
  }
}

/** بيقسّم الإجمالي على المراحل؛ آخر مرحلة بتاخد الباقي عشان مجموع المراحل يساوي الإجمالي بالظبط. */
export function computePaymentTermLines(
  totalInt: number,
  terms: { depositPctInt: number; midPctInt: number; finalPctInt: number }
): PaymentTermLine[] {
  const total = Math.max(0, totalInt)
  const pcts = [terms.depositPctInt, terms.midPctInt, terms.finalPctInt]
  const lines: PaymentTermLine[] = []
  let assigned = 0
  for (let i = 0; i < 3; i++) {
    const pctInt = Math.max(0, pcts[i] ?? 0)
    const amountInt =
      i === 2 ? Math.max(0, total - assigned) : Math.round((total * pctInt) / 1000000)
    if (i < 2) assigned += amountInt
    lines.push({ label: TERM_LABELS[i]!, pctInt, amountInt })
  }
  return lines
}

export function getPaymentTerms(sqlite: Database.Database, orderId: number): PaymentTermsDto {
  const row = sqlite
    .prepare(
      `SELECT id, deposit_pct_int AS depositPctInt, mid_pct_int AS midPctInt,
              final_pct_int AS finalPctInt, quality_clause AS qualityClause
       FROM production_orders WHERE id = ?`
    )
    .get(orderId) as
    | {
        id: number
        depositPctInt: number
        midPctInt: number
        finalPctInt: number
        qualityClause: string
      }
    | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')

  const clause = (row.qualityClause ?? '').trim() || defaultQualityClause(sqlite)
  return {
    orderId: row.id,
    depositPctInt: row.depositPctInt,
    midPctInt: row.midPctInt,
    finalPctInt: row.finalPctInt,
    totalPctInt: row.depositPctInt + row.midPctInt + row.finalPctInt,
    qualityClause: clause,
    lines: computePaymentTermLines(0, row)
  }
}

export function defaultQualityClause(sqlite: Database.Database): string {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'quality_clause_text'`)
    .get() as { value: string } | undefined
  const v = (row?.value ?? '').trim()
  return v || DEFAULT_QUALITY_CLAUSE
}

export function savePaymentTerms(
  sqlite: Database.Database,
  orderId: number,
  input: { depositPctInt: number; midPctInt: number; finalPctInt: number; qualityClause?: string }
): PaymentTermsDto {
  const exists = sqlite.prepare(`SELECT id FROM production_orders WHERE id = ?`).get(orderId)
  if (!exists) throw new Error('أمر الإنتاج غير موجود')
  for (const pct of [input.depositPctInt, input.midPctInt, input.finalPctInt]) {
    if (!Number.isFinite(pct) || pct < 0 || pct > 1000000) {
      throw new Error('نسبة الدفعة لازم تكون بين ٠٪ و١٠٠٪')
    }
  }
  const total = input.depositPctInt + input.midPctInt + input.finalPctInt
  if (total !== 1000000) {
    throw new Error(
      `مجموع نسب الدفع لازم يساوي ١٠٠٪ (الحالي ${fromMoneyInt(total).toFixed(0).replace('.00', '')}٪)`
    )
  }
  sqlite
    .prepare(
      `UPDATE production_orders
       SET deposit_pct_int = ?, mid_pct_int = ?, final_pct_int = ?, quality_clause = ?
       WHERE id = ?`
    )
    .run(input.depositPctInt, input.midPctInt, input.finalPctInt, input.qualityClause ?? '', orderId)
  return getPaymentTerms(sqlite, orderId)
}

/** صفوف جدول HTML لشروط الدفع، بترجع سلسلة فاضية لو الإجمالي صفر. */
export function renderPaymentTermsRowsHtml(sqlite: Database.Database, orderId: number, totalInt: number): string {
  if (!totalInt || totalInt <= 0) return ''
  const terms = getPaymentTerms(sqlite, orderId)
  const lines = computePaymentTermLines(totalInt, terms)
  const fmt = (v: number): string =>
    new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      fromMoneyInt(v).toNumber()
    )
  return lines
    .map(
      (l) =>
        `<tr><th>${l.label}</th><td>${(l.pctInt / 10000).toFixed(0)}%</td><td>${fmt(l.amountInt)} ج.م</td></tr>`
    )
    .join('')
}
