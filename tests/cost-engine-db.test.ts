import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts, createAndIssueInvoice } from '@main/modules/accounting/service'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import {
  captureOrderCostSnapshot,
  computeCost,
  getCostSnapshot,
  listCostMaterials,
  listCostRecipes,
  saveCostMaterial
} from '@main/modules/costing/service'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  const ink = ctx.sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
  return { ctx, userId: user.id, customerId: customer.id, inkTypeId: ink.id }
}

function createOrder(
  setupData: ReturnType<typeof setup>,
  sellingPricePerPiece: number,
  qty = 120
) {
  return createSilkOrderV2(setupData.ctx.sqlite, setupData.userId, 'admin', {
    sourceType: 'direct',
    customerId: setupData.customerId,
    productName: 'تيشيرت',
    designName: 'شعار',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-15',
    dueDate: '2026-12-20',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece,
    approveImmediately: true,
    matrix: [
      { size: 'L', garmentColor: 'أبيض', qty, blanksSource: 'customer', blankItemId: null }
    ],
    colors: [
      {
        colorName: 'أسود',
        isUnderbase: false,
        inkTypeId: setupData.inkTypeId,
        meshCount: 55,
        areaCm2: 300,
        coveragePct: 60,
        screenMode: 'new'
      }
    ]
  } as never)
}

describe('كتالوج التكلفة في القاعدة', () => {
  it('يبذر خامات ووصفة افتراضية لكل قسم', () => {
    const { ctx } = setup()
    for (const department of ['silk_screen', 'dtf', 'lc', 'sewing'] as const) {
      expect(listCostMaterials(ctx.sqlite, department).length).toBeGreaterThan(0)
      expect(listCostRecipes(ctx.sqlite, department).length).toBeGreaterThan(0)
    }
    ctx.sqlite.close()
  })

  it('تغيير سعر كيلو الحبر يغيّر تكلفة القطعة فورًا', () => {
    const { ctx } = setup()
    const ink = listCostMaterials(ctx.sqlite, 'silk_screen').find((m) => m.nameAr === 'حبر بلاستيزول')!
    const recipe = listCostRecipes(ctx.sqlite, 'silk_screen').find((r) => r.isDefault)!
    const before = computeCost(ctx.sqlite, { recipeId: recipe.id, qty: 100 })

    saveCostMaterial(ctx.sqlite, 1, { ...ink, unitPriceEgp: 420 })
    const after = computeCost(ctx.sqlite, { recipeId: recipe.id, qty: 100 })

    // ٤ جرام للقطعة: زيادة ١٠٠ ج في الكيلو = ٠٫٤٠ ج للقطعة
    expect(after.materialPerPieceEgp - before.materialPerPieceEgp).toBeCloseTo(0.4, 2)
    ctx.sqlite.close()
  })

  it('١ كجم حبر بـ٥٠٠ ج والقطعة ٤ جرام = ٢ ج للقطعة في محرك القاعدة', () => {
    const { ctx } = setup()
    const ink = listCostMaterials(ctx.sqlite, 'silk_screen').find((m) => m.nameAr === 'حبر بلاستيزول')!
    saveCostMaterial(ctx.sqlite, 1, { ...ink, unitPriceEgp: 500 })
    const recipe = listCostRecipes(ctx.sqlite, 'silk_screen').find((r) => r.isDefault)!
    const line = recipe.lines.find((l) => l.materialId === ink.id)!
    expect(line.qty).toBe(4)
    expect(line.unit).toBe('g')
    const res = computeCost(ctx.sqlite, { recipeId: recipe.id, qty: 120 })
    const inkLine = res.lines.find((l) => l.materialId === ink.id)!
    expect(inkLine.costEgp).toBe(2)
    ctx.sqlite.close()
  })
})

