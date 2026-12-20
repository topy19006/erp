import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE } from '@shared/money'
import { catalogKindPriceInt } from '@main/db/costCatalogMigration'
import { m2ToCm2, minutesToHours, perHourToPerMinute, secondsToMinutes } from '@shared/units'
import {
  computeProfitAndMargin,
  computeProfitabilityMetrics,
  type CostingResult,
  type CostingStrategy
} from '@main/modules/production/core'
import {
  listDtfConsumables,
  listDtfConsumptionRates,
  listDtfPressProfiles,
  listDtfPrinters
} from './master'
import { packDtfGangSheet, type DtfNestDesignInput, type DtfNestingResult } from './nesting'

export type DtfQualityMode = 'draft' | 'normal' | 'high'

/** أسماء أوضاع الجودة بالعربي — بتُستخدم في الرسائل والشاشات بدل الكود الإنجليزي. */
export const DTF_QUALITY_LABELS: Record<DtfQualityMode, string> = {
  draft: 'سريع',
  normal: 'عادي',
  high: 'عالي'
}
export type DtfBlanksSource = 'own' | 'customer'

export interface DtfEngineInput {
  designs: DtfNestDesignInput[]
  rollWidthCm: number
  sideMarginCm: number
  topBottomMarginCm: number
  gapCm: number
  maxSheetLengthM: number
  qualityMode: DtfQualityMode
  whiteCoveragePct: number
  whiteInkEnabled: boolean
  filmPricePerM: number
  cmykPricePerMl: number
  whitePricePerMl: number
  powderPricePerG: number
  cmykMlPerM2: number
  whiteMlPerM2: number
  powderGPerM2: number
  inkLossPct: number
  powderLossPct: number
  powderBasis: 'printed_area' | 'film_area'
  speedM2Hr: number
  printerCostPerHour: number
  wasteInkMlPerJob: number
  ovenCostPerHour: number
  defectRatePct: number
  handlingMinPerSheet: number
  handlingMinPerPiece: number
  laborRatePerHour: number
  includePressing: boolean
  pressSecondsPerPiece: number
  pressCostPerHour: number
  blanksSource: DtfBlanksSource
  blankUnitCost: number
  customerBlankTolerancePct: number
  overheadMethod: 'per_piece' | 'pct_of_labor'
  overheadRate: number
  isRush: boolean
  rushSurchargePct: number
  isSpecialFilm: boolean
  specialFilmSurchargePct: number
  roundingPolicy: 'job_total_first' | 'per_unit_first'
  sellingPriceTotal: number
  breakpointsM: number[]
}

export interface DtfCostLine {
  category: string
  description: string
  isFixed: boolean
  estimatedInt: number
  formulaExplanation: string
}

export interface DtfCostCurvePoint {
  meters: number
  totalCostInt: number
  costPerMeterInt: number
}

export interface DtfEngineOutput extends CostingResult {
  nesting: DtfNestingResult
  totalTransfers: number
  netFilmLengthM: number
  grossFilmLengthM: number
  printedAreaM2: number
  costPerMeterInt: number
  costPerTransferInt: number
  costPerPressedPieceInt: number | null
  costPerCm2Int: number
  fixedCostInt: number
  variableCostInt: number
  customerBlankClaimQty: number
  efficiencyWhatIfAt85PctTransferInt: number
  orderAllocations: Array<{ orderRef: string; shareFraction: number; allocatedCostInt: number }>
  detailedLines: DtfCostLine[]
  costCurve: DtfCostCurvePoint[]
}

function roundMoneyInt(d: Decimal): number {
  return d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
}

function validateDtfInput(input: DtfEngineInput): void {
  if (input.designs.length === 0) throw new Error('يجب إضافة تصميم واحد على الأقل')
  if (input.speedM2Hr <= 0) throw new Error('سرعة الطابعة (م²/ساعة) يجب أن تكون أكبر من صفر')
  if (input.defectRatePct < 0 || input.defectRatePct >= 100) {
    throw new Error('نسبة العيوب يجب أن تكون بين 0 وأقل من 100%')
  }
  if (input.laborRatePerHour < 0 || input.filmPricePerM < 0) {
    throw new Error('الأسعار ومعدلات الأجور لا يمكن أن تكون سالبة')
  }
}

