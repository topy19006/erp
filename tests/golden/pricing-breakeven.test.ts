import { describe, expect, it } from 'vitest'
import {
  PROFIT_MARGIN_PRESETS,
  calculateRealPricingAndBreakEven
} from '@shared/pricingMath'

describe('Real-Cost Pricing (10% - 100%) & Break-Even Engine', () => {
  it('exposes presets from 10% up to 100%', () => {
    expect(PROFIT_MARGIN_PRESETS[0]).toBe(10)
    expect(PROFIT_MARGIN_PRESETS[PROFIT_MARGIN_PRESETS.length - 1]).toBe(100)
  })

  it('computes exact real cost, selling price, profit, and break-even units with fixed + material + variable costs', () => {
    // 100 pcs: 2000 material + 1000 other variable = 3000 variable (30/pc) + 1000 fixed = 4000 total (40/pc)
    // At 25% profit: sellingTotal = 5000 (50/pc), profit = 1000
    // Unit contribution = 50 - 30 = 20 -> breakEvenUnits = ceil(1000 / 20) = 50 pcs (2500 EGP)
    const res = calculateRealPricingAndBreakEven({
      qty: 100,
      materialCostTotalEgp: 2000,
      fixedSetupCostEgp: 1000,
      otherVariableCostTotalEgp: 1000,
      profitPct: 25
    })

    expect(res.totalCostEgp).toBe(4000)
    expect(res.unitCostEgp).toBe(40)
    expect(res.unitSellingPriceEgp).toBe(50)
    expect(res.sellingTotalEgp).toBe(5000)
    expect(res.profitEgp).toBe(1000)
    expect(res.unitContributionMarginEgp).toBe(20)
    expect(res.breakEvenUnits).toBe(50)
    expect(res.breakEvenRevenueEgp).toBe(2500)
    expect(res.safetyStatus).toBe('safe')
  })

  it('handles 10% low-margin warning, 100% double-cost markup, clamping, and zero fixed cost', () => {
    const low = calculateRealPricingAndBreakEven({
      qty: 10,
      materialCostTotalEgp: 500,
      fixedSetupCostEgp: 0,
      otherVariableCostTotalEgp: 0,
      profitPct: 5 // clamped to 10%
    })
    expect(low.profitPct).toBe(10)
    expect(low.sellingTotalEgp).toBe(550)
    expect(low.breakEvenUnits).toBe(1)
    expect(low.safetyStatus).toBe('low_margin')

    const max = calculateRealPricingAndBreakEven({
      qty: 20,
      materialCostTotalEgp: 1000,
      fixedSetupCostEgp: 200,
      otherVariableCostTotalEgp: 300,
      profitPct: 150 // clamped to 100%
    })
    expect(max.profitPct).toBe(100)
    expect(max.totalCostEgp).toBe(1500)
    expect(max.sellingTotalEgp).toBe(3000)
    expect(max.profitEgp).toBe(1500)
  })
})
