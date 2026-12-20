import { describe, expect, it } from 'vitest'
import { computeWasteAdjustedCost, goodQtyFromPrinted, printedQtyForGoodQty } from '@shared/waste'

describe('الهالك والفرز في تكلفة القطعة', () => {
  it('الفرز والهالك بيرفعوا تكلفة القطعة السليمة', () => {
    // 1.064 × 1.035 ÷ 0.95 = 1.1592
    const res = computeWasteAdjustedCost({ perPieceCostEgp: 1.064, wastePct: 3.5, scrapPct: 5 })
    expect(res.costPerGoodPieceEgp).toBe(1.1592)
    expect(res.extraPerPieceEgp).toBe(0.0952)
  })

  it('من غير هالك ولا فرز التكلفة زي ما هي', () => {
    const res = computeWasteAdjustedCost({ perPieceCostEgp: 2.187, wastePct: 0, scrapPct: 0 })
    expect(res.costPerGoodPieceEgp).toBe(2.187)
    expect(res.extraPerPieceEgp).toBe(0)
  })

  it('الهالك لوحده بيضرب في (1 + النسبة)', () => {
    const res = computeWasteAdjustedCost({ perPieceCostEgp: 100, wastePct: 10, scrapPct: 0 })
    expect(res.costPerGoodPieceEgp).toBe(110)
  })

  it('الفرز لوحده بيقسم على (1 − النسبة)', () => {
    // 100 ÷ 0.9 = 111.1111
    const res = computeWasteAdjustedCost({ perPieceCostEgp: 100, wastePct: 0, scrapPct: 10 })
    expect(res.costPerGoodPieceEgp).toBe(111.1111)
  })

  it('المعادلة مكتوبة للعرض', () => {
    const res = computeWasteAdjustedCost({ perPieceCostEgp: 1.064, wastePct: 3.5, scrapPct: 5 })
    expect(res.formula).toBe('(1.064 × (1 + 3.5%)) ÷ (1 − 5%)')
  })

  it('يرفض نسبة فرز 100% أو أكتر', () => {
    expect(() =>
      computeWasteAdjustedCost({ perPieceCostEgp: 10, wastePct: 0, scrapPct: 100 })
    ).toThrow(/الفرز/)
  })

  it('يرفض تكلفة سالبة أو نسبة سالبة', () => {
    expect(() => computeWasteAdjustedCost({ perPieceCostEgp: -1, wastePct: 0, scrapPct: 0 })).toThrow()
    expect(() => computeWasteAdjustedCost({ perPieceCostEgp: 1, wastePct: -5, scrapPct: 0 })).toThrow()
  })
})

describe('الكمية اللي لازم تتطبع', () => {
  it('عشان تسلّم 500 سليمة بفرز 5% لازم تطبع 527', () => {
    // 500 ÷ 0.95 = 526.31 → 527
    expect(printedQtyForGoodQty(500, 5)).toBe(527)
  })

  it('من غير فرز الكمية زي ما هي', () => {
    expect(printedQtyForGoodQty(500, 0)).toBe(500)
  })

  it('الكمية السليمة المتوقعة من 500 مطبوعة بفرز 5% = 475', () => {
    expect(goodQtyFromPrinted(500, 5)).toBe(475)
  })

  it('يرفض كميات غير صالحة', () => {
    expect(() => printedQtyForGoodQty(0, 5)).toThrow()
    expect(() => goodQtyFromPrinted(-5, 5)).toThrow()
  })
})
