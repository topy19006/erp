import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE, toMoneyInt } from '@shared/money'
import { catalogKindPriceInt, catalogLinkedPriceInt } from '@main/db/costCatalogMigration'
import { gramsToKg, minutesToHours, perHourToPerMinute } from '@shared/units'
import {
  computeProfitAndMargin,
  computeProfitabilityMetrics,
  type CostingResult,
  type CostingStrategy
} from '@main/modules/production/core'

export type SilkBlanksSource = 'own' | 'customer'
export type SilkScreenMode = 'new' | 'reuse'
export type SilkAmortizationMode = 'per_job' | 'planned_reuse'
export type SilkRoundingPolicy = 'job_total_first' | 'per_piece_first'
export type SilkOverheadMethod = 'per_piece' | 'pct_of_labor'

export interface SilkColorEngineInput {
  name: string
  isUnderbase: boolean
  areaCm2: number
  coveragePct: number
  depositGramsPerCm2: number
  inkPricePerKg: number
  additivePct: number
  isSpecialInk: boolean
  meshCount: number
  screenMode: SilkScreenMode
  screenPrepCost: number // frame/planned + mesh + emulsion + film + chem (0 if reuse)
}

export interface SilkScreenEngineInput {
  goodQty: number
  defectRatePct: number
  inkLossPct: number
  fixedInkPerScreenG: number
  reclaimCostPerScreen: number
  setupMinutesPerScreen: number
  piecesPerHour: number
  machineCostPerHour: number
  crewSize: number
  laborRatePerHour: number
  finishingMinutesPerPiece: number
  blanksSource: SilkBlanksSource
  blankUnitCost: number
  customerBlankTolerancePct: number
  overheadMethod: SilkOverheadMethod
  overheadRate: number // EGP/piece OR % of labor
  isRush: boolean
  rushSurchargePct: number
  specialInkSurchargePct: number
  amortizationMode: SilkAmortizationMode
  plannedReuses: number
  roundingPolicy: SilkRoundingPolicy
  sellingPricePerPiece: number
  breakpoints: number[]
  colors: SilkColorEngineInput[]
}

export interface SilkScreenCostLine {
  category: string
  description: string
  isFixed: boolean
  estimatedInt: number
  formulaExplanation: string
}

export interface SilkScreenCostCurvePoint {
  qty: number
  grossQty: number
  totalCostInt: number
  costPerGoodPieceInt: number
  fixedPerPieceInt: number
  variablePerPieceInt: number
}

export interface SilkScreenEngineOutput extends CostingResult {
  goodQty: number
  grossQty: number
  spoiledQty: number
  fixedCostInt: number
  variableCostInt: number
  costPerGoodPieceInt: number
  setupCostPerPieceInt: number
  customerBlankClaimQty: number
  breakEvenPiecesAtPrice: number | null
  costCurve: SilkScreenCostCurvePoint[]
  detailedLines: SilkScreenCostLine[]
}

function roundMoneyInt(d: Decimal): number {
  return d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
}

