import { describe, it, expect } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { executeInventoryOperation, listStockMovements } from '@main/modules/inventory/service'

/**
 * عمود «بواسطة» في سجل حركات المخزن:
 * الحركة لازم تتسجل باسم المستخدم اللي عملها، والحركات القديمة اللي اتسجلت
 * قبل ما العمود يتضاف اسمها موجود في audit_log فلازم يترجع منها.
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('storekeeper_user', 'hash', 'أمين المخزن', 'admin', 0, ?)`
    )
    .run(nowIso)
  const i = ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('SM-1', 'قماش حركة', 'متر', 'fabric', 0, 0, 0, 0, ?)`
    )
    .run(nowIso)

  return {
    sqlite: ctx.sqlite,
    userId: Number(u.lastInsertRowid),
    itemId: Number(i.lastInsertRowid)
  }
}

describe('بواسطة في سجل حركات المخزن', () => {
  it('١) الحركة الجديدة بتتسجل باسم المستخدم وبترجع في السجل', () => {
    const { sqlite, userId, itemId } = setup()

    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 10,
      unitCost: 25,
      deliveryNoteNo: 'DN-1',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const raw = sqlite
      .prepare(`SELECT created_by_user_id AS byId FROM stock_movements ORDER BY id DESC LIMIT 1`)
      .get() as { byId: number | null }
    expect(raw.byId).toBe(userId)

    const rows = listStockMovements(sqlite, 'admin')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.createdByName).toBe('أمين المخزن')
  })

  it('٢) الحركة القديمة (من غير مستخدم) اسمها بيترجع من سجل التدقيق', () => {
    const { sqlite, userId, itemId } = setup()
    const nowIso = new Date().toISOString()

    const info = sqlite
      .prepare(
        `INSERT INTO stock_movements (item_id, movement_type, qty_int, unit_cost_int, created_at)
         VALUES (?, 'adjustment', 5000, 0, ?)`
      )
      .run(itemId, nowIso)
    const movementId = Number(info.lastInsertRowid)

    sqlite
      .prepare(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, old_json, new_json, created_at)
         VALUES (?, 'STOCK_MOVEMENT', 'stock_movements', ?, NULL, NULL, ?)`
      )
      .run(userId, String(movementId), nowIso)

    // إعادة تشغيل التهيئة هي اللي بتنفذ الترميم (زي فتح البرنامج على قاعدة قديمة)
    ensureSchemaAndIndexes(sqlite)

    const restored = sqlite
      .prepare(`SELECT created_by_user_id AS byId FROM stock_movements WHERE id = ?`)
      .get(movementId) as { byId: number | null }
    expect(restored.byId).toBe(userId)
  })

  it('٣) الحركة اللي مالهاش أثر في سجل التدقيق بتفضل من غير مستخدم (تتعرض «—»)', () => {
    const { sqlite, itemId } = setup()
    const nowIso = new Date().toISOString()

    const info = sqlite
      .prepare(
        `INSERT INTO stock_movements (item_id, movement_type, qty_int, unit_cost_int, created_at)
         VALUES (?, 'adjustment', 3000, 0, ?)`
      )
      .run(itemId, nowIso)

    ensureSchemaAndIndexes(sqlite)

    const row = sqlite
      .prepare(`SELECT created_by_user_id AS byId FROM stock_movements WHERE id = ?`)
      .get(Number(info.lastInsertRowid)) as { byId: number | null }
    expect(row.byId).toBeNull()
    const dto = listStockMovements(sqlite, 'admin').find((r) => r.id === Number(info.lastInsertRowid))
    expect(dto?.createdByName).toBeNull()
  })
})
