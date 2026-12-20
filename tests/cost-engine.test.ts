import { describe, expect, it } from 'vitest'
import {
  computeRecipeCost,
  qtyToMaterialUnit,
  type CostEngineMaterialInput,
  type CostEngineRecipeInput
} from '@shared/costEngine'

const ink: CostEngineMaterialInput = {
  materialId: 1,
  name: 'حبر بلاستيزول',
  unit: 'kg',
  unitPriceEgp: 500
}
const solvent: CostEngineMaterialInput = { materialId: 2, name: 'مخفف', unit: 'l', unitPriceEgp: 120 }
const mesh: CostEngineMaterialInput = { materialId: 3, name: 'حرير', unit: 'm', unitPriceEgp: 85 }
const film: CostEngineMaterialInput = { materialId: 4, name: 'فيلم', unit: 'sheet', unitPriceEgp: 12 }

function recipe(overrides: Partial<CostEngineRecipeInput> = {}): CostEngineRecipeInput {
  return {
    qty: 100,
    lines: [{ materialId: 1, qty: 4, unit: 'g', scope: 'per_piece' }],
    laborMinutesPerPiece: 0,
    laborRatePerHourEgp: 0,
    wastePct: 0,
    overheadPerPieceEgp: 0,
    overheadPerOrderEgp: 0,
    marginPct: 30,
    manualSellingPriceEgp: null,
    ...overrides
  }
}

describe('محرك التكلفة: تحويل الوحدات', () => {
  it('كيلو حبر بـ٥٠٠ ج والقطعة تاخد ٤ جرام = ٢ ج للقطعة', () => {
    const res = computeRecipeCost(recipe(), [ink])
    expect(res.materialPerPieceEgp).toBe(2)
    expect(res.unitCostEgp).toBe(2)
    expect(res.totalCostEgp).toBe(200)
    expect(res.lines[0]!.qtyInMaterialUnit).toBe(0.004)
  })

  it('لتر مخفف بـ١٢٠ ج والقطعة تاخد ١٥ مللي = ١٫٨٠ ج', () => {
    const res = computeRecipeCost(
      recipe({ lines: [{ materialId: 2, qty: 15, unit: 'ml', scope: 'per_piece' }] }),
      [solvent]
    )
    expect(res.materialPerPieceEgp).toBe(1.8)
  })

  it('متر حرير بـ٨٥ ج والقطعة تاخد ٤٠ سم = ٣٤ ج', () => {
    const res = computeRecipeCost(
      recipe({ lines: [{ materialId: 3, qty: 40, unit: 'cm', scope: 'per_piece' }] }),
      [mesh]
    )
    expect(res.materialPerPieceEgp).toBe(34)
  })

  it('ورقة فيلم بـ١٢ ج والقطعة تاخد ربع ورقة = ٣ ج', () => {
    const res = computeRecipeCost(
      recipe({ lines: [{ materialId: 4, qty: 0.25, unit: 'sheet', scope: 'per_piece' }] }),
      [film]
    )
    expect(res.materialPerPieceEgp).toBe(3)
  })

  it('متر مربع × سم²: ٢٠٠ سم² من خامة بـ٤٠ ج/م² = ٠٫٨٠ ج', () => {
    const vinyl: CostEngineMaterialInput = { materialId: 9, name: 'فينيل', unit: 'm2', unitPriceEgp: 40 }
    const res = computeRecipeCost(
      recipe({ lines: [{ materialId: 9, qty: 200, unit: 'cm2', scope: 'per_piece' }] }),
      [vinyl]
    )
    expect(res.materialPerPieceEgp).toBe(0.8)
  })

  it('ترفض وحدة مش متوافقة مع وحدة شراء الخامة', () => {
    expect(() => qtyToMaterialUnit(4, 'kg', 'ml')).toThrow()
    const res = computeRecipeCost(
      recipe({ lines: [{ materialId: 1, qty: 4, unit: 'ml', scope: 'per_piece' }] }),
      [ink]
    )
    expect(res.warnings.some((w) => w.includes('غير متوافقة'))).toBe(true)
    expect(res.unitCostEgp).toBe(0)
  })
})

