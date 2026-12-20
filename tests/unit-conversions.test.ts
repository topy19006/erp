import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import { computeCost, listCostMaterials, listCostRecipes, saveCostMaterial } from '@main/modules/costing/service'
import {
  deleteUnitConversion,
  listMissingConversions,
  listUnitConversions,
  saveUnitConversion
} from '@main/modules/costing/units'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const tx = ctx.sqlite.transaction(() => {
    for (const m of STARTUP_MIGRATIONS) {
      if (m.sql) ctx.sqlite.exec(m.sql)
      if (m.apply) m.apply(ctx.sqlite)
    }
  })
  tx()
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const recipe = listCostRecipes(ctx.sqlite, 'silk_screen').find((r) => r.isDefault)!
  return { ctx, userId: user.id, recipeId: recipe.id }
}

describe('وحدات القياس والتحويل (حل 17)', () => {
  it('المعاملات مزروعة بنفس قيم الكود القديم', () => {
    const { ctx } = setup()
    const rows = listUnitConversions(ctx.sqlite)
    const kgToG = rows.find((r) => r.materialUnit === 'kg' && r.recipeUnit === 'g')!
    expect(kgToG.factor).toBeCloseTo(0.001, 9)
    // ١ كجم = ١٠٠٠ جم
    expect(kgToG.preview).toContain('1000')
    const m2ToCm2 = rows.find((r) => r.materialUnit === 'm2' && r.recipeUnit === 'cm2')!
    expect(m2ToCm2.factor).toBeCloseTo(0.0001, 9)
    ctx.sqlite.close()
  })

  it('الحبر ٤ جم على كيلو بـ٥٠٠ ج = ٢ ج للقطعة، وتغيير المعامل بيغيّر التكلفة', () => {
    const { ctx, userId, recipeId } = setup()
    const ink = listCostMaterials(ctx.sqlite, 'silk_screen').find((m) => m.nameAr === 'حبر بلاستيزول')!
    saveCostMaterial(ctx.sqlite, userId, { ...ink, unitPriceEgp: 500 })

    const before = computeCost(ctx.sqlite, { recipeId, qty: 100 })
    const inkLineBefore = before.lines.find((l) => l.materialId === ink.id)!
    expect(inkLineBefore.costEgp).toBeCloseTo(2, 2)

    // لو المعامل بقه ٠٫٠٠٢ (١ جم = ٢ جرام شراء) التكلفة تتضاعف
    saveUnitConversion(ctx.sqlite, userId, { materialUnit: 'kg', recipeUnit: 'g', factor: 0.002 })
    const after = computeCost(ctx.sqlite, { recipeId, qty: 100 })
    const inkLineAfter = after.lines.find((l) => l.materialId === ink.id)!
    expect(inkLineAfter.costEgp).toBeCloseTo(4, 2)
    ctx.sqlite.close()
  })

  it('المعامل لازم يكون أكبر من صفر، والحذف بيرجع التركيبة للناقص', () => {
    const { ctx, userId } = setup()
    expect(() =>
      saveUnitConversion(ctx.sqlite, userId, { materialUnit: 'kg', recipeUnit: 'g', factor: 0 })
    ).toThrow(/أكبر من صفر/)

    const row = listUnitConversions(ctx.sqlite).find((r) => r.materialUnit === 'kg' && r.recipeUnit === 'g')!
    deleteUnitConversion(ctx.sqlite, userId, row.id)
    const missing = listMissingConversions(ctx.sqlite)
    expect(missing.some((m) => m.materialUnit === 'kg' && m.recipeUnit === 'g')).toBe(true)
    ctx.sqlite.close()
  })
})