describe('النسخة المجمّدة (snapshot)', () => {
  it('تتكتب وقت إنشاء الأمر ولا تتغير لما سعر الخامة يتغير', () => {
    const data = setup()
    const order = createOrder(data, 95, 120)
    const snapshot = getCostSnapshot(data.ctx.sqlite, 'order', order.id)
    expect(snapshot).not.toBeNull()
    expect(snapshot!.qty).toBe(120)
    expect(snapshot!.totalSellingEgp).toBeCloseTo(11400, 2)
    const frozenUnitCost = snapshot!.unitCostEgp

    // تغيير سعر الحبر بعد الأمر
    const ink = listCostMaterials(data.ctx.sqlite, 'silk_screen').find((m) => m.nameAr === 'حبر بلاستيزول')!
    saveCostMaterial(data.ctx.sqlite, data.userId, { ...ink, unitPriceEgp: 900 })

    const still = getCostSnapshot(data.ctx.sqlite, 'order', order.id)!
    expect(still.unitCostEgp).toBe(frozenUnitCost)

    // أمر جديد بنفس الكمية بياخد السعر الجديد
    const fresh = createOrder(data, 95, 120)
    const freshSnapshot = getCostSnapshot(data.ctx.sqlite, 'order', fresh.id)!
    expect(freshSnapshot.unitCostEgp).toBeGreaterThan(frozenUnitCost)
    data.ctx.sqlite.close()
  })

  it('الفاتورة بتاخد نسخة مجمّدة من الأمر من غير ما تتأثر بتغيير الأسعار بعدها', () => {
    const data = setup()
    const order = createOrder(data, 95, 120)
    const orderSnapshot = getCostSnapshot(data.ctx.sqlite, 'order', order.id)!
    const invoice = createAndIssueInvoice(data.ctx.sqlite, data.userId, {
      customerId: data.customerId,
      productionOrderId: order.id,
      totalAmount: 11400,
      vatRate: 14,
      dueDate: '2026-12-25'
    })
    const invoiceSnapshot = getCostSnapshot(data.ctx.sqlite, 'invoice', invoice.id)
    expect(invoiceSnapshot).not.toBeNull()
    expect(invoiceSnapshot!.totalCostEgp).toBeCloseTo(orderSnapshot.totalCostEgp, 2)
    expect(invoiceSnapshot!.unitCostEgp).toBeCloseTo(orderSnapshot.unitCostEgp, 2)

    const ink = listCostMaterials(data.ctx.sqlite, 'silk_screen').find((m) => m.nameAr === 'حبر بلاستيزول')!
    saveCostMaterial(data.ctx.sqlite, data.userId, { ...ink, unitPriceEgp: 1200 })
    const after = getCostSnapshot(data.ctx.sqlite, 'invoice', invoice.id)!
    expect(after.totalCostEgp).toBeCloseTo(invoiceSnapshot!.totalCostEgp, 2)
    data.ctx.sqlite.close()
  })

  it('الفاتورة بتحفظ أرقام صحيحة بالقرش: ١٢٠ × ٩٥ = ١١٬٤٠٠ وضريبة ١٤٪ = ١٢٬٩٩٦', () => {
    const data = setup()
    const order = createOrder(data, 95, 120)
    const invoice = createAndIssueInvoice(data.ctx.sqlite, data.userId, {
      customerId: data.customerId,
      productionOrderId: order.id,
      totalAmount: 11400,
      vatRate: 14,
      dueDate: '2026-12-25'
    })
    expect(invoice.totalAmountInt).toBe(129_960_000)
    expect(invoice.subtotalAmountInt).toBe(114_000_000)
    expect(invoice.vatAmountInt).toBe(15_960_000)
    data.ctx.sqlite.close()
  })

  it('نسخة الأمر بتتحفظ مرة واحدة ومش بتتكتب تاني', () => {
    const data = setup()
    const order = createOrder(data, 95, 120)
    const first = getCostSnapshot(data.ctx.sqlite, 'order', order.id)!
    captureOrderCostSnapshot(data.ctx.sqlite, order.id, data.userId)
    const second = getCostSnapshot(data.ctx.sqlite, 'order', order.id)!
    expect(second.id).toBe(first.id)
    data.ctx.sqlite.close()
  })
})
