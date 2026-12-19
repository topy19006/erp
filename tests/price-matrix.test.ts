import { describe, expect, it } from 'vitest'
import {
  computeFloorPricePerPiece,
  computePriceMatrix,
  marginToMarkupPct,
  markupToMarginPct
} from '@shared/priceMatrix'

const base = {
  perPieceCostEgp: 1.5,
  fixedPerOrderEgp: 60,
  setupPerColorEgp: 45,
  quantities: [200, 500, 1000],
  colorCounts: [1, 2, 4],
  marginPct: 30
}

describe('مصفوفة السعر: كمية × ألوان', () => {
  it('التجهيز بيتقسم على الكمية، فالسعر بيقل مع الكمية', () => {
    const res = computePriceMatrix(base)
    const row = res.rows[0]!
    const [q200, q500, q1000] = row.cells
    expect(q200!.sellingPriceEgp).toBeGreaterThan(q500!.sellingPriceEgp)
    expect(q500!.sellingPriceEgp).toBeGreaterThan(q1000!.sellingPriceEgp)
  })

  it('كل لون زيادة بيغلى القطعة', () => {
    const res = computePriceMatrix(base)
    const at500 = res.rows.map((r) => r.cells.find((c) => c.qty === 500)!.sellingPriceEgp)
    expect(at500[1]!).toBeGreaterThan(at500[0]!)
    expect(at500[2]!).toBeGreaterThan(at500[1]!)
  })

  it('خلية واحدة بأرقام معروفة: 500 قطعة، لونين، هامش 30%', () => {
    // تكلفة القطعة = 1.5 + (60 + 2×45) ÷ 500 = 1.5 + 0.3 = 1.8
    // السعر = 1.8 ÷ (1 − 0.30) = 2.5714
    const res = computePriceMatrix(base)
    const cell = res.rows[1]!.cells[1]!
    expect(cell.qty).toBe(500)
    expect(cell.colorCount).toBe(2)
    expect(cell.costPerPieceEgp).toBe(1.8)
    expect(cell.setupPerPieceEgp).toBe(0.3)
    expect(cell.sellingPriceEgp).toBe(2.5714)
    expect(cell.profitPerPieceEgp).toBe(0.7714)
    expect(cell.orderRevenueEgp).toBe(1285.7143)
  })

  it('الهامش الفعلي على السعر مش على التكلفة', () => {
    const res = computePriceMatrix(base)
    const cell = res.rows[0]!.cells[1]!
    expect(cell.marginPct).toBe(30)
  })

  it('حارس الهامش بيعلم الخلايا اللي تحت الحد', () => {
    const res = computePriceMatrix({ ...base, marginPct: 10, minMarginPct: 20 })
    const flagged = res.rows.flatMap((r) => r.cells).filter((c) => c.belowFloor)
    expect(flagged).toHaveLength(res.rows.length * res.quantities.length)
    const ok = computePriceMatrix({ ...base, marginPct: 25, minMarginPct: 20 })
    expect(ok.rows.flatMap((r) => r.cells).every((c) => !c.belowFloor)).toBe(true)
  })

  it('يرفض هامش 100% أو أكتر (قسمة على صفر)', () => {
    expect(() => computePriceMatrix({ ...base, marginPct: 100 })).toThrow(/الهامش/)
    expect(() => computePriceMatrix({ ...base, marginPct: 120 })).toThrow(/الهامش/)
  })

  it('يرفض كميات أو ألوان غير صالحة', () => {
    expect(() => computePriceMatrix({ ...base, quantities: [] })).toThrow(/كمية/)
    expect(() => computePriceMatrix({ ...base, colorCounts: [] })).toThrow(/ألوان/)
    expect(() => computePriceMatrix({ ...base, quantities: [0] })).toThrow(/الكميات/)
    expect(() => computePriceMatrix({ ...base, colorCounts: [-1] })).toThrow(/الألوان/)
  })

  it('يرفض تكلفة سالبة', () => {
    expect(() => computePriceMatrix({ ...base, perPieceCostEgp: -1 })).toThrow(/تكلفة القطعة/)
  })
})

describe('الهامش والماركب', () => {
  it('ماركب 20% = هامش 16.6667%', () => {
    expect(markupToMarginPct(20)).toBe(16.6667)
  })

  it('هامش 20% = ماركب 25%', () => {
    expect(marginToMarkupPct(20)).toBe(25)
  })

  it('التحويل رايح جاي بيرجع نفس الرقم', () => {
    expect(markupToMarginPct(marginToMarkupPct(30))).toBeCloseTo(30, 3)
  })
})

describe('السعر الأرضي', () => {
  it('أقل سعر = التكلفة × (1 + مساهمة دنيا)', () => {
    // 1.5 + (60 + 2×45)÷500 = 1.8 × 1.10 = 1.98
    const floor = computeFloorPricePerPiece({
      perPieceCostEgp: 1.5,
      fixedPerOrderEgp: 60,
      setupPerColorEgp: 45,
      colorCount: 2,
      qty: 500,
      minContributionPct: 10
    })
    expect(floor).toBe(1.98)
  })

  it('السعر الأرضي دايمًا أقل من سعر الهامش المطلوب', () => {
    const floor = computeFloorPricePerPiece({
      perPieceCostEgp: 1.5,
      fixedPerOrderEgp: 60,
      setupPerColorEgp: 45,
      colorCount: 2,
      qty: 500,
      minContributionPct: 10
    })
    const priced = computePriceMatrix(base).rows[1]!.cells[1]!.sellingPriceEgp
    expect(floor).toBeLessThan(priced)
  })
})
