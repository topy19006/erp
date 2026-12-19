import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  buildSilkScreenEngineInputFromDb,
  SilkScreenEngineStrategy
} from '@main/modules/silkscreen/costEngine'
import { fromMoneyInt } from '@shared/money'

/**
 * ثوابت معاينة السلك سكرين: مقياس الهامش اللي الشاشة بتعتمد عليه،
 * ومنحنى التكلفة اللي لازم يرجع نقاط كفاية عشان يترسم.
 * الأرقام دي بتتغذى في شريط النتيجة وصندوق الربحية وورقة التكلفة.
 */
function preview(qty: number, sellingPerPiece: number) {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const ink = ctx.sqlite.prepare('SELECT id FROM silk_ink_types ORDER BY id LIMIT 1').get() as {
    id: number
  }
  const engineInput = buildSilkScreenEngineInputFromDb(ctx.sqlite, {
    goodQty: qty,
    fabricType: 'cotton',
    pressType: 'manual_carousel',
    blanksSource: 'customer',
    blankItemId: null,
    isRush: false,
    sellingPricePerPiece: sellingPerPiece,
    colors: [
      {
        name: 'أسود',
        isUnderbase: false,
        inkTypeId: ink.id,
        areaCm2: 350,
        coveragePct: 50,
        meshCount: 43,
        screenMode: 'new'
      }
    ]
  })
  const res = new SilkScreenEngineStrategy().calculate(engineInput)
  ctx.sqlite.close()
  return res
}

describe('معاينة السلك سكرين — ثوابت الأرقام', () => {
  it('الهامش بيتحسب على مقياس النسبة × ١٠٠٠٠ (٨٣.٤٪ = 833755)', () => {
    const res = preview(500, 20)
    const profitEgp = fromMoneyInt(res.profitInt).toNumber()
    const sellingEgp = fromMoneyInt(res.sellingPriceInt).toNumber()

    // النسبة الحقيقية من الأرقام المرجعة
    const expectedPct = (profitEgp / sellingEgp) * 100

    // الشاشة بتعرض profitMarginPctInt ÷ 10000 — لازم يطلع نفس النسبة
    const displayedPct = res.profitMarginPctInt / 10000
    expect(displayedPct).toBeCloseTo(expectedPct, 2)

    // على المقياس الغلط (نسبة × ١٠٠٠٠) الرقم كان بيطلع 0.8٪ بدل ٨٣.٤٪
    expect(res.profitMarginPctInt).toBeGreaterThan(10000)
    expect(res.profitMarginPctInt).toBe(
      Math.round((res.profitInt / res.sellingPriceInt) * 100 * 10000)
    )
  })

  it('ROI (الربح ÷ التكلفة) بيطلع نسبة معقولة مش كسر', () => {
    const res = preview(500, 20)
    const profitEgp = fromMoneyInt(res.profitInt).toNumber()
    const costEgp = fromMoneyInt(res.estimatedCostInt).toNumber()
    const roiPct = (profitEgp / costEgp) * 100
    expect(roiPct).toBeGreaterThan(0)
    expect(roiPct).toBeLessThan(10000)
  })

  it('منحنى التكلفة بيرجع ٥ نقاط أو أكتر وبيترسم (مش نقطة واحدة)', () => {
    const res = preview(500, 20)
    expect(res.costCurve.length).toBeGreaterThanOrEqual(5)

    const qtys = res.costCurve.map((p) => p.qty)
    expect(qtys).toEqual([...qtys].sort((a, b) => a - b))
    expect(new Set(qtys).size).toBe(qtys.length)

    // التكلفة للقطعة بتنزل مع زيادة الكمية (الثابت بيتوزع)
    const first = res.costCurve[0]!.costPerGoodPieceInt
    const last = res.costCurve[res.costCurve.length - 1]!.costPerGoodPieceInt
    expect(last).toBeLessThan(first)

    for (const point of res.costCurve) {
      expect(point.qty).toBeGreaterThan(0)
      expect(point.costPerGoodPieceInt).toBeGreaterThan(0)
      expect(point.grossQty).toBeGreaterThanOrEqual(point.qty)
    }
  })

  it('التكلفة والبيع بيتحسبوا على الكمية المطلوبة، والقطع المطبوعة أكبر منها بالهالك', () => {
    const res = preview(500, 20)
    expect(res.goodQty).toBe(500)
    expect(res.grossQty).toBeGreaterThan(500)
    expect(res.sellingPriceInt).toBe(500 * 20 * 10000)
    expect(res.profitInt).toBe(res.sellingPriceInt - res.estimatedCostInt)
  })
})