function validateEngineInput(input: SilkScreenEngineInput): void {
  if (!Number.isFinite(input.goodQty) || input.goodQty <= 0) {
    throw new Error('يجب أن تكون الكمية المطلوبة أكبر من صفر')
  }
  if (input.defectRatePct < 0 || input.defectRatePct >= 100) {
    throw new Error('نسبة الهالك/العيوب يجب أن تكون بين 0 و أقل من 100%')
  }
  if (!Number.isFinite(input.piecesPerHour) || input.piecesPerHour <= 0) {
    throw new Error('معدل إنتاج الماكينة (قطعة/ساعة) يجب أن يكون أكبر من صفر')
  }
  if (!Number.isFinite(input.laborRatePerHour) || input.laborRatePerHour < 0) {
    throw new Error('معدل أجر العمالة بالساعة غير صالح')
  }
  if (input.crewSize <= 0) {
    throw new Error('عدد أفراد الطاقم يجب أن يكون أكبر من صفر')
  }
  if (input.colors.length === 0) {
    throw new Error('يجب إضافة لون واحد على الأقل للتسعير')
  }
  for (const c of input.colors) {
    // الحقول الرقمية ممكن تيجي ناقصة من مسار API (عرض سعر محفوظ ناقص)،
    // وundefined في المقارنة بيرجع false فيعدّي ويتحول لخطأ Decimal إنجليزي غامض.
    if (
      !Number.isFinite(c.areaCm2) ||
      !Number.isFinite(c.coveragePct) ||
      !Number.isFinite(c.depositGramsPerCm2) ||
      c.areaCm2 <= 0 ||
      c.coveragePct < 0 ||
      c.depositGramsPerCm2 <= 0
    ) {
      throw new Error(`بيانات المساحة أو التغطية أو الكثافة ناقصة أو غير صالحة للون (${c.name})`)
    }
    if (c.inkPricePerKg < 0) {
      throw new Error(`سعر الحبر غير صالح للون (${c.name})`)
    }
  }
}

/**
 * Pure Silk Screen cost calculation (single job, no DB calls).
 */
