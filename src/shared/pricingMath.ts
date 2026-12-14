import Decimal from 'decimal.js'
import { fromMoneyInt, toMoneyInt } from './money'

export const MIN_PROFIT_PCT = 10
export const MAX_PROFIT_PCT = 100
export const PROFIT_MARGIN_PRESETS = [10, 15, 20, 25, 30, 40, 50, 60, 75, 100] as const

export interface RealPricingInput {
  qty: number
  materialCostTotalEgp: number
  fixedSetupCostEgp: number
  otherVariableCostTotalEgp: number
  profitPct: number
}

export interface RealPricingResult {
  qty: number
  profitPct: number
  materialCostTotalEgp: number
  fixedSetupCostEgp: number
  otherVariableCostTotalEgp: number
  totalCostEgp: number
  unitCostEgp: number
  variableCostPerUnitEgp: number
  unitSellingPriceEgp: number
  sellingTotalEgp: number
  profitEgp: number
  unitContributionMarginEgp: number
  breakEvenUnits: number | null
  breakEvenRevenueEgp: number | null
  safetyStatus: 'safe' | 'low_margin' | 'loss'
  safetyMessage: string
}

/**
 * Pure real-cost pricing & break-even calculator (10% - 100% profit markup on real cost).
 */
export function calculateRealPricingAndBreakEven(input: RealPricingInput): RealPricingResult {
  const safeQty = Math.max(1, Math.floor(input.qty || 1))
  const clampedPct = Math.min(
    MAX_PROFIT_PCT,
    Math.max(MIN_PROFIT_PCT, Number.isFinite(input.profitPct) ? input.profitPct : 25)
  )

  const mat = new Decimal(Math.max(0, input.materialCostTotalEgp || 0))
  const fixed = new Decimal(Math.max(0, input.fixedSetupCostEgp || 0))
  const otherVar = new Decimal(Math.max(0, input.otherVariableCostTotalEgp || 0))

  const totalVar = mat.plus(otherVar)
  const totalCost = fixed.plus(totalVar)
  const unitCost = totalCost.div(safeQty)
  const varPerUnit = totalVar.div(safeQty)

  const multiplier = new Decimal(1).plus(new Decimal(clampedPct).div(100))
  const sellingTotalInt = toMoneyInt(totalCost.times(multiplier).toNumber())
  const sellingTotal = fromMoneyInt(sellingTotalInt)
  const unitSelling = sellingTotal.div(safeQty)
  const profit = sellingTotal.minus(totalCost)

  const unitContribution = unitSelling.minus(varPerUnit)
  let breakEvenUnits: number | null = null
  let breakEvenRevenueEgp: number | null = null

  if (unitContribution.gt(0)) {
    breakEvenUnits = fixed.gt(0) ? Math.ceil(fixed.div(unitContribution).toNumber()) : 1
    breakEvenRevenueEgp = unitSelling
      .times(breakEvenUnits)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber()
  }

  let safetyStatus: 'safe' | 'low_margin' | 'loss' = 'safe'
  let safetyMessage = `التسعير يغطي كافة التكاليف الحقيقية بهامش ربح ${clampedPct}%`
  if (unitContribution.lte(0) || profit.lt(0)) {
    safetyStatus = 'loss'
    safetyMessage = 'تحذير: سعر البيع لا يغطي التكلفة المتغيرة للوحدة!'
  } else if (clampedPct < 15) {
    safetyStatus = 'low_margin'
    safetyMessage = 'هامش أمان منخفض (أقل من 15%): قد يتأثر بالهالك أو تقلبات الخامات'
  }

  return {
    qty: safeQty,
    profitPct: clampedPct,
    materialCostTotalEgp: mat.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    fixedSetupCostEgp: fixed.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    otherVariableCostTotalEgp: otherVar.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    totalCostEgp: totalCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    unitCostEgp: unitCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    variableCostPerUnitEgp: varPerUnit.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    unitSellingPriceEgp: unitSelling.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    sellingTotalEgp: sellingTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    profitEgp: profit.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    unitContributionMarginEgp: unitContribution.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    breakEvenUnits,
    breakEvenRevenueEgp,
    safetyStatus,
    safetyMessage
  }
}
