import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  getCustodyOverview,
  issueCustodyToOrder,
  recordCustodyReceipt,
  returnCustody
} from '@main/modules/customers/custody'
import { toQtyInt } from '@shared/money'

/**
 * عهدة العملاء: استلام بضاعة العميل، صرفها على أمر تشغيل، إرجاع الباقي،
 * وكشف يوضّح المتبقي والعهود القديمة المفتوحة.
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()
  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const user = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('custody_user', 'hash', 'أمين المخزن', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(user.lastInsertRowid)

  const customer = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-900', 'عميل العهدة', '01000000000', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(customer.lastInsertRowid)

  const party = ctx.sqlite
    .prepare(
      `INSERT INTO parties (party_role, code, party_type, name, normalized_name, legacy_customer_id, created_at)
       VALUES ('customer', 'PT-900', 'company', 'عميل العهدة', 'عميل العهدة', ?, ?)`
    )
    .run(customerId, nowIso)
  const partyId = Number(party.lastInsertRowid)

  const item = ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('CUS-FAB-1', 'قماش العميل', 'متر', 'fabric', 0, 0, 0, 0, ?)`
    )
    .run(nowIso)
  const itemId = Number(item.lastInsertRowid)

  const order = ctx.sqlite
    .prepare(
      `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty, created_at)
       VALUES ('PO-900', ?, 'sewing_own', 'in_progress', ?, ?, 100, ?)`
    )
    .run(customerId, nowIso.slice(0, 10), nowIso.slice(0, 10), nowIso)
  const orderId = Number(order.lastInsertRowid)

  return { sqlite: ctx.sqlite, userId, partyId, customerId, itemId, orderId }
}

describe('عهدة العملاء', () => {
  it('١) استلام العهدة بيسجل رصيد العميل وكشف يوضّح المتبقي', () => {
    const { sqlite, userId, partyId, itemId } = setup()
    recordCustodyReceipt(sqlite, userId, 'admin', {
      partyId,
      itemId,
      locationCode: 'MAIN',
      qty: 100,
      description: 'قماش قطن للطباعة',
      deliveryNoteNo: 'DN-1'
    })

    const overview = getCustodyOverview(sqlite, partyId)
    expect(overview.customerId).toBeGreaterThan(0)
    expect(overview.totals.receivedInt).toBe(toQtyInt(100))
    expect(overview.totals.remainingInt).toBe(toQtyInt(100))
    expect(overview.totals.openReceipts).toBe(1)
    expect(overview.receipts[0]?.openQtyInt).toBe(toQtyInt(100))
    expect(overview.receipts[0]?.reason).toBe('قماش قطن للطباعة')
    expect(overview.movements[0]?.movementType).toBe('customer_receipt')
    expect(overview.items[0]?.diffInt).toBe(0)
  })

  it('٢) الصرف على أمر تشغيل بيخصم من العهدة ويتربط برقم الأمر', () => {
    const { sqlite, userId, partyId, itemId, orderId } = setup()
    recordCustodyReceipt(sqlite, userId, 'admin', {
      partyId,
      itemId,
      locationCode: 'MAIN',
      qty: 100,
      description: 'قماش'
    })

    issueCustodyToOrder(sqlite, userId, 'admin', {
      partyId,
      itemId,
      productionOrderId: orderId,
      locationCode: 'MAIN',
      qty: 40
    })

    const overview = getCustodyOverview(sqlite, partyId)
    expect(overview.totals.issuedInt).toBe(toQtyInt(40))
    expect(overview.totals.remainingInt).toBe(toQtyInt(60))
    expect(overview.receipts[0]?.openQtyInt).toBe(toQtyInt(60))

    const issue = overview.movements.find((m) => m.movementType === 'issue_to_order')
    expect(issue?.orderNumber).toBe('PO-900')
    expect(issue?.orderId).toBe(orderId)
    expect(issue?.direction).toBe('out')
    expect(overview.orders[0]?.issuedInt).toBe(toQtyInt(40))
  })

  it('٣) إرجاع الباقي بيقلل الرصيد وبيقفل العهدة', () => {
    const { sqlite, userId, partyId, itemId } = setup()
    recordCustodyReceipt(sqlite, userId, 'admin', {
      partyId,
      itemId,
      locationCode: 'MAIN',
      qty: 100,
      description: 'قماش'
    })

    returnCustody(sqlite, userId, 'admin', {
      partyId,
      itemId,
      locationCode: 'MAIN',
      qty: 100,
      reason: 'الباقي رجع للعميل'
    })

    const overview = getCustodyOverview(sqlite, partyId)
    expect(overview.totals.returnedInt).toBe(toQtyInt(100))
    expect(overview.totals.remainingInt).toBe(0)
    expect(overview.totals.openReceipts).toBe(0)
    expect(overview.receipts[0]?.openQtyInt).toBe(0)
  })

  it('٤) العهدة القديمة المفتوحة بتظهر كتحذير', () => {
    const { sqlite, userId, partyId, itemId } = setup()
    const oldDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    recordCustodyReceipt(sqlite, userId, 'admin', {
      partyId,
      itemId,
      locationCode: 'MAIN',
      qty: 25,
      description: 'تيشيرتات للطباعة',
      date: oldDate
    })

    const overview = getCustodyOverview(sqlite, partyId)
    expect(overview.alertDays).toBe(30)
    expect(overview.receipts[0]?.stale).toBe(true)
    expect(overview.totals.staleReceipts).toBe(1)
    expect(overview.totals.oldestDays).toBeGreaterThanOrEqual(59)
  })

  it('٥) الصرف على أمر مش تابع للعميل بيترفض', () => {
    const { sqlite, userId, partyId, itemId, customerId } = setup()
    recordCustodyReceipt(sqlite, userId, 'admin', {
      partyId,
      itemId,
      locationCode: 'MAIN',
      qty: 10,
      description: 'عينات'
    })
    const otherCustomer = sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at)
         VALUES ('C-901', 'عميل تاني', '', 0, ?)`
      )
      .run(new Date().toISOString())
    const otherOrder = sqlite
      .prepare(
        `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty, created_at)
         VALUES ('PO-901', ?, 'sewing_own', 'in_progress', '2026-01-01', '2026-01-10', 10, ?)`
      )
      .run(Number(otherCustomer.lastInsertRowid), new Date().toISOString())

    expect(() =>
      issueCustodyToOrder(sqlite, userId, 'admin', {
        partyId,
        itemId,
        productionOrderId: Number(otherOrder.lastInsertRowid),
        locationCode: 'MAIN',
        qty: 5
      })
    ).toThrow()
    expect(customerId).toBeGreaterThan(0)
  })

  it('٦) عميل من غير سجل مخزون قديم بيتربط تلقائيًا عند أول عهدة', () => {
    const { sqlite, userId, itemId } = setup()
    const party = sqlite
      .prepare(
        `INSERT INTO parties (party_role, code, party_type, name, normalized_name, created_at)
         VALUES ('customer', 'PT-902', 'company', 'عميل جديد', 'عميل جديد', ?)`
      )
      .run(new Date().toISOString())
    const newPartyId = Number(party.lastInsertRowid)

    recordCustodyReceipt(sqlite, userId, 'admin', {
      partyId: newPartyId,
      itemId,
      locationCode: 'MAIN',
      qty: 12,
      description: 'قماش جديد'
    })

    const linked = sqlite
      .prepare(`SELECT legacy_customer_id AS custId FROM parties WHERE id = ?`)
      .get(newPartyId) as { custId: number | null }
    expect(linked.custId).not.toBeNull()
    expect(getCustodyOverview(sqlite, newPartyId).totals.remainingInt).toBe(toQtyInt(12))
  })
})