export function calculateSingleSilkScreenJob(
  input: SilkScreenEngineInput
): Omit<SilkScreenEngineOutput, 'costCurve'> {
  validateEngineInput(input)

  const q = new Decimal(input.goodQty)
  const defectFrac = new Decimal(input.defectRatePct).div(100)
  // a. Gross qty G = ceil(Q / (1 - defect_rate))
  const grossQty = q.div(new Decimal(1).minus(defectFrac)).ceil().toNumber()
  const g = new Decimal(grossQty)
  const spoiledQty = grossQty - input.goodQty

  const inkLossFactor = new Decimal(1).plus(new Decimal(input.inkLossPct).div(100))
  const screenCount = input.colors.length

  // b. Ink per color (g) = G * area_cm2 * coverage% * deposit_g_per_cm2 * (1 + ink_loss%) + fixed_ink_per_screen_g
  let inkTotalEgp = new Decimal(0)
  let totalInkGrams = new Decimal(0)
  let hasSpecialInk = false

  for (const color of input.colors) {
    if (color.isSpecialInk) hasSpecialInk = true
    const covFrac = new Decimal(color.coveragePct).div(100)
    const variableGrams = g
      .times(color.areaCm2)
      .times(covFrac)
      .times(color.depositGramsPerCm2)
      .times(inkLossFactor)
    const colorGrams = variableGrams.plus(input.fixedInkPerScreenG)
    totalInkGrams = totalInkGrams.plus(colorGrams)

    const additiveFactor = new Decimal(1).plus(new Decimal(color.additivePct).div(100))
    const colorKg = gramsToKg(colorGrams)
    const colorCost = colorKg.times(color.inkPricePerKg).times(additiveFactor)
    inkTotalEgp = inkTotalEgp.plus(colorCost)
  }

  // c. Screens (new = prep amortized per setting; reused = 0 prep) + reclaim
  let screenPrepTotal = new Decimal(0)
  let newScreensCount = 0
  for (const color of input.colors) {
    if (color.screenMode === 'new') {
      newScreensCount += 1
      const prep = new Decimal(color.screenPrepCost)
      const amortized =
        input.amortizationMode === 'planned_reuse' && input.plannedReuses > 1
          ? prep.div(input.plannedReuses)
          : prep
      screenPrepTotal = screenPrepTotal.plus(amortized)
    }
  }
  const reclaimTotal = new Decimal(screenCount).times(input.reclaimCostPerScreen)
  const screensTotalEgp = screenPrepTotal.plus(reclaimTotal)

  // d. Setup (FIXED) = minutes_per_screen * screens * crew * labor_rate_per_minute
  const laborPerMin = perHourToPerMinute(input.laborRatePerHour)
  const setupMinutes = new Decimal(input.setupMinutesPerScreen).times(screenCount)
  const setupTotalEgp = setupMinutes.times(input.crewSize).times(laborPerMin)

  // e. Printing = (G / pieces_per_hour) * 60
  const printMinutes = minutesToHours(g.div(input.piecesPerHour)).times(3600) // (G / pph) * 60
  const printLaborEgp = printMinutes.times(input.crewSize).times(laborPerMin)
  const machinePerMin = perHourToPerMinute(input.machineCostPerHour)
  const printMachineEgp = printMinutes.times(machinePerMin)

  // f. Finishing = finishing_minutes_per_piece * Q * labor_rate_per_minute
  const finishingMinutes = new Decimal(input.finishingMinutesPerPiece).times(q)
  const finishingEgp = finishingMinutes.times(laborPerMin)

  // g. Blanks: own -> WAC * G; customer -> 0 cost, check tolerance claim
  const blanksEgp =
    input.blanksSource === 'own' ? new Decimal(input.blankUnitCost).times(g) : new Decimal(0)
  const allowedCustomerSpoil = q
    .times(new Decimal(input.customerBlankTolerancePct).div(100))
    .ceil()
    .toNumber()
  const customerBlankClaimQty =
    input.blanksSource === 'customer' && spoiledQty > allowedCustomerSpoil
      ? spoiledQty - allowedCustomerSpoil
      : 0

  // h. Overhead & surcharges
  const totalLaborEgp = setupTotalEgp.plus(printLaborEgp).plus(finishingEgp)
  const overheadEgp =
    input.overheadMethod === 'pct_of_labor'
      ? totalLaborEgp.times(new Decimal(input.overheadRate).div(100))
      : q.times(input.overheadRate)

  const baseSubtotal = inkTotalEgp
    .plus(screensTotalEgp)
    .plus(setupTotalEgp)
    .plus(printLaborEgp)
    .plus(printMachineEgp)
    .plus(finishingEgp)
    .plus(blanksEgp)
    .plus(overheadEgp)

  const rushEgp = input.isRush
    ? baseSubtotal.times(new Decimal(input.rushSurchargePct).div(100))
    : new Decimal(0)
  const specialInkEgp = hasSpecialInk
    ? inkTotalEgp.times(new Decimal(input.specialInkSurchargePct).div(100))
    : new Decimal(0)

  const toLineInt = (d: Decimal) => {
    if (input.roundingPolicy === 'per_piece_first') {
      const perPiece = d.div(q).times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      return perPiece.times(q).toNumber()
    }
    return roundMoneyInt(d)
  }

  const detailedLines: SilkScreenCostLine[] = [
    {
      category: 'screens',
      description: 'تجهيز واسترجاع الشبلونات',
      isFixed: true,
      estimatedInt: toLineInt(screensTotalEgp),
      formulaExplanation: `جديد: ${newScreensCount} شبلونة (${input.amortizationMode}) + استرجاع ${screenCount} × ${input.reclaimCostPerScreen}`
    },
    {
      category: 'setup',
      description: 'تجهيز وضبط الماكينة (Setup)',
      isFixed: true,
      estimatedInt: toLineInt(setupTotalEgp),
      formulaExplanation: `${setupMinutes.toFixed(1)} دقيقة × ${input.crewSize} عمال × ${laborPerMin.toFixed(2)} ج.م/دقيقة`
    },
    {
      category: 'ink',
      description: 'الأحبار والإضافات',
      isFixed: false,
      estimatedInt: toLineInt(inkTotalEgp),
      formulaExplanation: `إجمالي ${totalInkGrams.toFixed(1)} جم (${grossQty} قطعة × مساحة وتغطية وكثافة + ${input.fixedInkPerScreenG} جم/لون)`
    },
    {
      category: 'printing_labor',
      description: 'عمالة السحب والطباعة',
      isFixed: false,
      estimatedInt: toLineInt(printLaborEgp),
      formulaExplanation: `${printMinutes.toFixed(1)} دقيقة (${grossQty} ÷ ${input.piecesPerHour}/س) × ${input.crewSize} عمال`
    },
    {
      category: 'machine',
      description: 'تشغيل الماكينة والمجفف/الفلاش',
      isFixed: false,
      estimatedInt: toLineInt(printMachineEgp),
      formulaExplanation: `${printMinutes.toFixed(1)} دقيقة × ${machinePerMin.toFixed(2)} ج.م/دقيقة`
    },
    {
      category: 'finishing',
      description: 'الفحص والتطبيق والتعبئة',
      isFixed: false,
      estimatedInt: toLineInt(finishingEgp),
      formulaExplanation: `${input.goodQty} قطعة × ${input.finishingMinutesPerPiece} دقيقة × ${laborPerMin.toFixed(2)} ج.م/دقيقة`
    },
    {
      category: 'blanks',
      description:
        input.blanksSource === 'own'
          ? 'خامات التيشيرتات (ملك المصنع)'
          : customerBlankClaimQty > 0
            ? `تيشيرتات عميل (أمانة - مطالبة هالك زائد ${customerBlankClaimQty} قطعة)`
            : 'تيشيرتات عميل (أمانة - كمية فقط)',
      isFixed: false,
      estimatedInt: toLineInt(blanksEgp),
      formulaExplanation:
        input.blanksSource === 'own'
          ? `${grossQty} قطعة (شامل الهالك) × ${input.blankUnitCost} ج.م`
          : `أمانة عميل بدون تكلفة (سماحية ${input.customerBlankTolerancePct}% = ${allowedCustomerSpoil} قطعة)`
    },
    {
      category: 'overhead',
      description: 'المصاريف غير المباشرة',
      isFixed: false,
      estimatedInt: toLineInt(overheadEgp),
      formulaExplanation:
        input.overheadMethod === 'pct_of_labor'
          ? `${input.overheadRate}% من إجمالي العمالة`
          : `${input.goodQty} قطعة × ${input.overheadRate} ج.م`
    }
  ]

  if (rushEgp.gt(0) || specialInkEgp.gt(0)) {
    detailedLines.push({
      category: 'surcharges',
      description: 'علاوات (استعجال / أحبار خاصة)',
      isFixed: false,
      estimatedInt: toLineInt(rushEgp.plus(specialInkEgp)),
      formulaExplanation: `استعجال ${input.isRush ? input.rushSurchargePct : 0}% + حبر خاص ${hasSpecialInk ? input.specialInkSurchargePct : 0}%`
    })
  }

  const fixedCostInt = detailedLines
    .filter((l) => l.isFixed)
    .reduce((acc, l) => acc + l.estimatedInt, 0)
  const variableCostInt = detailedLines
    .filter((l) => !l.isFixed)
    .reduce((acc, l) => acc + l.estimatedInt, 0)
  const estimatedCostInt = fixedCostInt + variableCostInt

  const costPerGoodPieceInt = new Decimal(estimatedCostInt)
    .div(q)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  const setupCostPerPieceInt = new Decimal(setupTotalEgp)
    .times(MONEY_SCALE)
    .div(q)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()

  const sellingPriceInt = roundMoneyInt(new Decimal(input.sellingPricePerPiece).times(q))
  const { profitInt, profitMarginPctInt } = computeProfitAndMargin(
    sellingPriceInt,
    estimatedCostInt
  )
  const profitability = computeProfitabilityMetrics({
    qty: input.goodQty,
    estimatedCostInt,
    sellingPriceInt,
    profitInt,
    profitMarginPctInt,
    lowMarginThresholdPct: 20
  })

  // Break-even pieces = fixedCost / (sellingPricePerPiece - variableCostPerPiece)
  const varPerGoodPiece = new Decimal(variableCostInt).div(MONEY_SCALE).div(q)
  const contribution = new Decimal(input.sellingPricePerPiece).minus(varPerGoodPiece)
  const breakEvenPiecesAtPrice = contribution.gt(0)
    ? new Decimal(fixedCostInt).div(MONEY_SCALE).div(contribution).ceil().toNumber()
    : null

  return {
    goodQty: input.goodQty,
    grossQty,
    spoiledQty,
    fixedCostInt,
    variableCostInt,
    estimatedCostInt,
    costPerGoodPieceInt,
    setupCostPerPieceInt,
    customerBlankClaimQty,
    breakEvenPiecesAtPrice,
    sellingPriceInt,
    profitInt,
    profitMarginPctInt,
    profitability,
    lines: detailedLines.map(({ category, description, estimatedInt }) => ({
      category,
      description,
      estimatedInt
    })),
    detailedLines
  }
}

