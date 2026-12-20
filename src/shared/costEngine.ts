import Decimal from 'decimal.js'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

/**
 * محرك التكلفة الموحّد لكل الأقسام.
 * التكلفة تُبنى من مدخلات المستخدم فقط: سعر وحدة الخامة + الكمية المستهلكة لكل قطعة
 * أو لكل أمر، وقت التشغيل وأجر الساعة، نسبة الهالك، والتكاليف الثابتة الموزعة.
 * لا توجد أي أسعار ثابتة في الكود: كل الأسعار تأتي من شاشة «الخامات والأسعار».
 */

export const COST_DEPARTMENTS = ['silk_screen', 'dtf', 'lc', 'sewing'] as const
export type CostDepartment = (typeof COST_DEPARTMENTS)[number]

/** وحدة شراء الخامة: السعر يُدخل لكل وحدة منها. */
export const MATERIAL_UNITS = ['kg', 'g', 'l', 'ml', 'm', 'm2', 'piece', 'sheet', 'hour'] as const
export type MaterialUnit = (typeof MATERIAL_UNITS)[number]

/** الوحدة التي تُكتب بها كمية الاستهلاك في الوصفة، وكلها أجزاء من وحدة الشراء. */
export const RECIPE_UNITS = ['g', 'kg', 'ml', 'l', 'cm', 'm', 'cm2', 'm2', 'piece', 'sheet', 'hour'] as const
export type RecipeUnit = (typeof RECIPE_UNITS)[number]

export type RecipeLineScope = 'per_piece' | 'per_order'

/**
 * معامل التحويل من وحدة الوصفة إلى وحدة شراء الخامة.
 *
 * الحل 17: الجدول ده افتراضي فقط؛ التطبيق بيقرا المعاملات من قاعدة البيانات
 * (unit_conversions) وبيمرّرها للمحرك، فالمستخدم يعدّلها ويراجعها من شاشة
 * الوحدات. القيم هنا هي نفس اللي كانت مزروعة، عشان الحساب يفضل زي ما هو لو
 * حد نادى المحرك من غير معاملات.
 */
export type UnitConversions = Record<MaterialUnit, Partial<Record<RecipeUnit, string>>>

export const DEFAULT_UNIT_CONVERSIONS: UnitConversions = {
  kg: { g: '0.001', kg: '1' },
  g: { g: '1', kg: '1000' },
  l: { ml: '0.001', l: '1' },
  ml: { ml: '1', l: '1000' },
  m: { cm: '0.01', m: '1' },
  m2: { cm2: '0.0001', m2: '1' },
  piece: { piece: '1' },
  sheet: { sheet: '1', piece: '1' },
  hour: { hour: '1' }
}

/** هل يمكن كتابة كمية الوصفة بهذه الوحدة لخامة وحدة شرائها `materialUnit`؟ */
export function isRecipeUnitCompatible(materialUnit: MaterialUnit, recipeUnit: RecipeUnit): boolean {
  return DEFAULT_UNIT_CONVERSIONS[materialUnit][recipeUnit] !== undefined
}

/** الوحدات المسموحة لكتابة استهلاك خامة وحدة شرائها `materialUnit`. */
export function recipeUnitsFor(materialUnit: MaterialUnit): RecipeUnit[] {
  return Object.keys(DEFAULT_UNIT_CONVERSIONS[materialUnit]) as RecipeUnit[]
}

/** تحويل كمية من وحدة الوصفة إلى وحدة شراء الخامة. */
export function qtyToMaterialUnit(
  qty: Decimal.Value,
  materialUnit: MaterialUnit,
  recipeUnit: RecipeUnit,
  conversions: UnitConversions = DEFAULT_UNIT_CONVERSIONS
): Decimal {
  const factor = conversions[materialUnit]?.[recipeUnit]
  if (factor === undefined) {
    throw new Error(`وحدة غير متوافقة: ${recipeUnit} لا تُستخدم مع خامة بوحدة ${materialUnit}`)
  }
  return new Decimal(qty).times(factor)
}

export interface CostEngineMaterialInput {
  materialId: number
  name: string
  /** وحدة شراء الخامة كما هي في شاشة الخامات (كجم/لتر/متر/متر مربع/قطعة/ورقة). */
  unit: MaterialUnit
  /** سعر وحدة الشراء بالجنيه (مثال: 500 لكيلو الحبر). */
  unitPriceEgp: number
}

export interface CostEngineLineInput {
  materialId: number
  /** الكمية المستهلكة لكل قطعة أو لكل أمر حسب `scope`. */
  qty: number
  /** وحدة كتابة الكمية في الوصفة (جرام/مللي/سم/متر/سم²/م²/قطعة/ورقة). */
  unit: RecipeUnit
  scope: RecipeLineScope
  note?: string
}

