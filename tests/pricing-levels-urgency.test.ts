import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { runStartupMigrations, STARTUP_MIGRATIONS } from '@main/db/migrations'
import { listCostRecipes } from '@main/modules/costing/service'
import { buildPriceMatrix } from '@main/modules/costing/priceMatrix'
import { deletePriceLevel, listPriceLevels, savePriceLevel } from '@main/modules/costing/priceLevels'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  // الميجريشنات 006 و007 بتشتغل على قاعدة موجودة زي ما بتحصل عند المستخدم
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

describe('مستويات التسعير (حل 8)', () => {
  it('الميجريشن بيزرع مستويين بهامش صفر من غير ما يلمس العملاء', () => {
    const { ctx } = setup()
    const levels = listPriceLevels(ctx.sqlite)
    expect(levels.map((l) => l.code)).toEqual(['wholesale', 'retail'])
    expect(levels.every((l) => l.marginPct === 0)).toBe(true)
    expect(levels[0].isDefault).toBe(true)
    ctx.sqlite.close()
  })

  it('هامش المستوى بيحل محل الهامش المكتوب في الشاشة', () => {
    const { ctx, userId, recipeId } = setup()
    const level = savePriceLevel(ctx.sqlite, userId, { code: 'brand', nameAr: 'براند', marginPct: 40 })
    const view = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 10,
      priceLevelId: level.id,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 0
    })
    expect(view.appliedMarginPct).toBe(40)
    expect(view.rows[0]!.cells[0]!.marginPct).toBeCloseTo(40, 3)
    ctx.sqlite.close()
  })

  it('مينفعش تحذف مستوى مربوط بعملاء', () => {
    const { ctx, userId } = setup()
    const level = savePriceLevel(ctx.sqlite, userId, { code: 'factory', nameAr: 'مصنع', marginPct: 20 })
    ctx.sqlite
      .prepare(`INSERT INTO parties (party_role, code, name, created_at) VALUES ('customer', 'P-LEVEL-T', 'عميل تيست', ?)`)
      .run(new Date().toISOString())
    const party = ctx.sqlite.prepare(`SELECT id FROM parties ORDER BY id DESC LIMIT 1`).get() as { id: number }
    ctx.sqlite.prepare(`UPDATE parties SET price_level_id = ? WHERE id = ?`).run(level.id, party.id)
    expect(() => deletePriceLevel(ctx.sqlite, userId, level.id)).toThrow(/مربوط بعملاء/)
    ctx.sqlite.close()
  })
})

describe('مدة التسليم (حل 9)', () => {
  it('عادي = معامل ١، وسريع/عاجل بياخدوا المعامل من الإعدادات', () => {
    const { ctx, recipeId } = setup()
    const base = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 50,
      urgency: 'normal'
    })
    const fast = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 50,
      urgency: 'fast'
    })
    const urgent = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 50,
      urgency: 'urgent'
    })

    expect(base.priceFactor).toBe(1)
    expect(fast.priceFactor).toBeCloseTo(1.15, 6)
    expect(urgent.priceFactor).toBeCloseTo(1.3, 6)

    const basePrice = base.rows[0]!.cells[0]!.sellingPriceEgp
    // السعر بيتضرب في المعامل، والتكلفة ثابتة
    expect(fast.rows[0]!.cells[0]!.sellingPriceEgp).toBeCloseTo(basePrice * 1.15, 2)
    expect(urgent.rows[0]!.cells[0]!.sellingPriceEgp).toBeCloseTo(basePrice * 1.3, 2)
    expect(fast.rows[0]!.cells[0]!.costPerPieceEgp).toBeCloseTo(base.rows[0]!.cells[0]!.costPerPieceEgp, 4)
    // زيادة السعر بترفع الهامش الفعلي
    expect(fast.rows[0]!.cells[0]!.marginPct).toBeGreaterThan(base.rows[0]!.cells[0]!.marginPct)
    ctx.sqlite.close()
  })

  it('معامل السعر بيتقرا من الإعدادات مش من الكود', () => {
    const { ctx, recipeId } = setup()
    ctx.sqlite.prepare(`UPDATE app_settings SET value = '50' WHERE key = 'pricing_urgency_urgent_pct'`).run()
    const view = buildPriceMatrix(ctx.sqlite, {
      recipeId,
      marginPct: 30,
      quantities: [500],
      colorCounts: [1],
      setupPerColorEgp: 50,
      urgency: 'urgent'
    })
    expect(view.priceFactor).toBeCloseTo(1.5, 6)
    ctx.sqlite.close()
  })
})
