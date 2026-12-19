import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  computeCost,
  listCostMaterials,
  listCostRecipes,
  saveCostMaterial
} from '@main/modules/costing/service'
import { buildPriceMatrix } from '@main/modules/costing/priceMatrix'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const recipe = listCostRecipes(ctx.sqlite, 'silk_screen').find((r) => r.isDefault)!
  return { ctx, userId: user.id, recipeId: recipe.id }
}

describe('مصفوفة السعر مبنية على محرك التكلفة', () => {
  it('تكلفة القطعة المتغيرة جاية من الوصفة مش مكتوبة في الشاشة', () => {
    const { ctx, userId, recipeId } = setup()
    const ink = listCostMaterials(ctx.sqlite, 'silk_screen').find((m) => m.nameAr === 'حبر بلاستيزول')!
    saveCostMaterial(ctx.sqlite, userId, { ...ink, unitPriceEgp: 500 })

    const cost = computeCost(ctx.sqlite, { recipeId, qty: 500 })
    const view = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 50
    })

    expect(view.perPieceCostEgp).toBeCloseTo(cost.variableCostPerPieceEgp, 4)
    expect(view.fixedPerOrderEgp).toBeCloseTo(
      cost.materialPerOrderEgp + cost.wastePerOrderEgp + cost.overheadPerOrderEgp,
      4
    )
    // الحبر ٥٠٠ ج/كجم × ٤ جم = ٢ ج للقطعة، فلازم يبان داخل في تكلفة القطعة
    expect(view.perPieceCostEgp).toBeGreaterThanOrEqual(2)
    ctx.sqlite.close()
  })

  it('خلية المصفوفة = (متغيرة + (ثابت + ألوان × تجهيز اللون) ÷ الكمية) ÷ (١ − الهامش)', () => {
    const { ctx, recipeId } = setup()
    const view = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [200, 500],
      colorCounts: [1, 2],
      setupPerColorEgp: 50
    })

    for (const row of view.rows) {
      for (const cell of row.cells) {
        const expectedCost =
          view.perPieceCostEgp + (view.fixedPerOrderEgp + row.colorCount * 50) / cell.qty
        expect(cell.costPerPieceEgp).toBeCloseTo(expectedCost, 3)
        expect(cell.sellingPriceEgp).toBeCloseTo(expectedCost / 0.7, 3)
        expect(cell.orderRevenueEgp).toBeCloseTo(cell.sellingPriceEgp * cell.qty, 1)
        expect(cell.marginPct).toBeCloseTo(30, 3)
      }
    }
    // الكمية الأكبر أرخص للقطعة عند نفس عدد الألوان
    const row = view.rows.find((r) => r.colorCount === 2)!
    const bigQty = row.cells.find((c) => c.qty === 500)!
    const smallQty = row.cells.find((c) => c.qty === 200)!
    expect(bigQty.costPerPieceEgp).toBeLessThan(smallQty.costPerPieceEgp)
    ctx.sqlite.close()
  })

  it('تفصيل تكلفة القطعة بيتجمع على الإجمالي بالظبط', () => {
    const { ctx, recipeId } = setup()
    const view = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 50
    })
    const b = view.perPieceBreakdown
    const sum = b.materialsEgp + b.laborEgp + b.wasteEgp + b.overheadEgp + b.operationsEgp
    expect(sum).toBeCloseTo(view.perPieceCostEgp, 3)
    const o = view.perOrderBreakdown
    const orderSum = o.materialsEgp + o.wasteEgp + o.overheadEgp + o.operationsEgp
    expect(orderSum).toBeCloseTo(view.fixedPerOrderEgp, 3)
    ctx.sqlite.close()
  })

  it('بيعلّم الخلية اللي تحت الحد ويحذّر لو تجهيز اللون صفر', () => {
    const { ctx, recipeId } = setup()
    const view = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 10,
      quantities: [500],
      colorCounts: [2],
      setupPerColorEgp: 0,
      minMarginPct: 20
    })
    expect(view.rows[0]!.cells[0]!.belowFloor).toBe(true)
    expect(view.warnings.length).toBe(1)
    ctx.sqlite.close()
  })
})
