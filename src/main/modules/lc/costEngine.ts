import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE } from '@shared/money'
import { catalogKindPriceInt } from '@main/db/costCatalogMigration'
import {
  minutesToHours,
  mmToMeters,
  perHourToPerMinute,
  secondsToMinutes
} from '@shared/units'
import {
  computeProfitAndMargin,
  computeProfitabilityMetrics,
  type CostingResult,
  type CostingStrategy
} from '@main/modules/production/core'
import {
  checkMaterialMachineCompatibility,
  listLcFinishingRates,
  listLcMachines,
  listLcMaterials,
  listLcProcessParams,
  listLcRemnants
} from './master'
import { computeRemnantCreditEgp, packLcMaterial, type LcNestDesignMm } from './nesting'

export type LcProcessType =
  | 'laser_cut'
  | 'laser_engrave'
  | 'laser_cut_engrave'
  | 'plotter_cut'
  | 'plotter_cut_weed_tape'
  | 'htv_press'

export type LcMaterialSource = 'own' | 'customer' | 'offcut'

export interface LcJobLineInput {
  lineName: string
  orderRef: string
  processType: LcProcessType
  machineType: 'co2_laser' | 'cutter_plotter'
  materialCategory: string
  materialFormat: 'sheet' | 'roll'
  materialSource: LcMaterialSource
  stockWidthMm: number
  stockLengthMm: number
  materialUnitCost: number // per sheet or per meter
  thicknessMm: number
  designs: Array<
    LcNestDesignMm & {
      cutLengthMm: number
      engraveAreaCm2: number
      pierceCount: number
    }
  >
  // Process parameters
  cutSpeedMmS: number
  engraveSpeedMmS: number
  lineIntervalMm: number
  passes: number
  kerfMm: number
  pierceTimeSec: number
  manualMinutesOverride?: number | null
  // Finishing & HTV
  finishingSteps: Array<{
    basis: 'per_piece' | 'per_m2'
    minutesPerUnit: number
    consumableCostPerUnit: number
  }>
  includeHtvPress: boolean
  pressSecondsPerPiece: number
  pressCostPerHour: number
  blanksSource: 'own' | 'customer'
  blankUnitCost: number
}

export interface LcEngineInput {
  lines: LcJobLineInput[]
  defectRatePct: number
  setupMinutes: number
  laborRatePerHour: number
  machineCostPerMin: number
  laserWearPerMin: number
  bladeWearPerMeter: number
  plotterTravelFactor: number
  remnantCreditPct: number
  minRemnantCm2: number
  overheadMethod: 'per_piece' | 'pct_of_labor'
  overheadRate: number
  isRush: boolean
  rushSurchargePct: number
  thickMaterialThresholdMm: number
  thickMaterialSurchargePct: number
  customerBlankTolerancePct: number
  roundingPolicy: 'job_total_first' | 'per_unit_first'
  sellingPriceTotal: number
  breakpointsQty: number[]
  compatibilityStatus: 'allowed' | 'allowed_with_warning' | 'forbidden'
  compatibilityNote: string
  managerOverrideReason?: string
}

export interface LcCostLine {
  category: string
  description: string
  isFixed: boolean
  estimatedInt: number
  formulaExplanation: string
}

export interface LcEngineOutput extends CostingResult {
  totalQty: number
  grossQty: number
  totalCutMeters: number
  totalEngraveCm2: number
  totalMachineMinutes: number
  timeSource: 'params' | 'manual_software'
  packingEfficiencyPct: number
  svgMarkup: string
  fixedCostInt: number
  variableCostInt: number
  costPerPieceInt: number
  costPerMeterCutInt: number
  costPerCm2EngravedInt: number
  costPerMachineHourInt: number
  customerBlankClaimQty: number
  remnantCreditInt: number
  compatibilityStatus: 'allowed' | 'allowed_with_warning' | 'forbidden'
  compatibilityNote: string
  orderAllocations: Array<{ orderRef: string; shareFraction: number; allocatedCostInt: number }>
  detailedLines: LcCostLine[]
  costCurve: Array<{ qty: number; totalCostInt: number; costPerPieceInt: number }>
}

