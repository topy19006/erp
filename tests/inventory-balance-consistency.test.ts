import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { createAndInspectReceipt, postReceipt } from '@main/modules/inventory/inv2'
import { executeInventoryOperation, recomputeItemOnHandQty } from '@main/modules/inventory/service'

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
       VALUES ('admin_consistency', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const s = ctx.sqlite
    .prepare(`INSERT INTO suppliers (code, name, phone, balance_int, created_at) VALUES ('SUP-C1', 'مورد', '0100', 0, ?)`)
    .run(nowIso)
  const c = ctx.sqlite
    .prepare(`INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('CUS-C1', 'عميل', '0101', 0, ?)`)
    .run(nowIso)
  const i = ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('CON-1', 'قماش اختبار', 'متر', 'fabric', 0, 0, 0, 0, ?)`
    )
    .run(nowIso)

  return {
    sqlite: ctx.sqlite,
    userId: Number(u.lastInsertRowid),
    supplierId: Number(s.lastInsertRowid),
    customerId: Number(c.lastInsertRowid),
    itemId: Number(i.lastInsertRowid)
  }
}

function itemQtyInt(sqlite: ReturnType<typeof setup>['sqlite'], itemId: number): number {
  return (
    sqlite.prepare(`SELECT current_qty_int AS q FROM items WHERE id = ?`).get(itemId) as { q: number }
  ).q
}

function ownBalanceInt(sqlite: ReturnType<typeof setup>['sqlite'], itemId: number): number {
  return (
    sqlite
      .prepare(
        `SELECT COALESCE(SUM(qty_int), 0) AS q FROM stock_balances WHERE item_id = ? AND owner_type = 'own'`
      )
      .get(itemId) as { q: number }
  ).q
}

function locationQtyInt(
  sqlite: ReturnType<typeof setup>['sqlite'],
  itemId: number,
  code: string,
  ownerType = 'own'
): number {
  return (
    sqlite
      .prepare(
        `SELECT COALESCE(SUM(sb.qty_int), 0) AS q
         FROM stock_balances sb JOIN stock_locations sl ON sl.id = sb.location_id
         WHERE sb.item_id = ? AND sl.code = ? AND sb.owner_type = ?`
      )
      .get(itemId, code, ownerType) as { q: number }
  ).q
}

const OP_DEFAULTS = {
  ownerType: 'own' as const,
  unitCost: 0,
  deliveryNoteNo: '',
  reason: '',
  colorLot: '',
  paymentMethod: 'credit' as const
}

function receive(sqlite: ReturnType<typeof setup>['sqlite'], userId: number, supplierId: number, itemId: number, qty: number) {
  const rec = createAndInspectReceipt(sqlite, userId, {
    supplierId,
    ownerType: 'own',
    lines: [
      {
        itemId,
        unitName: 'متر',
        factorToBase: 1,
        receivedQty: qty,
        acceptedQty: qty,
        rejectedQty: 0,
        unitPriceEgp: 100
      }
    ]
  })
  postReceipt(sqlite, userId, rec.receiptId)
}

describe('Inventory balance consistency — stock_balances is the single source of truth', () => {
  it('keeps the derived item balance equal to the sum of location balances after a receipt', () => {
    const { sqlite, userId, supplierId, itemId } = setup()
    receive(sqlite, userId, supplierId, itemId, 10)

    expect(locationQtyInt(sqlite, itemId, 'MAIN')).toBe(10000)
    expect(ownBalanceInt(sqlite, itemId)).toBe(10000)
    expect(itemQtyInt(sqlite, itemId)).toBe(10000)
    sqlite.close()
  })

  it('keeps the total unchanged across a transfer and splits it by location', () => {
    const { sqlite, userId, supplierId, itemId } = setup()
    receive(sqlite, userId, supplierId, itemId, 10)

    executeInventoryOperation(sqlite, userId, 'admin', {
      ...OP_DEFAULTS,
      operation: 'transfer',
      itemId,
      locationCode: 'MAIN',
      toLocationCode: 'SEWING',
      ownerType: 'own',
      qty: 4
    })

    expect(locationQtyInt(sqlite, itemId, 'MAIN')).toBe(6000)
    expect(locationQtyInt(sqlite, itemId, 'SEWING')).toBe(4000)
    expect(ownBalanceInt(sqlite, itemId)).toBe(10000)
    expect(itemQtyInt(sqlite, itemId)).toBe(10000)
    sqlite.close()
  })

  it('cannot drift when a balance row is written outside the services (raw SQL)', () => {
    const { sqlite, userId, supplierId, itemId } = setup()
    receive(sqlite, userId, supplierId, itemId, 10)
    const sewing = sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'SEWING'`).get() as {
      id: number
    }
    const nowIso = new Date().toISOString()

    const ins = sqlite
      .prepare(
        `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
         VALUES (?, ?, 'own', NULL, 3000, ?)`
      )
      .run(itemId, sewing.id, nowIso)
    expect(itemQtyInt(sqlite, itemId)).toBe(13000)

    sqlite.prepare(`UPDATE stock_balances SET qty_int = 5000 WHERE id = ?`).run(Number(ins.lastInsertRowid))
    expect(itemQtyInt(sqlite, itemId)).toBe(15000)

    sqlite.prepare(`DELETE FROM stock_balances WHERE id = ?`).run(Number(ins.lastInsertRowid))
    expect(itemQtyInt(sqlite, itemId)).toBe(10000)
    sqlite.close()
  })

  it('excludes customer custody from the item balance while keeping custody visible per location', () => {
    const { sqlite, userId, customerId, itemId } = setup()
    executeInventoryOperation(sqlite, userId, 'admin', {
      ...OP_DEFAULTS,
      operation: 'customer_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 7
    })

    expect(locationQtyInt(sqlite, itemId, 'MAIN', 'customer')).toBe(7000)
    expect(ownBalanceInt(sqlite, itemId)).toBe(0)
    expect(itemQtyInt(sqlite, itemId)).toBe(0)
    sqlite.close()
  })

  it('keeps both sides equal after a count adjustment, and the repair helper is idempotent', () => {
    const { sqlite, userId, supplierId, itemId } = setup()
    receive(sqlite, userId, supplierId, itemId, 10)

    executeInventoryOperation(sqlite, userId, 'admin', {
      ...OP_DEFAULTS,
      operation: 'adjustment',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 8,
      reason: 'تسوية جرد'
    })

    expect(ownBalanceInt(sqlite, itemId)).toBe(8000)
    expect(itemQtyInt(sqlite, itemId)).toBe(8000)
    expect(recomputeItemOnHandQty(sqlite, itemId)).toBe(8000)
    expect(itemQtyInt(sqlite, itemId)).toBe(8000)
    sqlite.close()
  })

  it('defines in schema.ts every table the bootstrap DDL creates', () => {
    const root = process.cwd()
    const clientSrc = readFileSync(join(root, 'src/main/db/client.ts'), 'utf8')
    const schemaSrc = readFileSync(join(root, 'src/main/db/schema.ts'), 'utf8')

    const created = new Set(
      [...clientSrc.matchAll(/CREATE TABLE IF NOT EXISTS\s+(\w+)/g)].map((m) => m[1] as string)
    )
    const defined = new Set(
      [...schemaSrc.matchAll(/sqliteTable\(\s*'(\w+)'/g)].map((m) => m[1] as string)
    )

    const missing = [...created].filter((t) => !defined.has(t)).sort()
    expect(missing).toEqual([])
    expect(defined.has('hr_attendance_advances')).toBe(true)
    expect(defined.has('hr_daily_attendance')).toBe(true)
  })
})
