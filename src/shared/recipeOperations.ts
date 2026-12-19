import Decimal from 'decimal.js'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

/**
 * تكلفة عمليات الوصفة (الحل 2 + 3 في ورقة الحلول).
 *
 * الفكرة: الوصفة مش سطر مواد وبس — هي **مسار عمليات**: تصميم ← فيلم ← شبلونة ←
 * طباعة ← تجفيف ← كبس ← فرز ← تغليف. كل عملية ليها مركز عمل وسعر ساعة محسوب،
 * وزمن لكل قطعة أو لكل أمر.
 *
 * فصل «زمن لكل قطعة» عن «زمن لكل أمر» هو اللي بيخلي التجهيز يتحمّل على الكمية
 * الصح: تجهيز 4 ألوان تكلفته ثابتة، فبتتقسم على الكمية بدل ما تتحسب في القطعة.
 */

export type OperationTimeScope = 'per_piece' | 'per_order'

export interface RecipeOperationInput {
  /** اسم العملية كما يكتبه المستخدم: طباعة، تجفيف، كبس... */
  name: string
  /** سعر ساعة مركز العمل اللي بتنفّذ العملية (محسوب من بطاقة المعدل). */
  hourlyRateEgp: number
  minutes: number
  scope: OperationTimeScope
  /** مركز العمل اللي العملية بتتنفذ فيه (للربط بس، مش داخل الحساب). */
  workCenterId?: number | null
}

export interface RecipeOperationLineResult {
  name: string
  workCenterId: number | null
  scope: OperationTimeScope
  minutes: number
  hourlyRateEgp: number
  /** تكلفة العملية لكل قطعة أو لكل أمر حسب النطاق. */
  costEgp: number
  formula: string
}

export interface RecipeOperationsResult {
  lines: RecipeOperationLineResult[]
  /** مجموع تكاليف العمليات لكل قطعة (بدون توزيع ثابت الأمر). */
  perPieceEgp: number
  /** مجموع تكاليف العمليات لكل أمر (بدون قسمة). */
  perOrderEgp: number
  /** نصيب القطعة من عمليات الأمر الثابتة عند الكمية الحالية. */
  perOrderSharePerPieceEgp: number
  /** الإجمالي اللي يدخل في تكلفة القطعة. */
  totalPerPieceEgp: number
}