function roundMoneyInt(d: Decimal): number {
  return d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
}

function validateLcInput(input: LcEngineInput): void {
  if (input.lines.length === 0) throw new Error('يجب إضافة بند واحد على الأقل')
  if (input.defectRatePct < 0 || input.defectRatePct >= 100) {
    throw new Error('نسبة العيوب يجب أن تكون بين 0 وأقل من 100%')
  }
  if (input.compatibilityStatus === 'forbidden' && !(input.managerOverrideReason ?? '').trim()) {
    throw new Error(
      `ممنوع تشغيل هذه الخامة على الماكينة المختارة: ${input.compatibilityNote || 'تعارض أمان'}`
    )
  }
  for (const ln of input.lines) {
    if (ln.designs.length === 0) throw new Error(`البند (${ln.lineName}) لا يحتوي على تصاميم`)
    if (ln.cutSpeedMmS <= 0 && !ln.manualMinutesOverride) {
      throw new Error(`سرعة القص يجب أن تكون أكبر من صفر للبند (${ln.lineName})`)
    }
  }
}

export function calculateLcCost(input: LcEngineInput): LcEngineOutput {
  validateLcInput(input)

  const defectFrac = new Decimal(input.defectRatePct).div(100)
  const grossFactor = new Decimal(1).div(new Decimal(1).minus(defectFrac))
  const laborPerMin = perHourToPerMinute(input.laborRatePerHour)

  let netQty = 0
  let grossQty = 0
  let totalCutMm = new Decimal(0)
  let totalEngraveCm2 = new Decimal(0)
  let totalMachineMin = new Decimal(0)
  let totalMaterialEgp = new Decimal(0)
  let totalRemnantCreditEgp = new Decimal(0)
  let totalConsumableWearEgp = new Decimal(0)
  let totalFinishingLaborEgp = new Decimal(0)
  let totalFinishingConsEgp = new Decimal(0)
  let totalHtvPressEgp = new Decimal(0)
  let totalBlanksEgp = new Decimal(0)
  let customerBlankClaimQty = 0
  let hasThickMaterial = false
  let timeSource: 'params' | 'manual_software' = 'params'

  const allDesignsForNest: LcNestDesignMm[] = []
  const firstLine = input.lines[0]!

  for (const ln of input.lines) {
    if (ln.thicknessMm >= input.thickMaterialThresholdMm) hasThickMaterial = true

    const lineNetQty = ln.designs.reduce((acc, d) => acc + d.qty, 0)
    const lineGrossQty = new Decimal(lineNetQty).times(grossFactor).ceil().toNumber()
    netQty += lineNetQty
    grossQty += lineGrossQty

    // Nesting per line (scaled to gross qty for defect allowance)
    const scaleRatio = lineNetQty > 0 ? lineGrossQty / lineNetQty : 1
    const scaledDesigns = ln.designs.map((d) => ({
      ...d,
      qty: Math.max(1, Math.ceil(d.qty * scaleRatio))
    }))
    allDesignsForNest.push(...scaledDesigns)

    const nest = packLcMaterial({
      designs: scaledDesigns,
      formatType: ln.materialFormat,
      stockWidthMm: ln.stockWidthMm,
      stockLengthMm: ln.stockLengthMm,
      kerfMm: ln.kerfMm,
      marginMm: 5,
      minRemnantCm2: input.minRemnantCm2
    })

    // a. Material cost
    if (ln.materialSource === 'own') {
      if (ln.materialFormat === 'sheet') {
        const grossCost = new Decimal(nest.sheetsCount).times(ln.materialUnitCost)
        const sheetAreaM2 = new Decimal(ln.stockWidthMm)
          .div(1000)
          .times(new Decimal(ln.stockLengthMm).div(1000))
          .toNumber()
        const credit = computeRemnantCreditEgp(
          nest.usableRemnants,
          sheetAreaM2,
          ln.materialUnitCost,
          input.remnantCreditPct
        )
        totalRemnantCreditEgp = totalRemnantCreditEgp.plus(credit)
        totalMaterialEgp = totalMaterialEgp.plus(Decimal.max(0, grossCost.minus(credit)))
      } else {
        totalMaterialEgp = totalMaterialEgp.plus(
          new Decimal(nest.rollLengthUsedM).times(ln.materialUnitCost)
        )
      }
    } else if (ln.materialSource === 'offcut') {
      const sheetAreaM2 = new Decimal(ln.stockWidthMm)
        .div(1000)
        .times(new Decimal(ln.stockLengthMm).div(1000))
      const offcutVal = sheetAreaM2.gt(0)
        ? new Decimal(nest.designAreaM2)
            .div(sheetAreaM2)
            .times(ln.materialUnitCost)
            .times(input.remnantCreditPct / 100)
        : new Decimal(0)
      totalMaterialEgp = totalMaterialEgp.plus(offcutVal)
    }

    // b. Machine time & cut/engrave quantities
    let lineCutMm = new Decimal(0)
    let lineEngCm2 = new Decimal(0)
    let linePierces = 0
    for (const d of scaledDesigns) {
      lineCutMm = lineCutMm.plus(new Decimal(d.cutLengthMm).times(d.qty))
      lineEngCm2 = lineEngCm2.plus(new Decimal(d.engraveAreaCm2).times(d.qty))
      linePierces += d.pierceCount * d.qty
    }
    totalCutMm = totalCutMm.plus(lineCutMm)
    totalEngraveCm2 = totalEngraveCm2.plus(lineEngCm2)

    let lineMinutes = new Decimal(0)
    if (ln.manualMinutesOverride && ln.manualMinutesOverride > 0) {
      timeSource = 'manual_software'
      lineMinutes = new Decimal(ln.manualMinutesOverride)
    } else {
      if (
        ln.processType === 'laser_cut' ||
        ln.processType === 'laser_cut_engrave'
      ) {
        const cutMin = lineCutMm
          .div(ln.cutSpeedMmS)
          .div(60)
          .times(ln.passes)
        const pierceMin = secondsToMinutes(new Decimal(linePierces).times(ln.pierceTimeSec))
        lineMinutes = lineMinutes.plus(cutMin).plus(pierceMin)
      }
      if (
        ln.processType === 'laser_engrave' ||
        ln.processType === 'laser_cut_engrave'
      ) {
        const engMm2 = lineEngCm2.times(100)
        const engMin = engMm2
          .div(new Decimal(ln.engraveSpeedMmS).times(Math.max(0.01, ln.lineIntervalMm)))
          .div(60)
          .times(ln.passes)
        lineMinutes = lineMinutes.plus(engMin)
      }
      if (
        ln.processType === 'plotter_cut' ||
        ln.processType === 'plotter_cut_weed_tape'
      ) {
        const pltMin = lineCutMm
          .div(ln.cutSpeedMmS)
          .div(60)
          .times(ln.passes)
          .times(1 + input.plotterTravelFactor)
        lineMinutes = lineMinutes.plus(pltMin)
      }
    }

    totalMachineMin = totalMachineMin.plus(lineMinutes)

    // c. Consumable wear
    if (ln.machineType === 'co2_laser') {
      totalConsumableWearEgp = totalConsumableWearEgp.plus(
        lineMinutes.times(input.laserWearPerMin)
      )
    } else {
      const cutM = mmToMeters(lineCutMm)
      totalConsumableWearEgp = totalConsumableWearEgp.plus(cutM.times(input.bladeWearPerMeter))
    }

    // e. Finishing steps
    for (const fs of ln.finishingSteps) {
      const units = fs.basis === 'per_m2' ? nest.designAreaM2 : lineNetQty
      totalFinishingLaborEgp = totalFinishingLaborEgp.plus(
        new Decimal(units).times(fs.minutesPerUnit).times(laborPerMin)
      )
      totalFinishingConsEgp = totalFinishingConsEgp.plus(
        new Decimal(units).times(fs.consumableCostPerUnit)
      )
    }

    // f. Optional HTV heat-press
    if (ln.includeHtvPress || ln.processType === 'htv_press') {
      const pressMin = secondsToMinutes(new Decimal(lineGrossQty).times(ln.pressSecondsPerPiece))
      totalHtvPressEgp = totalHtvPressEgp.plus(
        pressMin.times(perHourToPerMinute(ln.pressCostPerHour).plus(laborPerMin))
      )
      if (ln.blanksSource === 'own') {
        totalBlanksEgp = totalBlanksEgp.plus(new Decimal(lineGrossQty).times(ln.blankUnitCost))
      } else {
        const spoiled = lineGrossQty - lineNetQty
        const allowed = new Decimal(lineNetQty)
          .times(input.customerBlankTolerancePct / 100)
          .ceil()
          .toNumber()
        if (spoiled > allowed) customerBlankClaimQty += spoiled - allowed
      }
    }
  }

  const combinedNest = packLcMaterial({
    designs: allDesignsForNest,
    formatType: firstLine.materialFormat,
    stockWidthMm: firstLine.stockWidthMm,
    stockLengthMm: firstLine.stockLengthMm,
    kerfMm: firstLine.kerfMm,
    marginMm: 5,
    minRemnantCm2: input.minRemnantCm2
  })

  const machineRunningEgp = totalMachineMin.times(input.machineCostPerMin).plus(totalConsumableWearEgp)
  const setupFixedEgp = new Decimal(input.setupMinutes).times(laborPerMin)
  const totalLaborForOh = setupFixedEgp.plus(totalFinishingLaborEgp)
  const overheadEgp =
    input.overheadMethod === 'pct_of_labor'
      ? totalLaborForOh.times(input.overheadRate / 100)
      : new Decimal(netQty).times(input.overheadRate)

  const baseSubtotal = totalMaterialEgp
    .plus(machineRunningEgp)
    .plus(setupFixedEgp)
    .plus(totalFinishingLaborEgp)
    .plus(totalFinishingConsEgp)
    .plus(totalHtvPressEgp)
    .plus(totalBlanksEgp)
    .plus(overheadEgp)

  const rushEgp = input.isRush
    ? baseSubtotal.times(input.rushSurchargePct / 100)
    : new Decimal(0)
  const thickEgp = hasThickMaterial
    ? machineRunningEgp.times(input.thickMaterialSurchargePct / 100)
    : new Decimal(0)

  const toLineInt = (d: Decimal) => {
    if (input.roundingPolicy === 'per_unit_first') {
      const perUnit = d.div(netQty).times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      return perUnit.times(netQty).toNumber()
    }
    return roundMoneyInt(d)
  }

  const detailedLines: LcCostLine[] = [
    {
      category: 'setup',
      description: 'تجهيز الملف والماكينة والتركيز (Setup ثابت)',
      isFixed: true,
      estimatedInt: toLineInt(setupFixedEgp),
      formulaExplanation: `${input.setupMinutes} دقيقة × ${laborPerMin.toFixed(2)} ج.م/د`
    },
    {
      category: 'material',
      description: 'الخامات (أوراق/رولات شاملة الفاقد مخصوم منها الفضلات)',
      isFixed: false,
      estimatedInt: toLineInt(totalMaterialEgp),
      formulaExplanation: `صافي بعد خصم فضلات ${totalRemnantCreditEgp.toFixed(2)} ج.م (أمانة العميل = 0)`
    },
    {
      category: 'machine',
      description: 'تشغيل الماكينة وتآكل التيوب/العدسة/الشفرة',
      isFixed: false,
      estimatedInt: toLineInt(machineRunningEgp),
      formulaExplanation: `${totalMachineMin.toFixed(2)} دقيقة (${timeSource}) + تآكل ${totalConsumableWearEgp.toFixed(2)} ج.م`
    },
    {
      category: 'finishing',
      description: 'التشطيب (تفريغ/تيب نقل/صنفرة/تغليف)',
      isFixed: false,
      estimatedInt: toLineInt(totalFinishingLaborEgp.plus(totalFinishingConsEgp)),
      formulaExplanation: `عمالة ${totalFinishingLaborEgp.toFixed(2)} + مستهلكات ${totalFinishingConsEgp.toFixed(2)} ج.م`
    }
  ]

  if (totalHtvPressEgp.gt(0) || totalBlanksEgp.gt(0)) {
    detailedLines.push({
      category: 'htv_press',
      description: 'كبس الفينيل الحراري (HTV) والتيشيرتات',
      isFixed: false,
      estimatedInt: toLineInt(totalHtvPressEgp.plus(totalBlanksEgp)),
      formulaExplanation: `كبس ${totalHtvPressEgp.toFixed(2)} + خامات ${totalBlanksEgp.toFixed(2)} ج.م`
    })
  }

  detailedLines.push({
    category: 'overhead',
    description: 'المصاريف غير المباشرة',
    isFixed: false,
    estimatedInt: toLineInt(overheadEgp),
    formulaExplanation:
      input.overheadMethod === 'pct_of_labor'
        ? `${input.overheadRate}% من العمالة`
        : `${netQty} قطعة × ${input.overheadRate} ج.م`
  })

  if (rushEgp.gt(0) || thickEgp.gt(0)) {
    detailedLines.push({
      category: 'surcharges',
      description: 'علاوات (استعجال / سماكات عالية)',
      isFixed: false,
      estimatedInt: toLineInt(rushEgp.plus(thickEgp)),
      formulaExplanation: `استعجال ${rushEgp.toFixed(2)} + سماكة ${thickEgp.toFixed(2)} ج.م`
    })
  }

  const fixedCostInt = detailedLines.filter((l) => l.isFixed).reduce((a, l) => a + l.estimatedInt, 0)
  const variableCostInt = detailedLines
    .filter((l) => !l.isFixed)
    .reduce((a, l) => a + l.estimatedInt, 0)
  const estimatedCostInt = fixedCostInt + variableCostInt

  const totalCutMeters = mmToMeters(totalCutMm).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toNumber()
  const totalEngCm2Num = totalEngraveCm2.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
  const totalMachMinNum = totalMachineMin.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
  const totalMachHours = minutesToHours(totalMachineMin)

  const costPerPieceInt = new Decimal(estimatedCostInt)
    .div(netQty)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  const costPerMeterCutInt =
    totalCutMeters > 0
      ? new Decimal(estimatedCostInt)
          .div(totalCutMeters)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      : 0
  const costPerCm2EngravedInt =
    totalEngCm2Num > 0
      ? new Decimal(estimatedCostInt)
          .div(totalEngCm2Num)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      : 0
  const costPerMachineHourInt = totalMachHours.gt(0)
    ? new Decimal(estimatedCostInt)
        .div(totalMachHours)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    : 0

  // Multi-order allocation summing to estimatedCostInt
  const orderAllocations: Array<{
    orderRef: string
    shareFraction: number
    allocatedCostInt: number
  }> = []
  let allocRun = 0
  combinedNest.orderShares.forEach((sh, idx) => {
    const isLast = idx === combinedNest.orderShares.length - 1
    const alloc = isLast
      ? estimatedCostInt - allocRun
      : new Decimal(estimatedCostInt)
          .times(sh.shareFraction)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
    allocRun += alloc
    orderAllocations.push({
      orderRef: sh.orderRef,
      shareFraction: sh.shareFraction,
      allocatedCostInt: alloc
    })
  })

  const costCurve = input.breakpointsQty
    .filter((q) => q > 0)
    .sort((a, b) => a - b)
    .map((q) => {
      const ratio = netQty > 0 ? q / netQty : 1
      const totalAtQ = fixedCostInt + Math.round(variableCostInt * ratio)
      return {
        qty: q,
        totalCostInt: totalAtQ,
        costPerPieceInt: Math.round(totalAtQ / q)
      }
    })

  const sellingPriceInt = roundMoneyInt(new Decimal(input.sellingPriceTotal))
  const { profitInt, profitMarginPctInt } = computeProfitAndMargin(
    sellingPriceInt,
    estimatedCostInt
  )
  const profitability = computeProfitabilityMetrics({
    qty: netQty,
    estimatedCostInt,
    sellingPriceInt,
    profitInt,
    profitMarginPctInt,
    lowMarginThresholdPct: 20
  })

  return {
    totalQty: netQty,
    grossQty,
    totalCutMeters,
    totalEngraveCm2: totalEngCm2Num,
    totalMachineMinutes: totalMachMinNum,
    timeSource,
    packingEfficiencyPct: combinedNest.packingEfficiencyPct,
    svgMarkup: combinedNest.svgMarkup,
    fixedCostInt,
    variableCostInt,
    estimatedCostInt,
    costPerPieceInt,
    costPerMeterCutInt,
    costPerCm2EngravedInt,
    costPerMachineHourInt,
    customerBlankClaimQty,
    remnantCreditInt: roundMoneyInt(totalRemnantCreditEgp),
    compatibilityStatus: input.compatibilityStatus,
    compatibilityNote: input.compatibilityNote,
    orderAllocations,
    sellingPriceInt,
    profitInt,
    profitMarginPctInt,
    profitability,
    lines: detailedLines.map(({ category, description, estimatedInt }) => ({
      category,
      description,
      estimatedInt
    })),
    detailedLines,
    costCurve
  }
}

