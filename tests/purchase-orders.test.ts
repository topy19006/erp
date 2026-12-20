import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  createAndInspectReceipt,
  createManualPurchaseOrder,
  listPurchaseOrders,
  postReceipt
} from '@main/modules/inventory/inv2'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

function firstItem(ctx: ReturnType<typeof setup>) {
  return ctx.sqlite
    .prepare(`SELECT id, unit FROM items WHERE deleted_at IS NULL ORDER BY id LIMIT 1`)
    .get() as { id: number; unit: string }
}

describe('أمر الشراء: من الإنشاء للاستلام', () => {
  it('بيبدأ مسودة، والاعتماد بيغيّر الحالة', () => {
    const ctx = setup()
    const item = firstItem(ctx)
    const po = createManualPurchaseOrder(ctx.sqlite, 1, {
      itemId: item.id,
      orderedQtyBase: 100,
      unitPriceEgp: 50,
      expectedDate: '2026-12-31',
      notes: 'توريد أول'
    })
    let row = listPurchaseOrders(ctx.sqlite, 'admin').find((r) => r.id === po.id)!
    expect(row.status).toBe('draft')
    expect(row.orderedQty).toBe(100)
    expect(row.unitPriceInt).toBe(500000) // ×10000
    expect(row.totalValueEgp).toBe(5000)

    approvePurchaseOrder(ctx.sqlite, 1, po.id)
    row = listPurchaseOrders(ctx.sqlite, 'admin').find((r) => r.id === po.id)!
    expect(row.status).toBe('approved')
    expect(row.approvedAt).not.toBe('')
  })

  it('الاستلام الجزئي بيدخل المخزن ويحوّل الحالة لاستلام جزئي', () => {
    const ctx = setup()
    const item = firstItem(ctx)
    const po = createManualPurchaseOrder(ctx.sqlite, 1, { itemId: item.id, orderedQtyBase: 100, unitPriceEgp: 10 })
    approvePurchaseOrder(ctx.sqlite, 1, po.id)

    const receipt = createAndInspectReceipt(ctx.sqlite, 1, {
      supplierId: null,
      poId: po.id,
      ownerType: 'own',
      lines: [
        {
          itemId: item.id,
          unitName: item.unit,
          factorToBase: 1,
          receivedQty: 40,
          acceptedQty: 40,
          rejectedQty: 0,
          unitPriceEgp: 10
        }
      ]
    })
    postReceipt(ctx.sqlite, 1, Number((receipt as { receiptId: number }).receiptId))

    const row = listPurchaseOrders(ctx.sqlite, 'admin').find((r) => r.id === po.id)!
    expect(row.receivedQty).toBe(40)
    expect(row.remainingQty).toBe(60)
    expect(row.status).toBe('partially_received')
  })

  it('الاستلام الكامل بيقفل الأمر', () => {
    const ctx = setup()
    const item = firstItem(ctx)
    const po = createManualPurchaseOrder(ctx.sqlite, 1, { itemId: item.id, orderedQtyBase: 25 })
    approvePurchaseOrder(ctx.sqlite, 1, po.id)
    const receipt = createAndInspectReceipt(ctx.sqlite, 1, {
      supplierId: null,
      poId: po.id,
      ownerType: 'own',
      lines: [
        {
          itemId: item.id,
          unitName: item.unit,
          factorToBase: 1,
          receivedQty: 25,
          acceptedQty: 25,
          rejectedQty: 0,
          unitPriceEgp: 0
        }
      ]
    })
    postReceipt(ctx.sqlite, 1, Number((receipt as { receiptId: number }).receiptId))
    expect(listPurchaseOrders(ctx.sqlite, 'admin').find((r) => r.id === po.id)!.status).toBe('received')
  })

  it('الإلغاء ممنوع بعد الاستلام', () => {
    const ctx = setup()
    const item = firstItem(ctx)
    const po = createManualPurchaseOrder(ctx.sqlite, 1, { itemId: item.id, orderedQtyBase: 10 })
    approvePurchaseOrder(ctx.sqlite, 1, po.id)
    const receipt = createAndInspectReceipt(ctx.sqlite, 1, {
      supplierId: null,
      poId: po.id,
      ownerType: 'own',
      lines: [
        {
          itemId: item.id,
          unitName: item.unit,
          factorToBase: 1,
          receivedQty: 5,
          acceptedQty: 5,
          rejectedQty: 0,
          unitPriceEgp: 0
        }
      ]
    })
    postReceipt(ctx.sqlite, 1, Number((receipt as { receiptId: number }).receiptId))
    expect(() => cancelPurchaseOrder(ctx.sqlite, 1, po.id)).toThrow('مرتجع مورد')
  })
})