export function calculateDtfCost(input: DtfEngineInput): DtfEngineOutput {
  validateDtfInput(input)

  const nesting = packDtfGangSheet({
    designs: input.designs,
    rollWidthCm: input.rollWidthCm,
    sideMarginCm: input.sideMarginCm,
    topBottomMarginCm: input.topBottomMarginCm,
    gapCm: input.gapCm,
    maxSheetLengthM: input.maxSheetLengthM
  })

  const totalTransfers = input.designs.reduce((acc, d) => acc + d.qty, 0)
  const netFilmLengthM = nesting.totalFilmLengthM
  const defectFrac = new Decimal(input.defectRatePct).div(100)
  const grossFactor = new Decimal(1).div(new Decimal(1).minus(defectFrac))

  // e. Gross film length = net / (1 - defect_rate)
  const grossFilmLengthMDec = new Decimal(netFilmLengthM).times(grossFactor)
  const grossFilmLengthM = grossFilmLengthMDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()

  // a. Film cost = gross film length (m) * film price/m
  const filmCostEgp = grossFilmLengthMDec.times(input.filmPricePerM)

  // b. Printed area A_p (m2) scaled by grossFactor for reprints
  const netPrintedAreaM2 = new Decimal(nesting.totalPrintedDesignAreaM2)
  const grossPrintedAreaM2 = netPrintedAreaM2.times(grossFactor)
  const inkLossFactor = new Decimal(1).plus(new Decimal(input.inkLossPct).div(100))

  const cmykMl = grossPrintedAreaM2.times(input.cmykMlPerM2).times(inkLossFactor)
  const whiteCov = input.whiteInkEnabled ? new Decimal(input.whiteCoveragePct).div(100) : new Decimal(0)
  const whiteMl = grossPrintedAreaM2.times(whiteCov).times(input.whiteMlPerM2).times(inkLossFactor)
  const inkCostEgp = cmykMl
    .times(input.cmykPricePerMl)
    .plus(whiteMl.times(input.whitePricePerMl))

  // c. Powder g
  const grossFilmAreaM2 = new Decimal(nesting.totalFilmAreaUsedM2).times(grossFactor)
  const powderBasisM2 =
    input.powderBasis === 'film_area' ? grossFilmAreaM2 : grossPrintedAreaM2
  const powderLossFactor = new Decimal(1).plus(new Decimal(input.powderLossPct).div(100))
  const powderG = powderBasisM2.times(input.powderGPerM2).times(powderLossFactor)
  const powderCostEgp = powderG.times(input.powderPricePerG)

  // d. Printer cost = printMinutes * printerCostPerMin + wasteInkMlPerJob * whitePricePerMl
  const printMinutes = minutesToHours(grossFilmAreaM2.div(input.speedM2Hr)).times(3600)
  const printerFixedWasteEgp = input.whiteInkEnabled
    ? new Decimal(input.wasteInkMlPerJob).times(input.whitePricePerMl)
    : new Decimal(0)
  const printerVarEgp = printMinutes.times(perHourToPerMinute(input.printerCostPerHour))
  const printerTotalEgp = printerVarEgp.plus(printerFixedWasteEgp)

  // f. Curing & Labor
  const curingCostEgp = printMinutes.times(perHourToPerMinute(input.ovenCostPerHour))
  const laborPerMin = perHourToPerMinute(input.laborRatePerHour)
  const sheetHandlingMin = new Decimal(nesting.sheets.length).times(input.handlingMinPerSheet)
  const pieceHandlingMin = new Decimal(totalTransfers).times(input.handlingMinPerPiece)
  const baseLaborEgp = sheetHandlingMin.plus(pieceHandlingMin).times(laborPerMin)

  // g. Optional pressing service
  let pressCostEgp = new Decimal(0)
  let blanksCostEgp = new Decimal(0)
  let customerBlankClaimQty = 0
  let pressLaborEgp = new Decimal(0)
  if (input.includePressing) {
    const grossGarments = new Decimal(totalTransfers).times(grossFactor).ceil().toNumber()
    const spoiledGarments = grossGarments - totalTransfers
    const pressMinutes = secondsToMinutes(new Decimal(grossGarments).times(input.pressSecondsPerPiece))
    pressCostEgp = pressMinutes.times(perHourToPerMinute(input.pressCostPerHour))
    pressLaborEgp = pressMinutes.times(laborPerMin)

    if (input.blanksSource === 'own') {
      blanksCostEgp = new Decimal(grossGarments).times(input.blankUnitCost)
    } else {
      const allowedSpoil = new Decimal(totalTransfers)
        .times(new Decimal(input.customerBlankTolerancePct).div(100))
        .ceil()
        .toNumber()
      if (spoiledGarments > allowedSpoil) {
        customerBlankClaimQty = spoiledGarments - allowedSpoil
      }
    }
  }

  // h. Overhead & surcharges
  const totalLaborEgp = baseLaborEgp.plus(pressLaborEgp)
  const overheadEgp =
    input.overheadMethod === 'pct_of_labor'
      ? totalLaborEgp.times(new Decimal(input.overheadRate).div(100))
      : new Decimal(totalTransfers).times(input.overheadRate)

  const baseSubtotal = filmCostEgp
    .plus(inkCostEgp)
    .plus(powderCostEgp)
    .plus(printerTotalEgp)
    .plus(curingCostEgp)
    .plus(totalLaborEgp)
    .plus(pressCostEgp)
    .plus(blanksCostEgp)
    .plus(overheadEgp)

  const rushEgp = input.isRush
    ? baseSubtotal.times(new Decimal(input.rushSurchargePct).div(100))
    : new Decimal(0)
  const specialFilmEgp = input.isSpecialFilm
    ? filmCostEgp.times(new Decimal(input.specialFilmSurchargePct).div(100))
    : new Decimal(0)

  const toLineInt = (d: Decimal) => {
    if (input.roundingPolicy === 'per_unit_first') {
      const perUnit = d
        .div(totalTransfers)
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      return perUnit.times(totalTransfers).toNumber()
    }
    return roundMoneyInt(d)
  }

  const detailedLines: DtfCostLine[] = [
    {
      category: 'film',
      description: 'فيلم DTF (الطول الفعلي شامل الهوامش والعيوب)',
      isFixed: false,
      estimatedInt: toLineInt(filmCostEgp),
      formulaExplanation: `${grossFilmLengthM.toFixed(3)} م × ${input.filmPricePerM} ج.م/م (صافي ${netFilmLengthM.toFixed(3)} م ÷ ${(1 - input.defectRatePct / 100).toFixed(2)})`
    },
    {
      category: 'ink',
      description: 'أحبار CMYK والأبيض',
      isFixed: false,
      estimatedInt: toLineInt(inkCostEgp),
      formulaExplanation: `CMYK ${cmykMl.toFixed(1)} مل + أبيض ${whiteMl.toFixed(1)} مل (مساحة مطبوعة ${grossPrintedAreaM2.toFixed(3)} م²)`
    },
    {
      category: 'powder',
      description: 'بودرة البوليمر الحراري',
      isFixed: false,
      estimatedInt: toLineInt(powderCostEgp),
      formulaExplanation: `${powderG.toFixed(1)} جم × ${input.powderPricePerG} ج.م/جم (${input.powderBasis})`
    },
    {
      category: 'printer',
      description: 'تشغيل الطابعة والهيد وتنظيف الحبر الأبيض',
      isFixed: true,
      estimatedInt: toLineInt(printerTotalEgp),
      formulaExplanation: `${printMinutes.toFixed(1)} دقيقة طباعة (${DTF_QUALITY_LABELS[input.qualityMode]}) + ${input.wasteInkMlPerJob} مل تنظيف ثابت`
    },
    {
      category: 'curing_labor',
      description: 'فرن التجفيف والمناولة والقص',
      isFixed: true,
      estimatedInt: toLineInt(curingCostEgp.plus(sheetHandlingMin.times(laborPerMin))),
      formulaExplanation: `تجفيف ${printMinutes.toFixed(1)} دقيقة + مناولة شيت ${sheetHandlingMin.toFixed(1)} دقيقة`
    },
    {
      category: 'piece_labor',
      description: 'عمالة تقطيع وتعبئة القطع',
      isFixed: false,
      estimatedInt: toLineInt(pieceHandlingMin.times(laborPerMin)),
      formulaExplanation: `${totalTransfers} قطعة × ${input.handlingMinPerPiece} دقيقة × ${laborPerMin.toFixed(2)} ج.م/د`
    }
  ]

  if (input.includePressing) {
    detailedLines.push({
      category: 'pressing',
      description:
        input.blanksSource === 'own'
          ? 'الكبس الحراري + تيشيرتات المصنع'
          : customerBlankClaimQty > 0
            ? `الكبس الحراري (أمانة عميل - مطالبة هالك ${customerBlankClaimQty})`
            : 'الكبس الحراري (أمانة عميل بدون تكلفة خامة)',
      isFixed: false,
      estimatedInt: toLineInt(pressCostEgp.plus(pressLaborEgp).plus(blanksCostEgp)),
      formulaExplanation: `${totalTransfers} قطعة × ${input.pressSecondsPerPiece} ثانية + خامات (${input.blanksSource})`
    })
  }

  detailedLines.push({
    category: 'overhead',
    description: 'المصاريف غير المباشرة',
    isFixed: false,
    estimatedInt: toLineInt(overheadEgp),
    formulaExplanation:
      input.overheadMethod === 'pct_of_labor'
        ? `${input.overheadRate}% من إجمالي العمالة`
        : `${totalTransfers} قطعة × ${input.overheadRate} ج.م`
  })

  if (rushEgp.gt(0) || specialFilmEgp.gt(0)) {
    detailedLines.push({
      category: 'surcharges',
      description: 'علاوات (استعجال / فيلم خاص)',
      isFixed: false,
      estimatedInt: toLineInt(rushEgp.plus(specialFilmEgp)),
      formulaExplanation: `استعجال ${input.isRush ? input.rushSurchargePct : 0}% + فيلم خاص ${input.isSpecialFilm ? input.specialFilmSurchargePct : 0}%`
    })
  }

  const fixedCostInt = detailedLines
    .filter((l) => l.isFixed)
    .reduce((acc, l) => acc + l.estimatedInt, 0)
  const variableCostInt = detailedLines
    .filter((l) => !l.isFixed)
    .reduce((acc, l) => acc + l.estimatedInt, 0)
  const estimatedCostInt = fixedCostInt + variableCostInt

  const costPerMeterInt =
    grossFilmLengthM > 0
      ? new Decimal(estimatedCostInt)
          .div(grossFilmLengthM)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      : 0
  const costPerTransferInt = new Decimal(estimatedCostInt)
    .div(totalTransfers)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  const costPerPressedPieceInt = input.includePressing ? costPerTransferInt : null
  const totalCm2 = m2ToCm2(netPrintedAreaM2)
  const costPerCm2Int = totalCm2.gt(0)
    ? new Decimal(estimatedCostInt).div(totalCm2).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
    : 0

  // Efficiency what-if at 85% packing efficiency
  const filmAt85M = nesting.overallEfficiencyPct > 0
    ? new Decimal(grossFilmLengthM).times(nesting.overallEfficiencyPct).div(85)
    : grossFilmLengthMDec
  const filmSavedEgp = grossFilmLengthMDec.minus(filmAt85M).times(input.filmPricePerM)
  const costAt85Int = Math.max(0, estimatedCostInt - roundMoneyInt(filmSavedEgp))
  const efficiencyWhatIfAt85PctTransferInt = new Decimal(costAt85Int)
    .div(totalTransfers)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()

  // Multi-order cost allocation (sum of allocated == estimatedCostInt)
  const orderAllocations: Array<{
    orderRef: string
    shareFraction: number
    allocatedCostInt: number
  }> = []
  let allocatedRunning = 0
  nesting.orderShares.forEach((sh, idx) => {
    const isLast = idx === nesting.orderShares.length - 1
    const alloc = isLast
      ? estimatedCostInt - allocatedRunning
      : new Decimal(estimatedCostInt)
          .times(sh.shareFraction)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
    allocatedRunning += alloc
    orderAllocations.push({
      orderRef: sh.orderRef,
      shareFraction: sh.shareFraction,
      allocatedCostInt: alloc
    })
  })

  // Cost curve at breakpoints (meters)
  const costCurve: DtfCostCurvePoint[] = input.breakpointsM
    .filter((m) => m > 0)
    .sort((a, b) => a - b)
    .map((m) => {
      const ratio = grossFilmLengthM > 0 ? m / grossFilmLengthM : 1
      const totalAtM = fixedCostInt + Math.round(variableCostInt * ratio)
      return {
        meters: m,
        totalCostInt: totalAtM,
        costPerMeterInt: Math.round(totalAtM / m)
      }
    })

  const sellingPriceInt = roundMoneyInt(new Decimal(input.sellingPriceTotal))
  const { profitInt, profitMarginPctInt } = computeProfitAndMargin(
    sellingPriceInt,
    estimatedCostInt
  )
  const profitability = computeProfitabilityMetrics({
    qty: totalTransfers,
    estimatedCostInt,
    sellingPriceInt,
    profitInt,
    profitMarginPctInt,
    lowMarginThresholdPct: 20
  })

  return {
    nesting,
    totalTransfers,
    netFilmLengthM,
    grossFilmLengthM,
    printedAreaM2: netPrintedAreaM2.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    costPerMeterInt,
    costPerTransferInt,
    costPerPressedPieceInt,
    costPerCm2Int,
    fixedCostInt,
    variableCostInt,
    estimatedCostInt,
    sellingPriceInt,
    profitInt,
    profitMarginPctInt,
    profitability,
    customerBlankClaimQty,
    efficiencyWhatIfAt85PctTransferInt,
    orderAllocations,
    lines: detailedLines.map(({ category, description, estimatedInt }) => ({
      category,
      description,
      estimatedInt
    })),
    detailedLines,
    costCurve
  }
}

