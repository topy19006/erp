import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { saveWorkCenter } from '@main/modules/workCenters/service'
import { saveCostRecipe } from '@main/modules/costing/service'
import { listRecipeOperations, saveRecipeOperation } from '@main/modules/costing/recipeOperations'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const userId = user.id

  // مركز بـ١٦٬٠٥٠ ج شهريًا و١٬٠٤٠ ساعة = ١٥٫٤٣٢٧ ج/ساعة (نفس رقم بطاقة المركز)
  const silk = saveWorkCenter(ctx.sqlite, userId, {
    code: 'WC-T1',
    name: 'مكبس سلك سكرين',
    department: 'silk_screen',
    monthlyDirectLaborEgp: 8000,
    monthlyDepreciationEgp: 1850,
    monthlyMaintenanceEgp: 900,
    monthlyConsumablesEgp: 300,
    monthlySpaceEgp: 5000,
    billableHoursPerMonth: 1040
  })
  const heat = saveWorkCenter(ctx.sqlite, userId, {
    code: 'WC-T2',
    name: 'كبس حراري',
    department: 'silk_screen',
    monthlyDirectLaborEgp: 0,
    monthlyDepreciationEgp: 0,
    monthlyMaintenanceEgp: 0,
    monthlyConsumablesEgp: 0,
    monthlySpaceEgp: 2413,
    billableHoursPerMonth: 100
  })
  expect(silk.hourlyRateEgp).toBeCloseTo(15.4327, 4)
  expect(heat.hourlyRateEgp).toBeCloseTo(24.13, 2)

  const recipe = saveCostRecipe(ctx.sqlite, userId, {
    department: 'silk_screen',
    nameAr: 'وصفة تيست',
    nameEn: 'test recipe',
    laborMinutesPerPiece: 0,
    laborRatePerHourEgp: 0,
    wastePct: 0,
    overheadPerPieceEgp: 0,
    overheadPerOrderEgp: 0,
    marginPct: 30,
    manualSellingPriceEgp: null,
    isDefault: false,
    note: '',
    lines: []
  })

  saveRecipeOperation(ctx.sqlite, userId, {
    recipeId: recipe.id,
    name: 'طباعة',
    workCenterId: silk.id,
    minutesPerPiece: 0.33,
    minutesPerOrder: 12
  })
  saveRecipeOperation(ctx.sqlite, userId, {
    recipeId: recipe.id,
    name: 'كبس حراري',
    workCenterId: heat.id,
    minutesPerPiece: 0.5,
    minutesPerOrder: 0
  })

  return { ctx, recipeId: recipe.id }
}

describe('تكلفة العملية بتتغير مع الكمية', () => {
  it('تكلفة العملية للأمر = ((دقائق/قطعة × الكمية) + دقائق/أمر) ÷ ٦٠ × سعر الساعة', () => {
    const { ctx, recipeId } = setup()
    const view = listRecipeOperations(ctx.sqlite, recipeId, 500)
    const print = view.lines.find((l) => l.name === 'طباعة')!

    // ((0.33 × 500) + 12) ÷ 60 × 15.4327 = 45.5265
    expect(print.orderCostEgp).toBeCloseTo(45.5265, 3)
    // نصيب القطعة = 45.5265 ÷ 500 = 0.0911
    expect(print.costPerPieceEgp).toBeCloseTo(0.0911, 4)
    // والاتنين متسقين: نصيب القطعة × الكمية = تكلفة الأمر
    expect(print.costPerPieceEgp * 500).toBeCloseTo(print.orderCostEgp, 1)
    ctx.sqlite.close()
  })

  it('نفس العملية على ١٠٠ و٥٠٠ و١٠٠٠: تكلفة الأمر تزيد، ونصيب القطعة يقل', () => {
    const { ctx, recipeId } = setup()
    const at = (qty: number) => listRecipeOperations(ctx.sqlite, recipeId, qty).lines.find((l) => l.name === 'طباعة')!

    const at100 = at(100)
    const at500 = at(500)
    const at1000 = at(1000)

    // ((0.33 × 100) + 12) ÷ 60 × 15.4327 = 11.5745
    expect(at100.orderCostEgp).toBeCloseTo(11.5745, 3)
    // ((0.33 × 1000) + 12) ÷ 60 × 15.4327 = 87.9664
    expect(at1000.orderCostEgp).toBeCloseTo(87.9664, 3)
    expect(at100.orderCostEgp).toBeLessThan(at500.orderCostEgp)
    expect(at500.orderCostEgp).toBeLessThan(at1000.orderCostEgp)
    expect(at1000.costPerPieceEgp).toBeLessThan(at100.costPerPieceEgp)
    ctx.sqlite.close()
  })

  it('عملية لكل قطعة بس (بدون زمن أمر): ٠٫٥ دقيقة على ٢٤٫١٣ ج/ساعة عند ٥٠٠ = ١٠٠٫٥٤ ج للأمر', () => {
    const { ctx, recipeId } = setup()
    const view = listRecipeOperations(ctx.sqlite, recipeId, 500)
    const heat = view.lines.find((l) => l.name === 'كبس حراري')!
    expect(heat.orderCostEgp).toBeCloseTo(100.5417, 3)
    expect(heat.costPerPieceEgp).toBeCloseTo(0.2011, 4)
    // الإجمالي = مجموع نصيب القطعة لكل العمليات
    const sum = view.lines.reduce((total, line) => total + line.costPerPieceEgp, 0)
    expect(view.totalPerPieceEgp).toBeCloseTo(sum, 3)
    ctx.sqlite.close()
  })
})
