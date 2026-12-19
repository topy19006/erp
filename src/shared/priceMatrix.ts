import Decimal from 'decimal.js'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

/**
 * مصفوفة السعر: كمية × عدد ألوان (الحل 5) + حارس الهامش (الحل 7).
 *
 * الفكرة اللي كل برامج السلك سكرين بتشتغل بيها (DecoNetwork / Teesom / ShopWorks):
 * العميل بيسأل «بكام 200؟ وبكام 1000؟» — والإجابة مش رقم مكتوب، هي نفس
 * المعادلة بكميات مختلفة. التجهيز ثابت لكل أمر، فبيتقسم على الكمية، وبيغلى
 * مع كل لون زيادة.
 *
 *   تكلفة القطعة = تكلفة القطعة المتغيرة + (ثابت الأمر + عدد الألوان × تجهيز اللون) ÷ الكمية
 *   السعر        = التكلفة ÷ (1 − الهامش)        ← هامش على السعر مش ماركب على التكلفة
 */

export interface PriceMatrixInput {
  /** تكلفة القطعة المتغيرة: مواد + عمليات بتتنفذ لكل قطعة. */
  perPieceCostEgp: number
  /** تكاليف ثابتة على الأمر كله (إعداد ماكينة، إدارة أمر). */
  fixedPerOrderEgp: number
  /** تكلفة تجهيز اللون الواحد: شبلونة + إيمولشن + فيلم + وقت شد وتسجيل. */
  setupPerColorEgp: number
  /** الكميات المطلوب تسعيرها (200 / 500 / 1000 ...). */
  quantities: number[]
  /** أعداد الألوان المطلوب تسعيرها (1..6). */
  colorCounts: number[]
  /** الهامش المطلوب على السعر (٪). مثال: 20% هامش ≠ 20% ماركب. */
  marginPct: number
  /** أقل هامش مسموح: أي خلية تحته بتتعلم كـ«تحت الحد». */
  minMarginPct?: number
  /**
   * معامل سعر على السعر النهائي (حل 9 — مدة التسليم): 1 = عادي، 1.15 = سريع،
   * 1.30 = عاجل. بيضرب السعر بعد الهامش، والهامش الفعلي بيتحسب من جديد لأن
   * زيادة السعر بترفع الهامش الحقيقي.
   */
  priceFactor?: number
}

export interface PriceCell {
  qty: number
  colorCount: number
  /** التكلفة الكاملة للقطعة عند الكمية وعدد الألوان دي. */
  costPerPieceEgp: number
  /** نصيب القطعة من تجهيز الأمر عند الكمية دي. */
  setupPerPieceEgp: number
  sellingPriceEgp: number
  profitPerPieceEgp: number
  /** الهامش الفعلي على السعر (٪). */
  marginPct: number
  /** هل الهامش أقل من الحد المسموح؟ */
  belowFloor: boolean
  /** إجمالي الأمر بالتكلفة وبسعر البيع. */
  orderCostEgp: number
  orderRevenueEgp: number
}

export interface PriceMatrixRow {
  colorCount: number
  cells: PriceCell[]
}

export interface PriceMatrixResult {
  rows: PriceMatrixRow[]
  quantities: number[]
  colorCounts: number[]
  marginPct: number
}

/** تحويل ماركب على التكلفة إلى هامش على السعر: هامش = ماركب ÷ (1 + ماركب). */
export function markupToMarginPct(markupPct: number): number {
  if (!Number.isFinite(markupPct) || markupPct <= -100) throw new Error('الماركب لازم يكون رقم أكبر من -100')
  const m = new Decimal(markupPct).div(100)
  return m.div(new Decimal(1).plus(m)).times(100).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
}

/** تحويل هامش على السعر إلى ماركب على التكلفة: ماركب = هامش ÷ (1 − هامش). */
export function marginToMarkupPct(marginPct: number): number {
  if (!Number.isFinite(marginPct) || marginPct >= 100) throw new Error('الهامش لازم يكون أقل من 100%')
  const m = new Decimal(marginPct).div(100)
  return m.div(new Decimal(1).minus(m)).times(100).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
}

