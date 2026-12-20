import { describe, it, expect } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import { updateSetting } from '@main/modules/settings/service'
import {
  getInventoryCostMethod,
  getItemLayerBalance,
  getLayerUnitCostInt
} from '@main/modules/inventory/costLayers'
import { toMoneyInt } from '@shared/money'

/**
 * FIFO كطريقة تقييم بديلة: توريدات بأسعار مختلفة، صرف بيستهلك الأقدم الأول،
 * مرتجع بيدخل بطبقة جديدة، والتحويل بين الطريقتين بيمشي من قيمة الدفاتر.
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_fifo', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const item = ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('FIFO-1', 'قماش FIFO', 'متر', 'fabric', 0, 0, 0, 0, ?)`
    )
    .run(nowIso)

  ctx.sqlite
    .prepare(`UPDATE app_settings SET value = 'true' WHERE key = 'allow_direct_issue_from_main'`)
    .run()

  return {
    sqlite: ctx.sqlite,
    userId: Number(u.lastInsertRowid),
    itemId: Number(item.lastInsertRowid)
  }
}

function setMethod(
  sqlite: ReturnType<typeof setup>['sqlite'],
  userId: number,
  method: 'weighted_avg' | 'fifo'
) {
  updateSetting(sqlite, userId, 'inventory_cost_method', method)
}

function receive(
  sqlite: ReturnType<typeof setup>['sqlite'],
  userId: number,
  itemId: number,
  qty: number,
  unitCost: number
) {
  return executeInventoryOperation(sqlite, userId, 'admin', {
    operation: 'purchase_receipt',
    itemId,
    locationCode: 'MAIN',
    ownerType: 'own',
    qty,
    unitCost,
    deliveryNoteNo: '',
    reason: '',
    colorLot: '',
    paymentMethod: 'cash'
  })
}

function issue(
  sqlite: ReturnType<typeof setup>['sqlite'],
  userId: number,
  itemId: number,
  qty: number
) {
  return executeInventoryOperation(sqlite, userId, 'admin', {
    operation: 'issue_to_order',
    itemId,
    locationCode: 'MAIN',
    ownerType: 'own',
    qty,
    unitCost: 0,
    deliveryNoteNo: '',
    reason: '',
    colorLot: '',
    paymentMethod: 'credit'
  })
}

describe('تقييم المخزون FIFO', () => {
  it('الافتراضي متوسط مرجح، والتحويل لـFIFO بيتبني من قيمة الدفاتر', () => {
    const { sqlite, userId, itemId } = setup()
    expect(getInventoryCostMethod(sqlite)).toBe('weighted_avg')

    receive(sqlite, userId, itemId, 10, 5)
    const before = getItemLayerBalance(sqlite, itemId)
    expect(before.qtyInt).toBe(0) // مفيش طبقات في وضع المتوسط

    setMethod(sqlite, userId, 'fifo')
    expect(getInventoryCostMethod(sqlite)).toBe('fifo')
    const opening = getItemLayerBalance(sqlite, itemId)
    expect(opening.qtyInt).toBe(10 * 1000)
    expect(opening.valueInt).toBe(toMoneyInt(50))
  })

  it('الصرف بياخد من أقدم طبقة الأول، والقيمة المتبقية بسعر الطبقات', () => {
    const { sqlite, userId, itemId } = setup()
    setMethod(sqlite, userId, 'fifo')

    receive(sqlite, userId, itemId, 100, 10)
    receive(sqlite, userId, itemId, 100, 20)

    const out = issue(sqlite, userId, itemId, 150)
    // 100 × 10 + 50 × 20 = 2000
    expect(out.unitCostInt).toBe(toMoneyInt(2000 / 150))

    const remaining = getItemLayerBalance(sqlite, itemId)
    expect(remaining.qtyInt).toBe(50 * 1000)
    expect(remaining.valueInt).toBe(toMoneyInt(1000))
    expect(getLayerUnitCostInt(sqlite, itemId, 0)).toBe(toMoneyInt(20))

    const journal = sqlite
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_int), 0) AS debitInt
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.code = '1310' AND je.reference_type = 'stock_movement'`
      )
      .get() as { debitInt: number }
    expect(journal.debitInt).toBe(toMoneyInt(2000))
  })

  it('المرتجع من التشغيل بيدخل بطبقة جديدة ويرجّع الكمية للتقييم', () => {
    const { sqlite, userId, itemId } = setup()
    setMethod(sqlite, userId, 'fifo')
    receive(sqlite, userId, itemId, 20, 10)
    issue(sqlite, userId, itemId, 5)

    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'return_from_order',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 2,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const balance = getItemLayerBalance(sqlite, itemId)
    expect(balance.qtyInt).toBe(17 * 1000)
    expect(balance.valueInt).toBe(toMoneyInt(170))
  })

  it('وضع المتوسط المرجح بيفضل زي ما هو لو الطريقة متغيّرتش', () => {
    const { sqlite, userId, itemId } = setup()
    receive(sqlite, userId, itemId, 100, 10)
    receive(sqlite, userId, itemId, 100, 20)

    const item = sqlite
      .prepare(`SELECT avg_cost_int AS avgCostInt FROM items WHERE id = ?`)
      .get(itemId) as { avgCostInt: number }
    expect(item.avgCostInt).toBe(toMoneyInt(15))

    const out = issue(sqlite, userId, itemId, 10)
    expect(out.unitCostInt).toBe(toMoneyInt(15))
    expect(getItemLayerBalance(sqlite, itemId).qtyInt).toBe(0)
  })
})
