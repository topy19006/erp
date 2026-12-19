import Decimal from 'decimal.js'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

/**
 * الهالك والفرز جوه المعادلة (الحل 4).
 *
 * الفرق اللي بيضيّع فلوس في الورشة: «قطع مطبوعة» ≠ «قطع سليمة». لو حسبت
 * التكلفة على المطبوع، كل قطعة بايظة بتاكل من ربحك بصمت. القاعدة الصح:
 *
 *   تكلفة القطعة السليمة = (تكلفة القطعة × (1 + هالك المواد٪)) ÷ (1 − نسبة الفرز٪)
 *
 * ونسبة الفرز كمان بتحدد الكمية اللي لازم تتطبع عشان تسلّم كمية سليمة.
 */

export interface WasteInput {
  /** تكلفة القطعة قبل الهالك والفرز. */
  perPieceCostEgp: number
  /** هالك مواد ٪ (حبر ضايع، فيلم تالف، تجربة). */
  wastePct: number
  /** نسبة الفرز ٪ (قطع مطبوعة مش سليمة). */
  scrapPct: number
}

export interface WasteResult {
  /** التكلفة النهائية للقطعة السليمة. */
  costPerGoodPieceEgp: number
  /** الزيادة بسبب الهالك والفرز. */
  extraPerPieceEgp: number
  wastePct: number
  scrapPct: number
  formula: string
}

function pct(value: number, label: string): Decimal {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label}: لازم نسبة صفر أو أكتر`)
  return new Decimal(value).div(100)
}

/**
 * يحسب تكلفة القطعة السليمة بعد هالك المواد ونسبة الفرز.
 * بيرفض نسبة فرز 100% أو أكتر (مفيش قطع سليمة أصلًا).
 */
export function computeWasteAdjustedCost(input: WasteInput): WasteResult {
  if (!Number.isFinite(input.perPieceCostEgp) || input.perPieceCostEgp < 0) {
    throw new Error('تكلفة القطعة: لازم رقم صفر أو أكتر')
  }
  const waste = pct(input.wastePct, 'هالك المواد')
  const scrap = pct(input.scrapPct, 'نسبة الفرز')
  if (scrap.greaterThanOrEqualTo(1)) {
    throw new Error('نسبة الفرز لازم تكون أقل من 100%')
  }

  const base = new Decimal(input.perPieceCostEgp)
  const withWaste = base.times(new Decimal(1).plus(waste))
  const perGood = withWaste.div(new Decimal(1).minus(scrap))

  return {
    costPerGoodPieceEgp: perGood.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    extraPerPieceEgp: perGood
      .minus(base)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
      .toNumber(),
    wastePct: input.wastePct,
    scrapPct: input.scrapPct,
    formula: `(${input.perPieceCostEgp} × (1 + ${input.wastePct}%)) ÷ (1 − ${input.scrapPct}%)`
  }
}

/**
 * عدد القطع اللي لازم تتطبع عشان تسلّم `goodQty` قطعة سليمة.
 * بيتقرّب لأعلى دايمًا: مينفعش تطبع 526.3 قطعة.
 */
export function printedQtyForGoodQty(goodQty: number, scrapPct: number): number {
  if (!Number.isInteger(goodQty) || goodQty <= 0) throw new Error('الكمية السليمة لازم تكون عدد أكبر من صفر')
  const scrap = pct(scrapPct, 'نسبة الفرز')
  if (scrap.greaterThanOrEqualTo(1)) throw new Error('نسبة الفرز لازم تكون أقل من 100%')
  return new Decimal(goodQty)
    .div(new Decimal(1).minus(scrap))
    .toDecimalPlaces(0, Decimal.ROUND_UP)
    .toNumber()
}

/** الكمية السليمة المتوقعة من كمية مطبوعة ونسبة فرز. */
export function goodQtyFromPrinted(printedQty: number, scrapPct: number): number {
  if (!Number.isInteger(printedQty) || printedQty <= 0) {
    throw new Error('الكمية المطبوعة لازم تكون عدد أكبر من صفر')
  }
  const scrap = pct(scrapPct, 'نسبة الفرز')
  if (scrap.greaterThanOrEqualTo(1)) throw new Error('نسبة الفرز لازم تكون أقل من 100%')
  return new Decimal(printedQty)
    .times(new Decimal(1).minus(scrap))
    .toDecimalPlaces(0, Decimal.ROUND_DOWN)
    .toNumber()
}