function money(value: number, label: string): Decimal {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label}: لازم رقم صفر أو أكتر`)
  return new Decimal(value)
}

function round4(value: Decimal): number {
  return value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
}

/**
 * يبني المصفوفة كاملة. بيرفض الكميات والألوان غير الصالحة وهامش 100% أو أكتر
 * (لأن القسمة على صفر بتبقى سعر لا نهائي).
 */
export function computePriceMatrix(input: PriceMatrixInput): PriceMatrixResult {
  const perPiece = money(input.perPieceCostEgp, 'تكلفة القطعة المتغيرة')
  const fixed = money(input.fixedPerOrderEgp, 'ثابت الأمر')
  const perColor = money(input.setupPerColorEgp, 'تجهيز اللون')

  if (!Number.isFinite(input.marginPct) || input.marginPct < 0 || input.marginPct >= 100) {
    throw new Error('الهامش لازم يكون بين 0 و100 غير شامل 100')
  }
  const margin = new Decimal(input.marginPct).div(100)
  const divisor = new Decimal(1).minus(margin)
  const factor = input.priceFactor === undefined ? new Decimal(1) : new Decimal(input.priceFactor)
  if (!factor.isFinite() || factor.lessThanOrEqualTo(0)) throw new Error('معامل السعر لازم يكون أكبر من صفر')
  const minMargin = input.minMarginPct ?? null

  const quantities = [...new Set(input.quantities)].sort((a, b) => a - b)
  const colorCounts = [...new Set(input.colorCounts)].sort((a, b) => a - b)

  if (quantities.length === 0) throw new Error('لازم كمية واحدة على الأقل')
  if (colorCounts.length === 0) throw new Error('لازم عدد ألوان واحد على الأقل')
  for (const q of quantities) {
    if (!Number.isInteger(q) || q <= 0) throw new Error('الكميات لازم تكون أعداد صحيحة أكبر من صفر')
  }
  for (const c of colorCounts) {
    if (!Number.isInteger(c) || c < 0) throw new Error('عدد الألوان لازم يكون عدد صحيح صفر أو أكتر')
  }

  const rows: PriceMatrixRow[] = colorCounts.map((colorCount) => {
    const cells = quantities.map((qty) => {
      const setupTotal = fixed.plus(perColor.times(colorCount))
      const setupPerPiece = setupTotal.div(qty)
      const costPerPiece = perPiece.plus(setupPerPiece)
      const sellingPrice = costPerPiece.div(divisor).times(factor)
      const profitPerPiece = sellingPrice.minus(costPerPiece)
      const effectiveMargin = sellingPrice.isZero()
        ? new Decimal(0)
        : profitPerPiece.div(sellingPrice).times(100)

      return {
        qty,
        colorCount,
        costPerPieceEgp: round4(costPerPiece),
        setupPerPieceEgp: round4(setupPerPiece),
        sellingPriceEgp: round4(sellingPrice),
        profitPerPieceEgp: round4(profitPerPiece),
        marginPct: round4(effectiveMargin),
        belowFloor: minMargin !== null ? effectiveMargin.lessThan(minMargin) : false,
        orderCostEgp: round4(costPerPiece.times(qty)),
        orderRevenueEgp: round4(sellingPrice.times(qty))
      }
    })
    return { colorCount, cells }
  })

  return { rows, quantities, colorCounts, marginPct: input.marginPct }
}

/**
 * السعر الأرضي (حل 7): أقل سعر يقبل تغطية التكلفة المتغيرة + مساهمة دنيا،
 * بيتحسب عند أكبر كمية (أقل نصيب تجهيز) عشان يبقى حد أدنى عادل.
 */
export function computeFloorPricePerPiece(input: {
  perPieceCostEgp: number
  fixedPerOrderEgp: number
  setupPerColorEgp: number
  colorCount: number
  qty: number
  minContributionPct: number
}): number {
  const perPiece = money(input.perPieceCostEgp, 'تكلفة القطعة المتغيرة')
  const fixed = money(input.fixedPerOrderEgp, 'ثابت الأمر')
  const perColor = money(input.setupPerColorEgp, 'تجهيز اللون')
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new Error('الكمية لازم تكون أكبر من صفر')
  if (!Number.isFinite(input.minContributionPct) || input.minContributionPct < 0) {
    throw new Error('المساهمة الدنيا لازم تكون صفر أو أكتر')
  }

  const costPerPiece = perPiece.plus(fixed.plus(perColor.times(input.colorCount)).div(input.qty))
  const contribution = new Decimal(1).plus(new Decimal(input.minContributionPct).div(100))
  return round4(costPerPiece.times(contribution))
}