function toDecimal(value: number, label: string): Decimal {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label}: لازم رقم صفر أو أكتر`)
  }
  return new Decimal(value)
}

function fmt(value: Decimal): string {
  return value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)
}

/**
 * يحسب تكلفة عمليات الوصفة للقطعة والأمر.
 * بيرفض أي عملية بزمن سالب أو سعر سالب، وبيرفض كمية صفر لو فيه عمليات لكل أمر
 * (لأن القسمة عليها مش ممكنة).
 */
export function computeOperationsCost(
  operations: readonly RecipeOperationInput[],
  qty: number
): RecipeOperationsResult {
  if (operations.length === 0) {
    return {
      lines: [],
      perPieceEgp: 0,
      perOrderEgp: 0,
      perOrderSharePerPieceEgp: 0,
      totalPerPieceEgp: 0
    }
  }

  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('الكمية لازم تكون أكبر من صفر عشان تتحسب عمليات الأمر')
  }
  const quantity = new Decimal(qty)

  let perPiece = new Decimal(0)
  let perOrder = new Decimal(0)
  const lines: RecipeOperationLineResult[] = []

  for (const op of operations) {
    const minutes = toDecimal(op.minutes, `دقائق العملية «${op.name}»`)
    const rate = toDecimal(op.hourlyRateEgp, `سعر ساعة العملية «${op.name}»`)
    const cost = minutes.div(60).times(rate)

    if (op.scope === 'per_piece') perPiece = perPiece.plus(cost)
    else perOrder = perOrder.plus(cost)

    lines.push({
      name: op.name,
      workCenterId: op.workCenterId ?? null,
      scope: op.scope,
      minutes: op.minutes,
      hourlyRateEgp: op.hourlyRateEgp,
      costEgp: cost.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
      formula: `${op.minutes} دقيقة × (${fmt(rate)} ÷ 60)`
    })
  }

  const orderShare = perOrder.div(quantity)

  return {
    lines,
    perPieceEgp: perPiece.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    perOrderEgp: perOrder.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    perOrderSharePerPieceEgp: orderShare.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    totalPerPieceEgp: perPiece.plus(orderShare).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
  }
}


/**
 * تحقق منع الحساب المزدوج.
 *
 * سعر ساعة المركز مبني أصلاً على أجر العمالة المباشرة ومستهلكات المركز (حل 1).
 * فلو نفس الأمر بيستخدم عملية على مركز، ممنوع نضيف عمالة أو مستهلكات تاني
 * كبند منفصل — وإلا التكلفة تطلع مضاعفة والربح يبان أقل من الحقيقة.
 */
export interface DoubleCountCheckInput {
  operations: readonly RecipeOperationInput[]
  /** دقائق عمالة مسجلة خارج مراكز العمل (على مستوى الوصفة). */
  manualLaborMinutesPerPiece?: number
  /** مستهلكات مسجلة كبند منفصل على مستوى الوصفة. */
  separateConsumablesEgp?: number
}

export function assertNoDoubleCounting(input: DoubleCountCheckInput): void {
  const centerOperations = input.operations.filter((op) => (op.workCenterId ?? null) !== null)
  if (centerOperations.length === 0) return

  if ((input.manualLaborMinutesPerPiece ?? 0) > 0) {
    throw new Error(
      'العمالة محسوبة مرتين: العملية على مركز عمل سعر ساعته داخل فيه الأجر، فمينفعش تضيف دقائق عمالة منفصلة لنفس الأمر'
    )
  }
  if ((input.separateConsumablesEgp ?? 0) > 0) {
    throw new Error(
      'المستهلكات محسوبة مرتين: مستهلكات المركز داخلة في سعر الساعة، فمينفعش تتضاف كبند منفصل لنفس الأمر'
    )
  }
}

export interface RecipeFullCostInput {
  operations: readonly RecipeOperationInput[]
  qty: number
  /** عمالة مسجلة خارج مراكز العمل (اختياري). */
  manualLaborMinutesPerPiece?: number
  manualLaborRatePerHourEgp?: number
  /** مستهلكات مسجلة كبند منفصل (اختياري). */
  separateConsumablesEgp?: number
}

export interface RecipeFullCostResult {
  operations: RecipeOperationsResult
  manualLaborPerPieceEgp: number
  separateConsumablesPerPieceEgp: number
  /** إجمالي تكلفة التشغيل للقطعة بعد منع الحساب المزدوج. */
  totalPerPieceEgp: number
}

/**
 * تكلفة تشغيل الوصفة كاملة: عمليات المراكز + (لو موجودة) عمالة/مستهلكات خارج
 * المراكز. بترفض أي مدخل بيحسب نفس التكلفة مرتين.
 */
export function computeRecipeRunCost(input: RecipeFullCostInput): RecipeFullCostResult {
  const operations = computeOperationsCost(input.operations, input.qty)

  assertNoDoubleCounting({
    operations: input.operations,
    manualLaborMinutesPerPiece: input.manualLaborMinutesPerPiece,
    separateConsumablesEgp: input.separateConsumablesEgp
  })

  const manualLabor = new Decimal(input.manualLaborMinutesPerPiece ?? 0)
    .div(60)
    .times(input.manualLaborRatePerHourEgp ?? 0)
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
  const consumables = new Decimal(input.separateConsumablesEgp ?? 0).toDecimalPlaces(
    4,
    Decimal.ROUND_HALF_UP
  )

  return {
    operations,
    manualLaborPerPieceEgp: manualLabor.toNumber(),
    separateConsumablesPerPieceEgp: consumables.toNumber(),
    totalPerPieceEgp: new Decimal(operations.totalPerPieceEgp)
      .plus(manualLabor)
      .plus(consumables)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
      .toNumber()
  }
}