describe('محرك التكلفة: لكل قطعة مقابل لكل أمر', () => {
  it('بند لكل أمر (شبلونة ١٠٠ ج) يتوزع على الكمية ويقل مع زيادة الكمية', () => {
    const lines = [
      { materialId: 1, qty: 4, unit: 'g' as const, scope: 'per_piece' as const },
      { materialId: 4, qty: 1, unit: 'sheet' as const, scope: 'per_order' as const }
    ]
    const small = computeRecipeCost(recipe({ qty: 100, lines }), [ink, film])
    const large = computeRecipeCost(recipe({ qty: 500, lines }), [ink, film])
    expect(small.materialPerOrderEgp).toBe(12)
    expect(small.unitCostEgp).toBe(2.12)
    expect(large.unitCostEgp).toBe(2.02)
    expect(small.totalCostEgp).toBe(212)
    expect(large.totalCostEgp).toBe(1012)
    // التكلفة الكلية للأمر مش خطية في القطعة: الجزء الثابت ثابت
    expect(large.totalCostEgp - small.totalCostEgp).toBe(800)
  })

  it('ثابت على الأمر + ثابت للقطعة + عمالة + هالك', () => {
    const res = computeRecipeCost(
      recipe({
        qty: 200,
        lines: [{ materialId: 1, qty: 4, unit: 'g', scope: 'per_piece' }],
        laborMinutesPerPiece: 3,
        laborRatePerHourEgp: 60,
        wastePct: 10,
        overheadPerPieceEgp: 0.5,
        overheadPerOrderEgp: 100
      }),
      [ink]
    )
    // خامات ٢ + عمالة ٣ = ٥، هالك ١٠٪ = ٠٫٥، ثابت/قطعة ٠٫٥ → متغير ٦
    expect(res.laborPerPieceEgp).toBe(3)
    expect(res.wastePerPieceEgp).toBe(0.5)
    expect(res.variableCostPerPieceEgp).toBe(6)
    // ثابت الأمر ١٠٠ على ٢٠٠ قطعة = ٠٫٥ للقطعة
    expect(res.setupCostPerPieceEgp).toBe(0.5)
    expect(res.unitCostEgp).toBe(6.5)
    expect(res.totalCostEgp).toBe(1300)
  })
})

describe('محرك التكلفة: سعر البيع والهامش', () => {
  it('هامش مطلوب ٢٥٪ على تكلفة ١٠ ج = سعر ١٣٫٣٣ وهامش ٢٥٪ من السعر', () => {
    const res = computeRecipeCost(
      recipe({ lines: [{ materialId: 1, qty: 20, unit: 'g', scope: 'per_piece' }], marginPct: 25 }),
      [ink]
    )
    expect(res.unitCostEgp).toBe(10)
    expect(res.unitSellingPriceEgp).toBe(13.33)
    expect(res.marginPct).toBe(25)
    expect(res.markupPct).toBe(33.33)
    expect(res.priceSource).toBe('margin')
  })

  it('سعر يدخله المستخدم: الهامش يُحسب منه بدل الهامش المطلوب', () => {
    const res = computeRecipeCost(
      recipe({
        lines: [{ materialId: 1, qty: 20, unit: 'g', scope: 'per_piece' }],
        marginPct: 25,
        manualSellingPriceEgp: 20
      }),
      [ink]
    )
    expect(res.unitSellingPriceEgp).toBe(20)
    expect(res.profitPerPieceEgp).toBe(10)
    expect(res.marginPct).toBe(50)
    expect(res.priceSource).toBe('manual')
  })

  it('سعر أقل من التكلفة يعطي تحذير خسارة', () => {
    const res = computeRecipeCost(
      recipe({
        lines: [{ materialId: 1, qty: 20, unit: 'g', scope: 'per_piece' }],
        manualSellingPriceEgp: 8
      }),
      [ink]
    )
    expect(res.totalProfitEgp).toBeLessThan(0)
    expect(res.warnings).toContain('سعر البيع أقل من التكلفة')
  })
})

describe('محرك التكلفة: الهامش هامش ربح حقيقي من سعر البيع', () => {
  // تكلفة ٤٫١٦ ج للقطعة: ٨٫٣٢ جرام حبر بـ٥٠٠ ج/كجم.
  const cost416 = () =>
    recipe({ lines: [{ materialId: 1, qty: 8.32, unit: 'g', scope: 'per_piece' }] })

  it('هامش ٣٠٪ على تكلفة ٤٫١٦ ج = سعر ٥٫٩٤ ج', () => {
    const res = computeRecipeCost({ ...cost416(), marginPct: 30 }, [ink])
    expect(res.unitCostEgp).toBe(4.16)
    expect(res.unitSellingPriceEgp).toBe(5.94)
    expect(res.marginPct).toBe(30)
  })

  it('هامش ٩٩٪ شغال (السعر = التكلفة ÷ ٠٫٠١)', () => {
    const res = computeRecipeCost({ ...cost416(), marginPct: 99 }, [ink])
    expect(res.unitSellingPriceEgp).toBe(416)
    expect(res.marginPct).toBe(99)
  })

  it('هامش ١٠٠٪ مرفوض برسالة واضحة بدل قسمة على صفر', () => {
    expect(() => computeRecipeCost({ ...cost416(), marginPct: 100 }, [ink])).toThrow(
      'الهامش لازم يكون أقل من 100%'
    )
  })

  it('هامش سالب مرفوض', () => {
    expect(() => computeRecipeCost({ ...cost416(), marginPct: -5 }, [ink])).toThrow(
      'الهامش لازم يكون أكبر من صفر وأقل من 100%'
    )
  })

  it('هامش صفر مرفوض', () => {
    expect(() => computeRecipeCost({ ...cost416(), marginPct: 0 }, [ink])).toThrow()
  })

  it('السعر اليدوي بيتخطى الهامش ويحسب الهامش الفعلي منه', () => {
    const res = computeRecipeCost({ ...cost416(), marginPct: 30, manualSellingPriceEgp: 6 }, [ink])
    expect(res.priceSource).toBe('manual')
    expect(res.unitSellingPriceEgp).toBe(6)
    expect(res.marginPct).toBe(30.67)
  })
})
