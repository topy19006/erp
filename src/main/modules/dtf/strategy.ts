import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { DtfCostingInput } from '@shared/contracts'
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
 * DEFAULT STARTING ASSUMPTIONS for DTF Costing (editable in UI & app_settings):
 * - Film cost = linearMeters * filmPricePerMeter * (1 + wastePct/100)
 * - Powder + CMYK+W Ink cost = linearMeters * (powderCostPerMeter + inkCostPerMeter) * (1 + wastePct/100)
 *   (scaled by 0.55 if 30cm desktop roll vs 60cm industrial roll when desired; here per-meter inputs are direct)
 * - Pressing & RIP labor = pressingAndLaborTotal
 */
export class DtfCostingStrategy implements CostingStrategy<DtfCostingInput, CostingResult> {
  readonly department = 'dtf' as const

  calculate(input: DtfCostingInput): CostingResult {
    const meters = new Decimal(input.linearMeters)
    const wasteFactor = new Decimal(1).plus(new Decimal(input.wastePct).div(100))

    const filmTotal = meters.times(input.filmPricePerMeter).times(wasteFactor)
    const powderTotal = meters.times(input.powderCostPerMeter).times(wasteFactor)
    const inkTotal = meters.times(input.inkCostPerMeter).times(wasteFactor)
    const laborTotal = new Decimal(input.pressingAndLaborTotal)

    const toInt = (d: Decimal) =>
      d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

    const lines: CostingResult['lines'] = [
      { category: 'film', description: 'فيلم بوليستر DTF شامل الهالك', estimatedInt: toInt(filmTotal) },
      { category: 'powder', description: 'بودرة بوليمر حراري', estimatedInt: toInt(powderTotal) },
      { category: 'ink', description: 'أحبار CMYK+W', estimatedInt: toInt(inkTotal) },
      { category: 'labor', description: 'تشغيل الماكينة والكبس الحراري', estimatedInt: toInt(laborTotal) }
    ]

    const estimatedCostInt = lines.reduce((acc, l) => acc + l.estimatedInt, 0)
    const sellingPriceInt = toInt(new Decimal(input.sellingPriceTotal))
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

export function createDtfOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderNumber: string
    customerId: number
    jobName: string
    startDate: string
    dueDate: string
    costing: DtfCostingInput
  }
) {
  const strategy = new DtfCostingStrategy()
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
          `INSERT INTO dtf_order_details (
            production_order_id, job_name, roll_width_cm, linear_meters_int,
            film_price_per_meter_int, powder_cost_per_meter_int, ink_cost_per_meter_int, waste_pct_int
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          productionOrderId,
          input.jobName,
          input.costing.rollWidthCm,
          toQtyInt(input.costing.linearMeters),
          toMoneyInt(input.costing.filmPricePerMeter),
          toMoneyInt(input.costing.powderCostPerMeter),
          toMoneyInt(input.costing.inkCostPerMeter),
          toMoneyInt(input.costing.wastePct)
        )
    }
  })
}
