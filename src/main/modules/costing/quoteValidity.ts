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

export type QuoteSource = 'lc' | 'dtf' | 'silk'

export interface FollowUpQuoteRow {
  source: QuoteSource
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
  const parts: string[] = [
    `SELECT 'lc' AS source, q.id, q.quote_number AS quoteNumber, p.name AS customerName,
            q.created_at AS quoteDate, q.valid_until AS validUntil, q.status, q.total_int AS totalInt
     FROM lc_quotations q LEFT JOIN parties p ON p.id = q.customer_id
     WHERE q.converted_order_id IS NULL AND q.status NOT IN ('converted', 'rejected')`,
    `SELECT 'dtf' AS source, q.id, q.quote_number AS quoteNumber, p.name AS customerName,
            q.quote_date AS quoteDate, q.valid_until AS validUntil, q.status, q.total_int AS totalInt
     FROM dtf_quotations q LEFT JOIN parties p ON p.id = q.customer_id
     WHERE q.status NOT IN ('converted', 'rejected')`
  ]
  // عروض السلك سكرين (حل 12) بتدخل نفس قائمة المتابعة زي باقي الأقسام.
  if (tableExists(sqlite, 'silk_quotations')) {
    parts.push(
      `SELECT 'silk' AS source, q.id, q.quote_number AS quoteNumber, c.name AS customerName,
              q.quote_date AS quoteDate, q.valid_until AS validUntil, q.status, q.total_int AS totalInt
       FROM silk_quotations q LEFT JOIN customers c ON c.id = q.customer_id
       WHERE q.converted_order_id IS NULL AND q.status NOT IN ('converted', 'rejected')`
    )
  }