export interface CostEngineRecipeInput {
  qty: number
  lines: CostEngineLineInput[]
  /** دقائق التشغيل (تحضير + تشغيل) لكل قطعة. */
  laborMinutesPerPiece: number
  /** أجر ساعة العمل أو أجر الصنايعي. */
  laborRatePerHourEgp: number
  /** هالك افتراضي على الخامات والعمالة، بالنسبة المئوية. */
  wastePct: number
  /** تكاليف ثابتة موزعة لكل قطعة (كهربا/إيجار/إهلاك). */
  overheadPerPieceEgp: number
  /** تكاليف ثابتة على الأمر كله (تحضير الشبلونة/إعداد الماكينة). */
  overheadPerOrderEgp: number
  /** هامش الربح المطلوب من سعر البيع، بالنسبة المئوية (لازم بين 0 و100، يُستخدم لو مفيش سعر يدوي). */
  marginPct: number
  /** سعر بيع يدخله المستخدم للقطعة؛ لو موجود يُحسب الهامش منه بدل الهامش المطلوب. */
  manualSellingPriceEgp?: number | null
}

export interface CostEngineLineResult {
  materialId: number
  name: string
  scope: RecipeLineScope
  qty: number
  unit: RecipeUnit
  /** الكمية بعد التحويل لوحدة شراء الخامة. */
  qtyInMaterialUnit: number
  unitPriceEgp: number
  /** تكلفة السطر لكل قطعة أو لكل أمر حسب النطاق. */
  costEgp: number
  /** نص التحويل للعرض: 4 g × 500 EGP/kg. */
  formula: string
}

export interface CostEngineResult {
  qty: number
  lines: CostEngineLineResult[]
  materialPerPieceEgp: number
  materialPerOrderEgp: number
  laborPerPieceEgp: number
  wastePerPieceEgp: number
  wastePerOrderEgp: number
  overheadPerPieceEgp: number
  overheadPerOrderEgp: number
  /** تكلفة القطعة المتغيرة: خامات + عمالة + هالك + ثابت/قطعة. */
  variableCostPerPieceEgp: number
  /** نصيب القطعة من تكاليف الأمر الثابتة عند الكمية الحالية. */
  setupCostPerPieceEgp: number
  unitCostEgp: number
  totalCostEgp: number
  unitSellingPriceEgp: number
  totalSellingEgp: number
  profitPerPieceEgp: number
  totalProfitEgp: number
  /** هامش الربح كنسبة من سعر البيع. */
  marginPct: number
  /** مضاعف الربح على التكلفة (سعر البيع ÷ التكلفة − 1). */
  markupPct: number
  priceSource: 'manual' | 'margin'
  warnings: string[]
}

const round2 = (value: Decimal): number => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
const round4 = (value: Decimal): number => value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()

function nonNegative(value: number | null | undefined, fallback = 0): Decimal {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return new Decimal(fallback)
  return new Decimal(n)
}

/**
 * يحسب تكلفة القطعة والأمر وسعر البيع من وصفة استهلاك وأسعار خامات.
 * كل الحساب بـ Decimal بدون تقريب وسطي؛ التقريب للقرش في النهاية فقط.
 */