export function calculateSilkScreenCost(input: SilkScreenEngineInput): SilkScreenEngineOutput {
  const base = calculateSingleSilkScreenJob(input)
  const bps = Array.from(new Set(input.breakpoints.filter((b) => b > 0))).sort((a, b) => a - b)

  const costCurve: SilkScreenCostCurvePoint[] = bps.map((bp) => {
    const pt = calculateSingleSilkScreenJob({ ...input, goodQty: bp })
    return {
      qty: bp,
      grossQty: pt.grossQty,
      totalCostInt: pt.estimatedCostInt,
      costPerGoodPieceInt: pt.costPerGoodPieceInt,
      fixedPerPieceInt: new Decimal(pt.fixedCostInt)
        .div(bp)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber(),
      variablePerPieceInt: new Decimal(pt.variableCostInt)
        .div(bp)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    }
  })

  return {
    ...base,
    costCurve
  }
}

export class SilkScreenEngineStrategy
  implements CostingStrategy<SilkScreenEngineInput, SilkScreenEngineOutput>
{
  readonly department = 'silk_screen' as const

  calculate(input: SilkScreenEngineInput): SilkScreenEngineOutput {
    return calculateSilkScreenCost(input)
  }
}

function requireSetting(sqlite: Database.Database, key: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  if (!row || row.value.trim() === '') {
    throw new Error(`الإعداد المطلوب (${key}) غير موجود في إعدادات النظام`)
  }
  return row.value
}

