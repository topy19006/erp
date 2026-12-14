import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { SewingCostingInput, SewingMode } from '@shared/contracts'
import { MONEY_SCALE, toMoneyInt, toQtyInt } from '@shared/money'
import {
  computeProfitAndMargin,
  computeProfitabilityMetrics,
  createProductionOrderWithStrategy,
  type CostingResult,
  type CostingStrategy
} from '@main/modules/production/core'
import type { UserRole } from '@shared/constants'

/**
 * DEFAULT STARTING ASSUMPTIONS for Sewing Costing (editable in UI & app_settings):
 * - Own production (`sewing_own`): includes fabric (metersPerPiece * costPerMeter * (1 + wastePct/100)),
 *   accessoriesPerPiece, sewingLaborPerPiece, and overheadPerPiece.
 * - CMT (`sewing_cmt`): customer supplies fabric, so fabric cost is excluded (0);
 *   includes thread/packaging accessoriesPerPiece, sewingLaborPerPiece, and overheadPerPiece.
 */
export class SewingCostingStrategy implements CostingStrategy<SewingCostingInput, CostingResult> {
  readonly department: 'sewing_own' | 'sewing_cmt'

  constructor(mode: SewingMode) {
    this.department = mode === 'own' ? 'sewing_own' : 'sewing_cmt'
  }

  calculate(input: SewingCostingInput): CostingResult {
    const qty = new Decimal(input.qty)
    const lines: CostingResult['lines'] = []

    let fabricTotal = new Decimal(0)
    if (input.mode === 'own') {
      const wasteFactor = new Decimal(1).plus(new Decimal(input.wastePct).div(100))
      fabricTotal = new Decimal(input.fabricMetersPerPiece)
        .times(input.fabricCostPerMeter)
        .times(wasteFactor)
        .times(qty)
      lines.push({
        category: 'fabric',
        description: 'تكلفة القماش شاملة الهالك',
        estimatedInt: fabricTotal
          .times(MONEY_SCALE)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      })
    }

    const accessoriesTotal = new Decimal(input.accessoriesPerPiece).times(qty)
    lines.push({
      category: 'accessories',
      description: input.mode === 'own' ? 'إكسسوارات وخيوط وتغليف' : 'خيوط وتغليف (CMT)',
      estimatedInt: accessoriesTotal
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })

    const laborTotal = new Decimal(input.sewingLaborPerPiece).times(qty)
    lines.push({
      category: 'labor',
      description: 'مصنعية الخياطة والتشطيب',
      estimatedInt: laborTotal
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })

    const overheadTotal = new Decimal(input.overheadPerPiece).times(qty)
    lines.push({
      category: 'overhead',
      description: 'مصاريف تشغيل وكهرباء',
      estimatedInt: overheadTotal
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })

    if ((input.printingCostPerPiece ?? 0) > 0) {
      const printingTotal = new Decimal(input.printingCostPerPiece ?? 0).times(qty)
      lines.push({
        category: 'printing',
        description: 'تكلفة الطباعة والتطريز',
        estimatedInt: printingTotal
          .times(MONEY_SCALE)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      })
    }

    if ((input.otherCostsTotal ?? 0) > 0) {
      lines.push({
        category: 'other',
        description: 'مصاريف إضافية ثابتة للطلبية',
        estimatedInt: new Decimal(input.otherCostsTotal ?? 0)
          .times(MONEY_SCALE)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      })
    }

    const estimatedCostInt = lines.reduce((acc, l) => acc + l.estimatedInt, 0)
    const sellingPriceInt = new Decimal(input.sellingPricePerPiece)
      .times(qty)
      .times(MONEY_SCALE)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()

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
      lowMarginThresholdPct: 10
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

export function createSewingOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderNumber: string
    customerId: number
    garmentModel: string
    startDate: string
    dueDate: string
    costing: SewingCostingInput
  }
) {
  const strategy = new SewingCostingStrategy(input.costing.mode)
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
          `INSERT INTO sewing_order_details (
            production_order_id, mode, garment_model,
            fabric_meters_per_piece_int, fabric_cost_per_meter_int,
            waste_pct_int, accessories_per_piece_int,
            sewing_labor_per_piece_int, overhead_per_piece_int
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          productionOrderId,
          input.costing.mode,
          input.garmentModel,
          toQtyInt(input.costing.fabricMetersPerPiece),
          toMoneyInt(input.costing.fabricCostPerMeter),
          toMoneyInt(input.costing.wastePct),
          toMoneyInt(input.costing.accessoriesPerPiece),
          toMoneyInt(input.costing.sewingLaborPerPiece),
          toMoneyInt(input.costing.overheadPerPiece)
        )
    }
  })
}
