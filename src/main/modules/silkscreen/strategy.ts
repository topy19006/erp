import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { SilkScreenCostingInput } from '@shared/contracts'
import type { UserRole } from '@shared/constants'
import { MONEY_SCALE, toMoneyInt, toQtyInt } from '@shared/money'
import {
  computeProfitAndMargin,
  computeProfitabilityMetrics,
  createProductionOrderWithStrategy,
  type CostingResult,
  type CostingStrategy
} from '@main/modules/production/core'

/**
 * DEFAULT STARTING ASSUMPTIONS for Silk Screen Costing (editable in UI & app_settings):
 * - Screen setup cost = colorCount * screenSetupPrice * frameSizeFactor
 * - Ink cost = (qty * colorCount * inkGramsPerPiecePerColor / 1000) * inkPricePerKg * frameSizeFactor * (1 + wastePct/100)
 * - Chemicals cost = qty * chemCostPerPiece * (1 + wastePct/100)
 * - Labor & curing overhead = qty * (laborPerPiece + overheadPerPiece)
 */
export class SilkScreenCostingStrategy
  implements CostingStrategy<SilkScreenCostingInput, CostingResult>
{
  readonly department = 'silk_screen' as const

  calculate(input: SilkScreenCostingInput): CostingResult {
    const qty = new Decimal(input.qty)
    const colors = new Decimal(input.colorCount)
    const screens = new Decimal(input.screensCount ?? input.colorCount)
    const frameFactor = new Decimal(input.frameSizeFactor)
    const wasteFactor = new Decimal(1).plus(new Decimal(input.wastePct).div(100))

    // Fixed setup costs (not multiplied by qty): screen setup + films per color + emulsion per screen
    const screensTotal = colors
      .times(input.screenSetupPrice)
      .times(frameFactor)
      .plus(colors.times(input.filmCostPerColor ?? 0))
      .plus(screens.times(input.emulsionCostPerScreen ?? 0))
    const inkKg = qty
      .times(colors)
      .times(input.inkGramsPerPiecePerColor)
      .div(1000)
      .times(frameFactor)
      .times(wasteFactor)
    const inkTotal = inkKg.times(input.inkPricePerKg)
    const chemTotal = qty
      .times(input.chemCostPerPiece)
      .times(wasteFactor)
      .plus(input.cleaningSolventsTotal ?? 0)
    const laborTotal = qty.times(new Decimal(input.laborPerPiece).plus(input.overheadPerPiece))

    const toInt = (d: Decimal) =>
      d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

    const lines: CostingResult['lines'] = [
      { category: 'screens', description: 'تجهيز الشبلونات والأفلام والحساس', estimatedInt: toInt(screensTotal) },
      { category: 'ink', description: 'استهلاك الأحبار شامل الهالك', estimatedInt: toInt(inkTotal) },
      { category: 'chemicals', description: 'كيماويات ومثبتات ومذيبات تنظيف', estimatedInt: toInt(chemTotal) },
      { category: 'labor', description: 'عمالة السحب والفرن الحراري', estimatedInt: toInt(laborTotal) }
    ]

    const estimatedCostInt = lines.reduce((acc, l) => acc + l.estimatedInt, 0)
    const sellingPriceInt = toInt(new Decimal(input.sellingPricePerPiece).times(qty))
    const { profitInt, profitMarginPctInt } = computeProfitAndMargin(
      sellingPriceInt,
      estimatedCostInt
    )
    const profitability = computeProfitabilityMetrics({
      qty: input.qty,
      estimatedCostInt,
      sellingPriceInt,
      profitInt,
      profitMarginPctInt,
      lowMarginThresholdPct: 20
    })

    return {
      estimatedCostInt,
      sellingPriceInt,
      profitInt,
      profitMarginPctInt,
      profitability,
      lines
    }
  }
}

export function createSilkScreenOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderNumber: string
    customerId: number
    designName: string
    startDate: string
    dueDate: string
    costing: SilkScreenCostingInput
  }
) {
  const strategy = new SilkScreenCostingStrategy()
  return createProductionOrderWithStrategy(sqlite, actorUserId, role, {
    orderNumber: input.orderNumber,
    customerId: input.customerId,
    startDate: input.startDate,
    dueDate: input.dueDate,
    qty: input.costing.qty,
    strategy,
    input: input.costing,
    insertDetails: (productionOrderId) => {
      sqlite
        .prepare(
          `INSERT INTO silkscreen_order_details (
            production_order_id, design_name, color_count, frame_size_factor_int,
            ink_price_per_kg_int, ink_grams_per_piece_int, screen_setup_price_int,
            chem_cost_per_piece_int, waste_pct_int
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          productionOrderId,
          input.designName,
          input.costing.colorCount,
          toQtyInt(input.costing.frameSizeFactor),
          toMoneyInt(input.costing.inkPricePerKg),
          toQtyInt(input.costing.inkGramsPerPiecePerColor),
          toMoneyInt(input.costing.screenSetupPrice),
          toMoneyInt(input.costing.chemCostPerPiece),
          toMoneyInt(input.costing.wastePct)
        )
    }
  })
}