export interface SilkCalculatorLookupRequest {
  goodQty: number
  fabricType: string
  pressType: 'manual_carousel' | 'automatic'
  blanksSource: SilkBlanksSource
  blankItemId?: number | null
  isRush: boolean
  defectRatePctOverride?: number | null
  inkPricePerKgOverride?: number | null
  piecesPerHourOverride?: number | null
  sellingPricePerPiece: number
  colors: Array<{
    name: string
    isUnderbase: boolean
    inkTypeId?: number | null
    recipeId?: number | null
    areaCm2: number
    coveragePct: number
    meshCount: number
    screenMode: SilkScreenMode
    screenId?: number | null
  }>
}

/**
 * سعر كيلو الحبر من كتالوج الخامات الموحّد (شاشة الخامات والأسعار).
 * الكتالوج هو المرجع لسعر الحبر، ومحرك السلك سكرين بيقرأ منه بدل رقم ثابت في الكود.
 */
function catalogInkPricePerKg(sqlite: Database.Database, inkTypeId: number): number | null {
  const row = sqlite
    .prepare(
      `SELECT cm.unit_price_int AS priceInt
       FROM cost_material_links l
       JOIN cost_materials cm ON cm.id = l.material_id
       WHERE l.source_table = 'silk_ink_types' AND l.source_id = ? AND cm.is_active = 1`
    )
    .get(inkTypeId) as { priceInt: number } | undefined
  return row ? new Decimal(row.priceInt).div(MONEY_SCALE).toNumber() : null
}