  const rows = sqlite.prepare(parts.join(' UNION ALL ')).all() as Array<{
    source: QuoteSource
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

function tableExists(sqlite: Database.Database, name: string): boolean {
  const row = sqlite
    .prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { found: number } | undefined
  return Boolean(row?.found)
}

export interface QuoteConversionRow {
  source: QuoteSource
  total: number
  converted: number
  rejected: number
  expired: number
  open: number
  /** نسبة التحويل = المحوّل ÷ (الإجمالي - المرفوض) — الرفض مش فشل بيع، هو خروج مبكر. */
  conversionPct: number
  openValueEgp: number
  convertedValueEgp: number
}

export interface AwaitingReplyQuote {
  source: QuoteSource
  quoteNumber: string
  customerName: string
  customerPhone: string
  quoteDate: string
  validUntil: string
  followUpDue: string
  totalEgp: number
  expired: boolean
}

export interface QuoteConversionStats {
  from: string
  to: string
  rows: QuoteConversionRow[]
  totals: QuoteConversionRow
  /** عروض لسه مفتوحة وفات ميعاد متابعتها — دي اللي محتاجة تليفون النهاردة. */
  awaitingReply: AwaitingReplyQuote[]
}

function quoteSourcesForStats(sqlite: Database.Database): Array<{
  source: QuoteSource
  sql: string
}> {
  const sources: Array<{ source: QuoteSource; sql: string }> = [
    {
      source: 'lc',
      sql: `SELECT 'lc' AS source, q.quote_number AS quoteNumber, COALESCE(p.name, '') AS customerName,
                   COALESCE(p.phone, '') AS customerPhone, substr(q.created_at, 1, 10) AS quoteDate,
                   q.valid_until AS validUntil, q.status, q.total_int AS totalInt
            FROM lc_quotations q LEFT JOIN parties p ON p.id = q.customer_id`
    },
    {
      source: 'dtf',
      sql: `SELECT 'dtf' AS source, q.quote_number AS quoteNumber, COALESCE(p.name, '') AS customerName,
                   COALESCE(p.phone, '') AS customerPhone, q.quote_date AS quoteDate,
                   q.valid_until AS validUntil, q.status, q.total_int AS totalInt
            FROM dtf_quotations q LEFT JOIN parties p ON p.id = q.customer_id`
    }
  ]
  if (tableExists(sqlite, 'silk_quotations')) {
    sources.push({
      source: 'silk',
      sql: `SELECT 'silk' AS source, q.quote_number AS quoteNumber, COALESCE(c.name, '') AS customerName,
                   COALESCE(c.phone, '') AS customerPhone, q.quote_date AS quoteDate,
                   q.valid_until AS validUntil, q.status, q.total_int AS totalInt
            FROM silk_quotations q LEFT JOIN customers c ON c.id = q.customer_id`
    })
  }
  return sources
}

/**
 * متابعة عروض الأسعار ونسبة التحويل (حل 28): كام عرض اتقدم، كام اتحول لأمر،
 * كام اترفض، وكام لسه معلّق — لكل قسم، وللفترة المطلوبة.
 */
export function getQuoteConversionStats(
  sqlite: Database.Database,
  input: { from: string; to: string; today?: string }
): QuoteConversionStats {
  const from = input.from.slice(0, 10)
  const to = input.to.slice(0, 10)
  const today = (input.today ?? new Date().toISOString()).slice(0, 10)
  const policy = getQuotePolicy(sqlite)

  const rows: QuoteConversionRow[] = []
  const awaitingReply: AwaitingReplyQuote[] = []

  for (const source of quoteSourcesForStats(sqlite)) {
    const quotes = (
      sqlite.prepare(source.sql).all() as Array<{
      source: QuoteSource
      quoteNumber: string
      customerName: string
      customerPhone: string
      quoteDate: string
      validUntil: string
      status: string
      totalInt: number
      }>
    ).filter((quote) => {
      const day = quote.quoteDate.slice(0, 10)
      return day >= from && day <= to
    })

    let converted = 0
    let rejected = 0
    let expired = 0
    let open = 0
    let openValueInt = 0
    let convertedValueInt = 0

    for (const quote of quotes) {
      const isConverted = quote.status === 'converted'
      const isRejected = quote.status === 'rejected'
      const isExpiredQuote = isExpired(quote.validUntil, today)
      if (isConverted) {
        converted += 1
        convertedValueInt += quote.totalInt
        continue
      }
      if (isRejected) {
        rejected += 1
        continue
      }
      open += 1
      openValueInt += quote.totalInt
      if (isExpiredQuote) expired += 1
      const followUpDue = addDays(quote.quoteDate, policy.followUpDays)
      if (followUpDue <= today) {
        awaitingReply.push({
          source: source.source,
          quoteNumber: quote.quoteNumber,
          customerName: quote.customerName,
          customerPhone: quote.customerPhone,
          quoteDate: quote.quoteDate.slice(0, 10),
          validUntil: quote.validUntil.slice(0, 10),
          followUpDue,
          totalEgp: quote.totalInt / 10000,
          expired: isExpiredQuote
        })
      }
    }

    const total = quotes.length
    // نسبة التحويل = المحوّل ÷ إجمالي العروض (المرفوض جزء من الإجمالي المعروض جنبها)
    const denominator = total
    rows.push({
      source: source.source,
      total,
      converted,
      rejected,
      expired,
      open,
      conversionPct: denominator > 0 ? Number(((converted / denominator) * 100).toFixed(1)) : 0,
      openValueEgp: openValueInt / 10000,
      convertedValueEgp: convertedValueInt / 10000
    })
  }

  const totals = rows.reduce<QuoteConversionRow>(
    (acc, row) => ({
      source: acc.source,
      total: acc.total + row.total,
      converted: acc.converted + row.converted,
      rejected: acc.rejected + row.rejected,
      expired: acc.expired + row.expired,
      open: acc.open + row.open,
      conversionPct: 0,
      openValueEgp: acc.openValueEgp + row.openValueEgp,
      convertedValueEgp: acc.convertedValueEgp + row.convertedValueEgp
    }),
    {
      source: 'lc',
      total: 0,
      converted: 0,
      rejected: 0,
      expired: 0,
      open: 0,
      conversionPct: 0,
      openValueEgp: 0,
      convertedValueEgp: 0
    }
  )
  const denominator = totals.total - totals.rejected
  totals.conversionPct = denominator > 0 ? Number(((totals.converted / denominator) * 100).toFixed(1)) : 0

  awaitingReply.sort((a, b) => (a.followUpDue < b.followUpDue ? -1 : 1))
  return { from, to, rows, totals, awaitingReply }
}
