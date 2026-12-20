import { describe, expect, it } from 'vitest'
import { toMoneyInt, fromMoneyInt } from '@shared/money'
import { orderScreenCost, screenCostPerUse } from '@shared/screenCost'

const egp = (int: number): number => fromMoneyInt(int).toNumber()

describe('تكلفة استخدام الشبلونة (حل 15)', () => {
  it('حصة الاستخدام = (برواز + شد) ÷ العمر + مستهلكات المرة', () => {
    const breakdown = screenCostPerUse({
      frameCostInt: toMoneyInt(500),
      meshCostInt: toMoneyInt(200),
      emulsionCostInt: toMoneyInt(3),
      filmCostInt: toMoneyInt(1.5),
      chemicalCostInt: toMoneyInt(0.5),
      maxUses: 50
    })

    // (500 + 200) ÷ 50 = 14.00
    expect(egp(breakdown.durablePerUseInt)).toBe(14)
    // 3 + 1.5 + 0.5 = 5.00
    expect(egp(breakdown.consumablesPerUseInt)).toBe(5)
    // 14 + 5 = 19.00
    expect(egp(breakdown.perUseInt)).toBe(19)
  })

  it('تكلفة الأمر = حصة الطبقة × عدد الطبقات (لونين × 100 قطعة = 200 طبقة)', () => {
    const screen = {
      frameCostInt: toMoneyInt(500),
      meshCostInt: toMoneyInt(200),
      emulsionCostInt: toMoneyInt(3),
      filmCostInt: toMoneyInt(1.5),
      chemicalCostInt: toMoneyInt(0.5),
      maxUses: 50
    }

    const result = orderScreenCost([screen, screen], 100)
    expect(result.screens).toBe(2)
    expect(result.impressions).toBe(200)
    // 19 × 100 × 2 = 3,800
    expect(egp(result.totalInt)).toBe(3800)
    // 19 × 2 = 38 للقطعة
    expect(egp(result.perPieceInt)).toBe(38)
  })

  it('العمر صفر أو سالب بيتعامل كاستخدام واحد، والكمية صفر بتطلع صفر', () => {
    const breakdown = screenCostPerUse({
      frameCostInt: toMoneyInt(100),
      meshCostInt: 0,
      emulsionCostInt: 0,
      filmCostInt: 0,
      chemicalCostInt: 0,
      maxUses: 0
    })
    expect(egp(breakdown.perUseInt)).toBe(100)

    const empty = orderScreenCost([], 50)
    expect(empty.totalInt).toBe(0)
    expect(empty.perPieceInt).toBe(0)

    const noPieces = orderScreenCost(
      [
        {
          frameCostInt: toMoneyInt(100),
          meshCostInt: 0,
          emulsionCostInt: 0,
          filmCostInt: 0,
          chemicalCostInt: 0,
          maxUses: 10
        }
      ],
      0
    )
    expect(noPieces.totalInt).toBe(0)
    expect(noPieces.perPieceInt).toBe(0)
  })
})
