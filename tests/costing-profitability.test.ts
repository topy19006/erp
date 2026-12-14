import { describe, it, expect } from 'vitest'
import { SilkScreenCostingStrategy } from '@main/modules/silkscreen/strategy'
import { SewingCostingStrategy } from '@main/modules/sewing/strategy'
import { DtfCostingStrategy } from '@main/modules/dtf/strategy'
import { formatMoney } from '@shared/money'

describe('Enhanced Cost Calculators & Profitability Metrics', () => {
  it('computes silk screen profitability with fixed film/emulsion/solvents and 20/30/40/50% tiers', () => {
    const res = new SilkScreenCostingStrategy().calculate({
      qty: 100,
      colorCount: 2,
      screensCount: 2,
      frameSizeFactor: 1,
      inkPricePerKg: 300,
      inkGramsPerPiecePerColor: 5, // 100*2*5/1000 * 300 = 300
      screenSetupPrice: 150, // 2*150 = 300
      filmCostPerColor: 50, // 2*50 = 100 (fixed)
      emulsionCostPerScreen: 25, // 2*25 = 50 (fixed) -> screensTotal = 450
      chemCostPerPiece: 1, // 100
      cleaningSolventsTotal: 50, // 50 (fixed) -> chemTotal = 150
      wastePct: 0,
      laborPerPiece: 3, // 300
      overheadPerPiece: 1, // 100 -> laborTotal = 400
      sellingPricePerPiece: 20 // 2000
    })

    // Total cost = 450 + 300 + 150 + 400 = 1300 (13.00 / piece)
    expect(formatMoney(res.estimatedCostInt)).toBe('1300.00')
    expect(formatMoney(res.profitInt)).toBe('700.00')
    expect(formatMoney(res.profitability.unitCostInt)).toBe('13.00')
    expect(formatMoney(res.profitability.breakEvenPriceInt)).toBe('13.00')
    expect(formatMoney(res.profitability.recommendedPrice20Int)).toBe('16.25')
    expect(formatMoney(res.profitability.recommendedPrice50Int)).toBe('26.00')
    expect(res.profitability.isLoss).toBe(false)
    expect(res.profitability.isLowMargin).toBe(false)
  })

  it('computes sewing profitability with printing + other fixed costs and flags low margin (<10%) or loss', () => {
    const lowMargin = new SewingCostingStrategy('own').calculate({
      mode: 'own',
      qty: 100,
      fabricMetersPerPiece: 1,
      fabricCostPerMeter: 50,
      wastePct: 0, // 5000
      printingCostPerPiece: 10, // 1000
      accessoriesPerPiece: 10, // 1000
      sewingLaborPerPiece: 20, // 2000
      overheadPerPiece: 5, // 500
      otherCostsTotal: 500, // 500 -> total = 10000 (100/pc)
      sellingPricePerPiece: 105 // 10500 -> profit = 500, margin ~4.76% < 10%
    })
    expect(formatMoney(lowMargin.estimatedCostInt)).toBe('10000.00')
    expect(formatMoney(lowMargin.profitability.unitCostInt)).toBe('100.00')
    expect(lowMargin.profitability.isLoss).toBe(false)
    expect(lowMargin.profitability.isLowMargin).toBe(true)

    const loss = new SewingCostingStrategy('cmt').calculate({
      mode: 'cmt',
      qty: 50,
      fabricMetersPerPiece: 0,
      fabricCostPerMeter: 0,
      wastePct: 0,
      accessoriesPerPiece: 5,
      sewingLaborPerPiece: 25,
      overheadPerPiece: 5,
      sellingPricePerPiece: 30 // cost=35, selling=30 -> loss
    })
    expect(loss.profitability.isLoss).toBe(true)
    expect(loss.profitability.isLowMargin).toBe(false)
  })

  it('computes DTF profitability and unit break-even price', () => {
    const dtf = new DtfCostingStrategy().calculate({
      qty: 100,
      rollWidthCm: 60,
      linearMeters: 10,
      filmPricePerMeter: 30,
      powderCostPerMeter: 10,
      inkCostPerMeter: 40,
      wastePct: 0, // 800
      pressingAndLaborTotal: 200, // total = 1000 (10.00 / pc)
      sellingPriceTotal: 1500 // profit = 500 (33.33%)
    })
    expect(formatMoney(dtf.profitability.unitCostInt)).toBe('10.00')
    expect(formatMoney(dtf.profitability.profitPerPieceInt)).toBe('5.00')
    expect(formatMoney(dtf.profitability.recommendedPrice20Int)).toBe('12.50')
    expect(formatMoney(dtf.profitability.recommendedPrice50Int)).toBe('20.00')
  })
})
