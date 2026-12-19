import type Database from 'better-sqlite3'

/**
 * صالحية عرض السعر ومتابعته (حل 10).
 *
 * أسعار الحبر والورق بتتحرك، فعرض من ٣ شهور لو اتنفذ بسعر قديم = خسارة مضمونة.
 * القواعد:
 *  - الصالحية بتتحسب من إعداد pricing_quote_validity_days (مش رقم في الكود).
 *  - تذكير المتابعة بعد pricing_quote_followup_days من تاريخ العرض.
 *  - عرض منتهي مينفعش يتحول لأمر بسعره القديم؛ لازم إعادة تسعير بسعر اليوم.
 */

export interface QuotePolicy {
  validityDays: number
  followUpDays: number
}

function readNumberSetting(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const parsed = Number(row?.value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function getQuotePolicy(sqlite: Database.Database): QuotePolicy {
  return {
    validityDays: readNumberSetting(sqlite, 'pricing_quote_validity_days', 14),
    followUpDays: readNumberSetting(sqlite, 'pricing_quote_followup_days', 3)
  }
}

function addDays(isoDate: string, days: number): string {
  const base = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) throw new Error('تاريخ العرض غير صالح')
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

/** آخر يوم صلاحية لعرض بتاريخ معيّن، من الإعدادات. */
export function defaultValidUntil(sqlite: Database.Database, quoteDate: string): string {
  return addDays(quoteDate, getQuotePolicy(sqlite).validityDays)
}

export function isExpired(validUntil: string, today: string): boolean {
  const end = validUntil.slice(0, 10)
  const now = today.slice(0, 10)
  if (!end) return false
  return end < now
}

/** بيرفض التحويل لو العرض منتهي — الرسالة بتقول اتعمل إيه. */
export function assertQuoteConvertible(
  sqlite: Database.Database,
  quote: { validUntil: string; quoteNumber: string },
  today: string
): void {
  if (!isExpired(quote.validUntil, today)) return
  const policy = getQuotePolicy(sqlite)
  throw new Error(
    `عرض السعر ${quote.quoteNumber} منتهي في ${quote.validUntil.slice(0, 10)} — لازم إعادة تسعير بسعر اليوم قبل التحويل لأمر (الصلاحية ${policy.validityDays} يوم)`
  )
}

export interface FollowUpQuoteRow {
  source: 'lc' | 'dtf'
  id: number
  quoteNumber: string
  customerName: string
  quoteDate: string
  validUntil: string
  status: string
  totalEgp: number
  followUpDue: string
  expired: boolean
}

/**
 * العروض اللي محتاجة متابعة النهاردة: لسه مفتوحة وفات تاريخ متابعتها.
 * المنتهية بتظهر كمان لأنها أولى بالمتابعة.
 */
export function listQuotesForFollowUp(sqlite: Database.Database, today: string): FollowUpQuoteRow[] {
  const policy = getQuotePolicy(sqlite)
  const rows = sqlite
    .prepare(
      `SELECT 'lc' AS source, q.id, q.quote_number AS quoteNumber, p.name AS customerName,
              q.created_at AS quoteDate, q.valid_until AS validUntil, q.status, q.total_int AS totalInt
       FROM lc_quotations q LEFT JOIN parties p ON p.id = q.customer_id
       WHERE q.converted_order_id IS NULL AND q.status NOT IN ('converted', 'rejected')
       UNION ALL
       SELECT 'dtf' AS source, q.id, q.quote_number AS quoteNumber, p.name AS customerName,
              q.quote_date AS quoteDate, q.valid_until AS validUntil, q.status, q.total_int AS totalInt
       FROM dtf_quotations q LEFT JOIN parties p ON p.id = q.customer_id
       WHERE q.status NOT IN ('converted', 'rejected')`
    )
    .all() as Array<{
    source: 'lc' | 'dtf'
    id: number
    quoteNumber: string
    customerName: string | null
    quoteDate: string
    validUntil: string
    status: string
    totalInt: number
  }>

  return rows
    .map((row) => {
      const due = addDays(row.quoteDate, policy.followUpDays)
      return {
        source: row.source,
        id: row.id,
        quoteNumber: row.quoteNumber,
        customerName: row.customerName ?? '',
        quoteDate: row.quoteDate.slice(0, 10),
        validUntil: row.validUntil.slice(0, 10),
        status: row.status,
        totalEgp: row.totalInt / 10000,
        followUpDue: due,
        expired: isExpired(row.validUntil, today)
      }
    })
    .filter((row) => row.followUpDue <= today.slice(0, 10))
    .sort((a, b) => (a.followUpDue < b.followUpDue ? -1 : 1))
}