export class LcCostingStrategy implements CostingStrategy<LcEngineInput, LcEngineOutput> {
  readonly department = 'lc' as const

  calculate(input: LcEngineInput): LcEngineOutput {
    return calculateLcCost(input)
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

export interface LcPreviewDbRequest {
  machineId: number
  materialId: number
  processType: LcProcessType
  materialSource: LcMaterialSource
  isRush: boolean
  sellingPriceTotal: number
  manualMinutesOverride?: number | null
  managerOverrideReason?: string
  finishingStepCodes: string[]
  designs: Array<{
    orderRef: string
    name: string
    widthMm: number
    heightMm: number
    qty: number
    cutLengthMm: number
    engraveAreaCm2: number
    pierceCount: number
    allowRotation: boolean
  }>
}

export function buildLcEngineInputFromDb(
  sqlite: Database.Database,
  req: LcPreviewDbRequest
): LcEngineInput {
  const machine = listLcMachines(sqlite).find((m) => m.id === req.machineId)
  if (!machine) throw new Error('الماكينة غير موجودة')
  const material = listLcMaterials(sqlite).find((m) => m.id === req.materialId)
  if (!material) throw new Error('الخامة غير موجودة')

  const compat = checkMaterialMachineCompatibility(sqlite, material.category, machine.machineType)
  const opMap: Record<LcProcessType, 'cut' | 'engrave' | 'plotter_cut'> = {
    laser_cut: 'cut',
    laser_engrave: 'engrave',
    laser_cut_engrave: 'cut',
    plotter_cut: 'plotter_cut',
    plotter_cut_weed_tape: 'plotter_cut',
    htv_press: 'plotter_cut'
  }
  const paramsAll = listLcProcessParams(sqlite)
  const cutParam = paramsAll.find(
    (p) => p.machineId === machine.id && p.materialId === material.id && p.operation === opMap[req.processType]
  ) ?? paramsAll.find((p) => p.machineId === machine.id)
  if (!cutParam) throw new Error('معاملات التشغيل غير مسجلة لهذه الماكينة')

  const engParam = paramsAll.find(
    (p) => p.machineId === machine.id && p.materialId === material.id && p.operation === 'engrave'
  )

  const defectRatePct = Number(requireSetting(sqlite, 'lc_defect_rate_pct'))
  const setupMinutes = Number(requireSetting(sqlite, 'lc_setup_minutes'))
  const catalogLaborInt = catalogKindPriceInt(sqlite, 'lc', 'labor')
  const laborRatePerHour =
    catalogLaborInt !== null && catalogLaborInt > 0
      ? new Decimal(catalogLaborInt).div(MONEY_SCALE).toNumber()
      : Number(requireSetting(sqlite, 'lc_labor_rate_per_hour_egp'))
  const plotterTravelFactor = Number(requireSetting(sqlite, 'lc_plotter_travel_factor'))
  const remnantCreditPct = Number(requireSetting(sqlite, 'lc_remnant_credit_pct'))
  const minRemnantCm2 = Number(requireSetting(sqlite, 'lc_min_remnant_cm2'))
  const tryOffcutsFirst = requireSetting(sqlite, 'lc_try_offcuts_first') === 'true'
  const rushSurchargePct = Number(requireSetting(sqlite, 'lc_rush_surcharge_pct'))
  const thickMaterialSurchargePct = Number(
    requireSetting(sqlite, 'lc_thick_material_surcharge_pct')
  )
  const customerBlankTolerancePct = Number(
    requireSetting(sqlite, 'lc_customer_blank_tolerance_pct')
  )
  const breakpointsQty = requireSetting(sqlite, 'lc_cost_curve_breakpoints')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
  const roundingPolicy =
    requireSetting(sqlite, 'lc_rounding_policy') === 'per_unit_first'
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

  let effectiveSource = req.materialSource
  if (tryOffcutsFirst && effectiveSource === 'own') {
    const usableRem = listLcRemnants(sqlite).find(
      (r) => r.materialId === material.id && r.isUsable && r.ownerType === 'own'
    )
    if (usableRem) effectiveSource = 'offcut'
  }

  const allFinishing = listLcFinishingRates(sqlite)
  const finishingSteps = req.finishingStepCodes
    .map((code) => allFinishing.find((f) => f.stepCode === code))
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .map((f) => ({
      basis: f.basis,
      minutesPerUnit: f.minutesPerUnit,
      consumableCostPerUnit: new Decimal(f.consumableCostPerUnitInt).div(MONEY_SCALE).toNumber()
    }))

  return {
    lines: [
      {
        lineName: material.name,
        orderRef: req.designs[0]?.orderRef ?? 'NEW',
        processType: req.processType,
        machineType: machine.machineType,
        materialCategory: material.category,
        materialFormat: material.formatType,
        materialSource: effectiveSource,
        stockWidthMm: material.widthMm,
        stockLengthMm: material.lengthMm,
        materialUnitCost: new Decimal(material.effectiveUnitCostInt).div(MONEY_SCALE).toNumber(),
        thicknessMm: material.thicknessMm,
        designs: req.designs.map((d, i) => ({ ...d, designKey: `L${i + 1}` })),
        cutSpeedMmS: cutParam.speedMmS,
        engraveSpeedMmS: engParam?.speedMmS ?? 250,
        lineIntervalMm: engParam?.lineIntervalMm ?? 0.1,
        passes: cutParam.passes,
        kerfMm: cutParam.kerfMm,
        pierceTimeSec: cutParam.pierceTimeSec,
        manualMinutesOverride: req.manualMinutesOverride ?? null,
        finishingSteps,
        includeHtvPress: req.processType === 'htv_press',
        pressSecondsPerPiece: 15,
        pressCostPerHour: 25,
        blanksSource: 'customer',
        blankUnitCost: 80
      }
    ],
    defectRatePct,
    setupMinutes,
    laborRatePerHour,
    machineCostPerMin: new Decimal(machine.derivedCostPerMinInt).div(MONEY_SCALE).toNumber(),
    laserWearPerMin: new Decimal(machine.derivedWearPerMinInt).div(MONEY_SCALE).toNumber(),
    bladeWearPerMeter: new Decimal(machine.derivedBladeWearPerMeterInt).div(MONEY_SCALE).toNumber(),
    plotterTravelFactor,
    remnantCreditPct,
    minRemnantCm2,
    overheadMethod,
    overheadRate,
    isRush: req.isRush,
    rushSurchargePct,
    thickMaterialThresholdMm: 6,
    thickMaterialSurchargePct,
    customerBlankTolerancePct,
    roundingPolicy,
    sellingPriceTotal: req.sellingPriceTotal,
    breakpointsQty,
    compatibilityStatus: compat.status,
    compatibilityNote: compat.safetyNote,
    managerOverrideReason: req.managerOverrideReason
  }
}