export function buildSilkScreenEngineInputFromDb(
  sqlite: Database.Database,
  req: SilkCalculatorLookupRequest
): SilkScreenEngineInput {
  if (!req.goodQty || req.goodQty <= 0) {
    throw new Error('يجب إدخال كمية مطلوبة أكبر من صفر')
  }
  if (req.colors.length === 0) {
    throw new Error('يجب إضافة لون واحد على الأقل')
  }

  const defectRatePct =
    req.defectRatePctOverride ?? Number(requireSetting(sqlite, 'silk_defect_rate_pct'))
  const inkLossPct = Number(requireSetting(sqlite, 'silk_ink_loss_pct'))
  const fixedInkPerScreenG = Number(requireSetting(sqlite, 'silk_fixed_ink_per_screen_g'))
  const reclaimCostPerScreen = Number(requireSetting(sqlite, 'silk_reclaim_cost_per_screen_egp'))
  const finishingMinutesPerPiece = Number(
    requireSetting(sqlite, 'silk_finishing_minutes_per_piece')
  )
  const rushSurchargePct = Number(requireSetting(sqlite, 'silk_rush_surcharge_pct'))
  const specialInkSurchargePct = Number(requireSetting(sqlite, 'silk_special_ink_surcharge_pct'))
  const customerBlankTolerancePct = Number(
    requireSetting(sqlite, 'silk_customer_blank_tolerance_pct')
  )
  const breakpoints = requireSetting(sqlite, 'silk_cost_curve_breakpoints')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
  const amortizationMode = requireSetting(
    sqlite,
    'silk_screen_amortization_mode'
  ) as SilkAmortizationMode
  const plannedReuses = Number(requireSetting(sqlite, 'silk_screen_planned_reuses'))
  const roundingPolicy = requireSetting(sqlite, 'silk_rounding_policy') as SilkRoundingPolicy
  const catalogLaborInt = catalogKindPriceInt(sqlite, 'silk_screen', 'labor')
  const laborRatePerHour =
    catalogLaborInt !== null && catalogLaborInt > 0
      ? new Decimal(catalogLaborInt).div(MONEY_SCALE).toNumber()
      : Number(requireSetting(sqlite, 'silk_labor_rate_per_hour_egp'))

  const overheadMethodRaw =
    (
      sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'overhead_method'`).get() as
        | { value: string }
        | undefined
    )?.value ?? 'per_piece'
  const overheadMethod: SilkOverheadMethod =
    overheadMethodRaw === 'pct_of_labor' ? 'pct_of_labor' : 'per_piece'
  const overheadRateFromSetting = Number(
    (
      sqlite
        .prepare(
          `SELECT value FROM app_settings WHERE key = ?`
        )
        .get(overheadMethod === 'pct_of_labor' ? 'overhead_pct_of_labor' : 'overhead_per_piece_egp') as
        | { value: string }
        | undefined
    )?.value ?? '1.5'
  )
  const catalogOverheadInt =
    overheadMethod === 'per_piece' ? catalogKindPriceInt(sqlite, 'silk_screen', 'overhead') : null
  const overheadRate =
    catalogOverheadInt !== null && catalogOverheadInt > 0
      ? new Decimal(catalogOverheadInt).div(MONEY_SCALE).toNumber()
      : overheadRateFromSetting

  const colorCount = req.colors.length
  const pressRow = sqlite
    .prepare(
      `SELECT id, pieces_per_hour AS piecesPerHour, setup_minutes_per_screen AS setupMinutes,
              machine_cost_per_hour_int AS machineCostInt, crew_size AS crewSize
       FROM silk_press_rates
       WHERE press_type = ?
       ORDER BY ABS(color_count - ?) ASC
       LIMIT 1`
    )
    .get(req.pressType, colorCount) as
    | {
        id: number
        piecesPerHour: number
        setupMinutes: number
        machineCostInt: number
        crewSize: number
      }
    | undefined
  if (!pressRow) {
    throw new Error('لم يتم العثور على معدل إنتاج للماكينة المحددة')
  }

  let blankUnitCost = 0
  if (req.blanksSource === 'own' && req.blankItemId) {
    const item = sqlite
      .prepare(
        `SELECT COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'items' AND l.source_id = items.id AND l.component = '' AND cm.is_active = 1), avg_cost_int) AS avgCostInt
         FROM items WHERE id = ?`
      )
      .get(req.blankItemId) as { avgCostInt: number } | undefined
    if (item) blankUnitCost = new Decimal(item.avgCostInt).div(MONEY_SCALE).toNumber()
  }

  const colors: SilkColorEngineInput[] = req.colors.map((c) => {
    let inkPricePerKg = req.inkPricePerKgOverride ?? 0
    let additivePct = 0
    let isSpecialInk = false
    let lookupInkId = c.inkTypeId ?? 1

    if (c.recipeId) {
      const recipeComponents = sqlite
        .prepare(
          `SELECT r.ink_type_id AS inkTypeId, r.ratio_pct_x100 AS ratioX100,
                  t.fallback_price_per_kg_int AS fallbackInt, i.avg_cost_int AS itemCostInt,
                  t.additive_pct_x100 AS addX100, t.is_special_ink AS isSpecial
           FROM silk_color_recipe_items r
           JOIN silk_ink_types t ON t.id = r.ink_type_id
           LEFT JOIN items i ON i.id = t.item_id
           WHERE r.recipe_id = ?`
        )
        .all(c.recipeId) as Array<{
        inkTypeId: number
        ratioX100: number
        fallbackInt: number
        itemCostInt: number | null
        addX100: number
        isSpecial: number
      }>
      if (recipeComponents.length === 0) {
        throw new Error(`الوصفة المختارة للون (${c.name}) لا تحتوي على مكونات`)
      }
      lookupInkId = recipeComponents[0]!.inkTypeId
      let weightedCost = new Decimal(0)
      let weightedAdd = new Decimal(0)
      for (const comp of recipeComponents) {
        const compPrice = new Decimal(
          comp.itemCostInt && comp.itemCostInt > 0 ? comp.itemCostInt : comp.fallbackInt
        ).div(MONEY_SCALE)
        const ratio = new Decimal(comp.ratioX100).div(10000)
        weightedCost = weightedCost.plus(compPrice.times(ratio))
        weightedAdd = weightedAdd.plus(new Decimal(comp.addX100).div(100).times(ratio))
        if (comp.isSpecial) isSpecialInk = true
      }
      if (!req.inkPricePerKgOverride) inkPricePerKg = weightedCost.toNumber()
      additivePct = weightedAdd.toNumber()
    } else if (c.inkTypeId) {
      const ink = sqlite
        .prepare(
          `SELECT t.fallback_price_per_kg_int AS fallbackInt, i.avg_cost_int AS itemCostInt,
                  t.additive_pct_x100 AS addX100, t.is_special_ink AS isSpecial
           FROM silk_ink_types t
           LEFT JOIN items i ON i.id = t.item_id
           WHERE t.id = ?`
        )
        .get(c.inkTypeId) as
        | {
            fallbackInt: number
            itemCostInt: number | null
            addX100: number
            isSpecial: number
          }
        | undefined
      if (!ink) throw new Error(`نوع الحبر غير موجود للون (${c.name})`)
      if (!req.inkPricePerKgOverride) {
        const catalogPrice = catalogInkPricePerKg(sqlite, c.inkTypeId)
        const priceInt = ink.itemCostInt && ink.itemCostInt > 0 ? ink.itemCostInt : ink.fallbackInt
        inkPricePerKg =
          catalogPrice !== null
            ? catalogPrice
            : new Decimal(priceInt).div(MONEY_SCALE).toNumber()
      }
      additivePct = ink.addX100 / 100
      isSpecialInk = Boolean(ink.isSpecial)
    }

    const depRow = sqlite
      .prepare(
        `SELECT grams_per_cm2_x10000 AS gX10000
         FROM silk_ink_deposits
         WHERE ink_type_id = ?
         ORDER BY (CASE WHEN fabric_type = ? THEN 0 ELSE 1 END), ABS(mesh_count - ?) ASC
         LIMIT 1`
      )
      .get(lookupInkId, req.fabricType, c.meshCount) as { gX10000: number } | undefined
    if (!depRow) {
      throw new Error(`لا توجد معايرة ترسيب مسجلة للحبر (${c.name})`)
    }

    let screenPrepCost = 150
    if (c.screenMode === 'reuse') {
      screenPrepCost = 0
    } else if (c.screenId) {
      const scr = sqlite
        .prepare(
          `SELECT frame_cost_int AS frameInt, mesh_cost_int AS meshInt,
                  emulsion_cost_int AS emulInt, film_cost_int AS filmInt,
                  chemical_cost_int AS chemInt, max_uses AS maxUses
           FROM silk_screens WHERE id = ?`
        )
        .get(c.screenId) as
        | {
            frameInt: number
            meshInt: number
            emulInt: number
            filmInt: number
            chemInt: number
            maxUses: number
          }
        | undefined
      if (scr) {
        const priceOf = (component: string, fallbackInt: number) =>
          catalogLinkedPriceInt(sqlite, 'silk_screens', c.screenId as number, component) ?? fallbackInt
        const frameInt = priceOf('frame', scr.frameInt)
        const framePerJob = scr.maxUses > 0 ? frameInt / scr.maxUses : frameInt
        screenPrepCost = new Decimal(
          framePerJob +
            priceOf('mesh', scr.meshInt) +
            priceOf('emulsion', scr.emulInt) +
            priceOf('film', scr.filmInt) +
            priceOf('chemical', scr.chemInt)
        )
          .div(MONEY_SCALE)
          .toNumber()
      }
    }

    return {
      name: c.name,
      isUnderbase: c.isUnderbase,
      areaCm2: c.areaCm2,
      coveragePct: c.coveragePct,
      depositGramsPerCm2: depRow.gX10000 / 10000,
      inkPricePerKg,
      additivePct,
      isSpecialInk,
      meshCount: c.meshCount,
      screenMode: c.screenMode,
      screenPrepCost
    }
  })

  return {
    goodQty: req.goodQty,
    defectRatePct,
    inkLossPct,
    fixedInkPerScreenG,
    reclaimCostPerScreen,
    setupMinutesPerScreen: pressRow.setupMinutes,
    piecesPerHour: req.piecesPerHourOverride ?? pressRow.piecesPerHour,
    machineCostPerHour: new Decimal(
      catalogLinkedPriceInt(sqlite, 'silk_press_rates', pressRow.id) ?? pressRow.machineCostInt
    )
      .div(MONEY_SCALE)
      .toNumber(),
    crewSize: pressRow.crewSize,
    laborRatePerHour,
    finishingMinutesPerPiece,
    blanksSource: req.blanksSource,
    blankUnitCost,
    customerBlankTolerancePct,
    overheadMethod,
    overheadRate,
    isRush: req.isRush,
    rushSurchargePct,
    specialInkSurchargePct,
    amortizationMode,
    plannedReuses,
    roundingPolicy,
    sellingPricePerPiece: req.sellingPricePerPiece,
    breakpoints,
    colors
  }
}

export function deriveRecipeCostPerKgInt(sqlite: Database.Database, recipeId: number): number {
  const comps = sqlite
    .prepare(
      `SELECT r.ratio_pct_x100 AS ratioX100, t.fallback_price_per_kg_int AS fallbackInt, i.avg_cost_int AS itemCostInt
       FROM silk_color_recipe_items r
       JOIN silk_ink_types t ON t.id = r.ink_type_id
       LEFT JOIN items i ON i.id = t.item_id
       WHERE r.recipe_id = ?`
    )
    .all(recipeId) as Array<{
    ratioX100: number
    fallbackInt: number
    itemCostInt: number | null
  }>
  let total = new Decimal(0)
  for (const c of comps) {
    const priceInt = c.itemCostInt && c.itemCostInt > 0 ? c.itemCostInt : c.fallbackInt
    total = total.plus(new Decimal(priceInt).times(c.ratioX100).div(10000))
  }
  return toMoneyInt(total.div(MONEY_SCALE))
}
