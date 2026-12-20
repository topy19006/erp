import { describe, expect, it } from 'vitest'
import {
  computeOperationsCost,
  computeRecipeRunCost,
  type RecipeOperationInput
} from '@shared/recipeOperations'

const print = (minutes: number, scope: 'per_piece' | 'per_order', rate = 15.4327): RecipeOperationInput => ({
  name: 'طباعة',
  hourlyRateEgp: rate,
  minutes,
  scope
})

describe('تكلفة عمليات الوصفة', () => {
  it('عملية لكل قطعة = دقائق × (سعر الساعة ÷ 60)', () => {
    // 0.33 دقيقة × (15.4327 ÷ 60) = 0.08488
    const res = computeOperationsCost([print(0.33, 'per_piece')], 500)
    expect(res.perPieceEgp).toBe(0.0849)
    expect(res.totalPerPieceEgp).toBe(0.0849)
  })

  it('عملية لكل أمر بتتقسم على الكمية', () => {
    // تجهيز 12 دقيقة × (15.4327 ÷ 60) = 3.08654 ÷ 500 = 0.0062
    const res = computeOperationsCost([print(12, 'per_order')], 500)
    expect(res.perOrderEgp).toBe(3.0865)
    expect(res.perOrderSharePerPieceEgp).toBe(0.0062)
  })

  it('نفس التجهيز على كمية أكبر بيبقى أرخص للقطعة', () => {
    const small = computeOperationsCost([print(12, 'per_order')], 200)
    const big = computeOperationsCost([print(12, 'per_order')], 1000)
    expect(small.perOrderEgp).toBe(big.perOrderEgp)
    expect(big.perOrderSharePerPieceEgp).toBeLessThan(small.perOrderSharePerPieceEgp)
  })

  it('يجمع عمليات القطعة وعمليات الأمر في رقم واحد', () => {
    const res = computeOperationsCost(
      [print(0.33, 'per_piece'), print(12, 'per_order')],
      500
    )
    expect(res.perPieceEgp).toBe(0.0849)
    expect(res.perOrderSharePerPieceEgp).toBe(0.0062)
    expect(res.totalPerPieceEgp).toBe(0.0911)
    expect(res.lines).toHaveLength(2)
  })

  it('كل سطر فيه معادلته المكتوبة', () => {
    const res = computeOperationsCost([print(12, 'per_order')], 500)
    expect(res.lines[0]!.formula).toBe('12 دقيقة × (15.4327 ÷ 60)')
  })

  it('وصفة من غير عمليات = صفر مش خطأ', () => {
    const res = computeOperationsCost([], 500)
    expect(res.totalPerPieceEgp).toBe(0)
    expect(res.lines).toHaveLength(0)
  })

  it('يرفض كمية صفر لما فيه عمليات', () => {
    expect(() => computeOperationsCost([print(1, 'per_piece')], 0)).toThrow(/الكمية/)
  })

  it('يرفض دقائق أو سعر سالب', () => {
    expect(() =>
      computeOperationsCost([{ name: 'كبس', hourlyRateEgp: 10, minutes: -1, scope: 'per_piece' }], 10)
    ).toThrow(/كبس/)
    expect(() =>
      computeOperationsCost([{ name: 'كبس', hourlyRateEgp: -5, minutes: 1, scope: 'per_piece' }], 10)
    ).toThrow(/كبس/)
  })

  it('العمليات بتتحسب بسعر مركزها هي، مش بسعر واحد للورشة', () => {
    const res = computeOperationsCost(
      [
        { name: 'طباعة', hourlyRateEgp: 15.4327, minutes: 60, scope: 'per_piece' },
        { name: 'كبس', hourlyRateEgp: 24.1346, minutes: 60, scope: 'per_piece' }
      ],
      100
    )
    expect(res.perPieceEgp).toBe(39.5673)
  })
})

describe('عمليات الوصفة في قاعدة البيانات', () => {
  it('الجدول موجود والميجريشن 004 بيضيف العمود والجدول بأمان', async () => {
    const { ensureSchemaAndIndexes, openDatabase } = await import('@main/db/client')
    const { STARTUP_MIGRATIONS } = await import('@main/db/migrations')
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)

    const migration = STARTUP_MIGRATIONS.find((m) => m.id === '004_recipe_operations')
    expect(migration?.apply).toBeTruthy()
    migration!.apply!(ctx.sqlite)
    migration!.apply!(ctx.sqlite)

    const cols = ctx.sqlite.prepare('PRAGMA table_info(cost_recipes)').all() as Array<{ name: string }>
    expect(cols.some((c) => c.name === 'work_center_id')).toBe(true)
    const tables = ctx.sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='recipe_operations'`)
      .all() as Array<{ name: string }>
    expect(tables).toHaveLength(1)
  })
})

describe('منع الحساب المزدوج', () => {
  const centerOp = (minutes: number): RecipeOperationInput => ({
    name: 'طباعة',
    workCenterId: 1,
    hourlyRateEgp: 15.4327,
    minutes,
    scope: 'per_piece'
  })

  it('أمر على مركز فيه عمالة ومستهلكات جواه: التكلفة محسوبة مرة واحدة بس', () => {
    const res = computeRecipeRunCost({ operations: [centerOp(6)], qty: 500 })
    expect(res.totalPerPieceEgp).toBe(1.5433)
    expect(res.manualLaborPerPieceEgp).toBe(0)
    expect(res.separateConsumablesPerPieceEgp).toBe(0)
  })

  it('يرفض إضافة عمالة منفصلة لما فيه عملية على مركز', () => {
    expect(() =>
      computeRecipeRunCost({
        operations: [centerOp(6)],
        qty: 500,
        manualLaborMinutesPerPiece: 2,
        manualLaborRatePerHourEgp: 40
      })
    ).toThrow(/العمالة محسوبة مرتين/)
  })

  it('يرفض إضافة مستهلكات منفصلة لما فيه عملية على مركز', () => {
    expect(() =>
      computeRecipeRunCost({ operations: [centerOp(6)], qty: 500, separateConsumablesEgp: 0.5 })
    ).toThrow(/المستهلكات محسوبة مرتين/)
  })

  it('لو مفيش مراكز (شغل خارجي)، العمالة والمستهلكات المنفصلة بتتحسب عادي', () => {
    const res = computeRecipeRunCost({
      operations: [{ name: 'تشطيب خارجي', hourlyRateEgp: 40, minutes: 3, scope: 'per_piece' }],
      qty: 100,
      manualLaborMinutesPerPiece: 2,
      manualLaborRatePerHourEgp: 30,
      separateConsumablesEgp: 0.25
    })
    expect(res.totalPerPieceEgp).toBe(3.25)
  })
})