export function computeRecipeCost(
  recipe: CostEngineRecipeInput,
  materials: CostEngineMaterialInput[],
  conversions: UnitConversions = DEFAULT_UNIT_CONVERSIONS
): CostEngineResult {
  const qty = Math.max(1, Math.floor(recipe.qty || 1))
  const qtyDec = new Decimal(qty)
  const warnings: string[] = []

  const materialById = new Map<number, CostEngineMaterialInput>()
  for (const material of materials) materialById.set(material.materialId, material)

  let materialPerPiece = new Decimal(0)
  let materialPerOrder = new Decimal(0)
  const lines: CostEngineLineResult[] = []

  for (const line of recipe.lines) {
    const material = materialById.get(line.materialId)
    if (!material) {
      warnings.push(`بند في الوصفة بيشاور على خامة مش موجودة (${line.materialId})`)
      continue
    }
    const lineQty = nonNegative(line.qty)
    if (lineQty.lte(0)) continue
    let qtyInMaterialUnit: Decimal
    try {
      qtyInMaterialUnit = qtyToMaterialUnit(lineQty, material.unit, line.unit, conversions)
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error))
      continue
    }
    const cost = qtyInMaterialUnit.times(nonNegative(material.unitPriceEgp))
    if (line.scope === 'per_order') materialPerOrder = materialPerOrder.plus(cost)
    else materialPerPiece = materialPerPiece.plus(cost)
    lines.push({
      materialId: material.materialId,
      name: material.name,
      scope: line.scope,
      qty: lineQty.toNumber(),
      unit: line.unit,
      qtyInMaterialUnit: round4(qtyInMaterialUnit),
      unitPriceEgp: material.unitPriceEgp,
      costEgp: round2(cost),
      formula: `${lineQty.toNumber()} ${line.unit} × ${material.unitPriceEgp} EGP/${material.unit}`
    })
  }

  const laborPerPiece = nonNegative(recipe.laborMinutesPerPiece)
    .div(60)
    .times(nonNegative(recipe.laborRatePerHourEgp))
  const wasteFrac = nonNegative(recipe.wastePct).div(100)
  const wastePerPiece = materialPerPiece.plus(laborPerPiece).times(wasteFrac)
  const wastePerOrder = materialPerOrder.times(wasteFrac)
  const overheadPerPiece = nonNegative(recipe.overheadPerPieceEgp)
  const overheadPerOrder = nonNegative(recipe.overheadPerOrderEgp)

  const variableCostPerPiece = materialPerPiece
    .plus(laborPerPiece)
    .plus(wastePerPiece)
    .plus(overheadPerPiece)
  const setupTotal = materialPerOrder.plus(wastePerOrder).plus(overheadPerOrder)
  const setupCostPerPiece = setupTotal.div(qtyDec)
  const unitCost = variableCostPerPiece.plus(setupCostPerPiece)
  const totalCost = variableCostPerPiece.times(qtyDec).plus(setupTotal)

  const manual = recipe.manualSellingPriceEgp
  const hasManual =
    manual !== null && manual !== undefined && Number.isFinite(Number(manual)) && Number(manual) > 0
  // الهامش هنا هامش ربح حقيقي من سعر البيع: السعر = التكلفة ÷ (1 − الهامش).
  // هامش 100% أو أكتر بيقسم على صفر أو على رقم سالب، فبنرفضه برسالة واضحة
  // بدل ما نطلّع سعر لا نهائي أو سالب. والهامش السالب مرفوض كمان.
  const marginPctInput = new Decimal(Number(recipe.marginPct))
  if (!hasManual) {
    if (!marginPctInput.isFinite() || marginPctInput.lte(0)) {
      throw new Error('الهامش لازم يكون أكبر من صفر وأقل من 100%')
    }
    if (marginPctInput.gte(100)) {
      throw new Error('الهامش لازم يكون أقل من 100%')
    }
  }
  const unitSelling = hasManual
    ? new Decimal(Number(manual))
    : unitCost.div(new Decimal(1).minus(marginPctInput.div(100)))
  const totalSelling = unitSelling.times(qtyDec)
  const profitPerPiece = unitSelling.minus(unitCost)
  const totalProfit = totalSelling.minus(totalCost)
  const marginPct = unitSelling.gt(0) ? profitPerPiece.div(unitSelling).times(100) : new Decimal(0)
  const markupPct = unitCost.gt(0) ? unitSelling.div(unitCost).times(100).minus(100) : new Decimal(0)

  if (unitCost.lte(0)) warnings.push('التكلفة صفر: راجع أسعار الخامات وبنود الوصفة')
  if (unitSelling.lt(unitCost)) warnings.push('سعر البيع أقل من التكلفة')
  if (!hasManual && marginPctInput.lt(10)) warnings.push('هامش الربح أقل من 10%')

  return {
    qty,
    lines,
    materialPerPieceEgp: round2(materialPerPiece),
    materialPerOrderEgp: round2(materialPerOrder),
    laborPerPieceEgp: round2(laborPerPiece),
    wastePerPieceEgp: round2(wastePerPiece),
    wastePerOrderEgp: round2(wastePerOrder),
    overheadPerPieceEgp: round2(overheadPerPiece),
    overheadPerOrderEgp: round2(overheadPerOrder),
    variableCostPerPieceEgp: round2(variableCostPerPiece),
    setupCostPerPieceEgp: round2(setupCostPerPiece),
    unitCostEgp: round2(unitCost),
    totalCostEgp: round2(totalCost),
    unitSellingPriceEgp: round2(unitSelling),
    totalSellingEgp: round2(totalSelling),
    profitPerPieceEgp: round2(profitPerPiece),
    totalProfitEgp: round2(totalProfit),
    marginPct: round2(marginPct),
    markupPct: round2(markupPct),
    priceSource: hasManual ? 'manual' : 'margin',
    warnings
  }
}