export class DtfEngineStrategy implements CostingStrategy<DtfEngineInput, DtfEngineOutput> {
  readonly department = 'dtf' as const

  calculate(input: DtfEngineInput): DtfEngineOutput {
    return calculateDtfCost(input)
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

export interface DtfPreviewDbRequest {
  printerId?: number | null
  qualityMode: DtfQualityMode
  whiteCoveragePct?: number | null
  includePressing: boolean
  blanksSource: DtfBlanksSource
  blankItemId?: number | null
  isRush: boolean
  isSpecialFilm: boolean
  sellingPriceTotal: number
  designs: DtfNestDesignInput[]
}

export function buildDtfEngineInputFromDb(
  sqlite: Database.Database,
  req: DtfPreviewDbRequest
): DtfEngineInput {
  const printers = listDtfPrinters(sqlite)
  const printer = req.printerId
    ? printers.find((p) => p.id === req.printerId)
    : printers[0]
  if (!printer) throw new Error('لم يتم العثور على طابعة DTF مسجلة')

  const rates = listDtfConsumptionRates(sqlite)
  const rate = rates.find((r) => r.qualityMode === req.qualityMode)
  if (!rate) throw new Error(`معدلات الاستهلاك غير موجودة لجودة (${DTF_QUALITY_LABELS[req.qualityMode]})`)

  const consumables = listDtfConsumables(sqlite)
  const film = consumables.find((c) => c.kind === 'film')
  const powder = consumables.find((c) => c.kind === 'powder')
  const cmyk = consumables.find((c) => c.kind === 'cmyk_ink')
  const white = consumables.find((c) => c.kind === 'white_ink')
  if (!film || !powder || !cmyk || !white) {
    throw new Error('بيانات خامات DTF الأساسية غير مكتملة')
  }

  const pressProfiles = listDtfPressProfiles(sqlite)
  const press = pressProfiles[0]

  const sideMarginCm = Number(requireSetting(sqlite, 'dtf_side_margin_cm'))
  const topBottomMarginCm = Number(requireSetting(sqlite, 'dtf_top_bottom_margin_cm'))
  const gapCm = Number(requireSetting(sqlite, 'dtf_design_gap_cm'))
  const maxSheetLengthM = Number(requireSetting(sqlite, 'dtf_max_sheet_length_m'))
  const defectRatePct = Number(requireSetting(sqlite, 'dtf_defect_rate_pct'))
  const handlingMinPerSheet = Number(requireSetting(sqlite, 'dtf_handling_min_per_sheet'))
  const handlingMinPerPiece = Number(requireSetting(sqlite, 'dtf_handling_min_per_piece'))
  const catalogLaborInt = catalogKindPriceInt(sqlite, 'dtf', 'labor')
  const laborRatePerHour =
    catalogLaborInt !== null && catalogLaborInt > 0
      ? new Decimal(catalogLaborInt).div(MONEY_SCALE).toNumber()
      : Number(requireSetting(sqlite, 'dtf_labor_rate_per_hour_egp'))
  const rushSurchargePct = Number(requireSetting(sqlite, 'dtf_rush_surcharge_pct'))
  const specialFilmSurchargePct = Number(requireSetting(sqlite, 'dtf_special_film_surcharge_pct'))
  const customerBlankTolerancePct = Number(
    requireSetting(sqlite, 'dtf_customer_blank_tolerance_pct')
  )
  const breakpointsM = requireSetting(sqlite, 'dtf_cost_curve_breakpoints_m')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
  const powderBasis =
    requireSetting(sqlite, 'dtf_powder_basis') === 'film_area' ? 'film_area' : 'printed_area'
  const roundingPolicy =
    requireSetting(sqlite, 'dtf_rounding_policy') === 'per_unit_first'
      ? 'per_unit_first'
      : 'job_total_first'

  const overheadMethodRaw =
    (
      sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'overhead_method'`).get() as
        | { value: string }
        | undefined
    )?.value ?? 'per_piece'
  const overheadMethod = overheadMethodRaw === 'pct_of_labor' ? 'pct_of_labor' : 'per_piece'
  const overheadRate = Number(
    (
      sqlite
        .prepare(`SELECT value FROM app_settings WHERE key = ?`)
        .get(overheadMethod === 'pct_of_labor' ? 'overhead_pct_of_labor' : 'overhead_per_piece_egp') as
        | { value: string }
        | undefined
    )?.value ?? '1.5'
  )

  let blankUnitCost = 0
  if (req.blanksSource === 'own' && req.blankItemId) {
    const item = sqlite
      .prepare(`SELECT avg_cost_int AS avgCostInt FROM items WHERE id = ?`)
      .get(req.blankItemId) as { avgCostInt: number } | undefined
    if (item) blankUnitCost = new Decimal(item.avgCostInt).div(MONEY_SCALE).toNumber()
  }

  const speedM2Hr =
    req.qualityMode === 'draft'
      ? printer.speedDraftM2Hr
      : req.qualityMode === 'high'
        ? printer.speedHighM2Hr
        : printer.speedNormalM2Hr

  return {
    designs: req.designs,
    rollWidthCm: film.widthCm > 0 ? film.widthCm : printer.printableWidthCm,
    sideMarginCm,
    topBottomMarginCm,
    gapCm,
    maxSheetLengthM,
    qualityMode: req.qualityMode,
    whiteCoveragePct: req.whiteCoveragePct ?? rate.defaultWhiteCoveragePct,
    whiteInkEnabled: printer.whiteInkMode,
    filmPricePerM: new Decimal(film.effectiveUnitCostInt).div(MONEY_SCALE).toNumber(),
    cmykPricePerMl: new Decimal(cmyk.derivedPerMlOrGInt).div(MONEY_SCALE).toNumber(),
    whitePricePerMl: new Decimal(white.derivedPerMlOrGInt).div(MONEY_SCALE).toNumber(),
    powderPricePerG: new Decimal(powder.derivedPerMlOrGInt).div(MONEY_SCALE).toNumber(),
    cmykMlPerM2: rate.cmykMlPerM2,
    whiteMlPerM2: rate.whiteMlPerM2,
    powderGPerM2: rate.powderGPerM2,
    inkLossPct: rate.inkLossPct,
    powderLossPct: rate.powderLossPct,
    powderBasis,
    speedM2Hr,
    printerCostPerHour: new Decimal(printer.derivedCostPerHourInt).div(MONEY_SCALE).toNumber(),
    wasteInkMlPerJob: printer.wasteInkMlPerJob,
    ovenCostPerHour: press
      ? new Decimal(press.ovenCostPerHourInt).div(MONEY_SCALE).toNumber()
      : 35,
    defectRatePct,
    handlingMinPerSheet,
    handlingMinPerPiece,
    laborRatePerHour,
    includePressing: req.includePressing,
    pressSecondsPerPiece: press?.pressSeconds ?? 15,
    pressCostPerHour: press
      ? new Decimal(press.pressCostPerHourInt).div(MONEY_SCALE).toNumber()
      : 25,
    blanksSource: req.blanksSource,
    blankUnitCost,
    customerBlankTolerancePct,
    overheadMethod,
    overheadRate,
    isRush: req.isRush,
    rushSurchargePct,
    isSpecialFilm: req.isSpecialFilm,
    specialFilmSurchargePct,
    roundingPolicy,
    sellingPriceTotal: req.sellingPriceTotal,
    breakpointsM
  }
}
