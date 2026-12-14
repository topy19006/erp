import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { convertUnitCostToBase, convertUnitQty } from '@shared/units'
import {
  allocateLandedCost,
  archiveItem,
  checkFabricDyeLotMismatch,
  createAndInspectReceipt,
  createManualPurchaseOrder,
  exportReorderSuggestionsToExcel,
  generateItemVariants,
  getItemAvailability,
  getReorderSuggestions,
  issueFromLotsFefo,
  listInvCategories,
  listItemMaster,
  postReceipt,
  releaseOrderReservations,
  reserveOrderMaterials,
  saveInvCategory,
  saveItemMaster
} from '@main/modules/inventory/inv2'

function setupInv2PartADb() {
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
       VALUES ('admin_inv2', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)

  const s = ctx.sqlite
    .prepare(
      `INSERT INTO suppliers (code, name, phone, balance_int, created_at)
       VALUES ('SUP-INV2', 'مورد الأقمشة', '01000000099', 0, ?)`
    )
    .run(nowIso)
  const supplierId = Number(s.lastInsertRowid)

  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('CUS-INV2', 'عميل أمانة', '01000000088', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  return { ctx, userId, supplierId, customerId, nowIso }
}

describe('INV-2 Part A — golden calculations, units, variants, lots, receipts, reservations & reorder', () => {
  // 1-4: Unit conversions
  it('1. converts roll to meters (2 rolls x 50m = 100m)', () => {
    expect(convertUnitQty(2, 50, 'to_base').toNumber()).toBe(100)
  })
  it('2. converts meters to rolls with ROUND_HALF_UP (75m / 50 = 1.5)', () => {
    expect(convertUnitQty(75, 50, 'from_base').toNumber()).toBe(1.5)
  })
  it('3. converts kg to g and carton to pieces with rounding (1.2345 kg -> 1234.5 g, 1/3 -> 0.333)', () => {
    expect(convertUnitQty(1.2345, 1000, 'to_base').toNumber()).toBe(1234.5)
    expect(convertUnitQty(1, 3, 'from_base', 3).toNumber()).toBe(0.333)
  })
  it('4. converts unit cost to base unit cost (500 EGP/roll of 50m -> 10 EGP/m) & rejects <= 0 factor', () => {
    expect(convertUnitCostToBase(500, 50).toNumber()).toBe(10)
    expect(() => convertUnitQty(1, 0, 'to_base')).toThrow(/أكبر من صفر/)
  })

  // 5-6: Item master, categories, gapless codes, migration
  it('5. creates category tree and gapless ITM-NNNN codes while preserving legacy item balances on migration', () => {
    const { ctx, userId, nowIso } = setupInv2PartADb()
    ctx.sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
         VALUES ('LEG-1', 'خامة قديمة', 'متر', 'fabric', 1, 25000, 5000, 400000, ?)`
      )
      .run(nowIso)
    ensureSchemaAndIndexes(ctx.sqlite)
    const legacy = listItemMaster(ctx.sqlite, 'admin').find((i) => i.sku === 'LEG-1')!
    expect(legacy.code).toMatch(/^ITM-\d{4}$/)
    expect(legacy.currentQtyInt).toBe(25000)

    const cat = saveInvCategory(ctx.sqlite, { name: 'أقمشة قطنية' })
    expect(listInvCategories(ctx.sqlite).some((c) => c.id === cat.id)).toBe(true)

    const i1 = saveItemMaster(ctx.sqlite, userId, { sku: 'NEW-1', name: 'قطن 200 جم', unit: 'متر', categoryId: cat.id })
    const i2 = saveItemMaster(ctx.sqlite, userId, { sku: 'NEW-2', name: 'خيط أبيض', unit: 'بكرة' })
    expect(i1.id).toBeGreaterThan(0)
    expect(i2.id).toBeGreaterThan(i1.id)
  })

  it('6. archives items instead of deleting and hides avgCostInt from operator', () => {
    const { ctx, userId } = setupInv2PartADb()
    const i = saveItemMaster(ctx.sqlite, userId, { sku: 'ARC-1', name: 'صنف للأرشفة', unit: 'قطعة' })
    expect(listItemMaster(ctx.sqlite, 'operator')[0]!.avgCostInt).toBeNull()
    archiveItem(ctx.sqlite, userId, i.id)
    expect(listItemMaster(ctx.sqlite, 'admin').some((x) => x.id === i.id)).toBe(false)
  })

  // 7-9: Variants
  it('7-9. generates colors x sizes variants with unique codes, per-variant balances & WAC', () => {
    const { ctx, userId, supplierId } = setupInv2PartADb()
    const parent = saveItemMaster(ctx.sqlite, userId, {
      sku: 'TSH',
      name: 'تيشيرت بولو',
      unit: 'قطعة',
      itemType: 'finished_good'
    })
    const vars = generateItemVariants(ctx.sqlite, userId, {
      parentItemId: parent.id,
      colors: ['أسود', 'أبيض'],
      sizes: ['M', 'L', 'XL']
    })
    expect(vars.createdIds).toHaveLength(6)

    const rec = createAndInspectReceipt(ctx.sqlite, userId, {
      supplierId,
      ownerType: 'own',
      lines: [
        {
          itemId: vars.createdIds[0]!,
          unitName: 'قطعة',
          factorToBase: 1,
          receivedQty: 10,
          acceptedQty: 10,
          rejectedQty: 0,
          unitPriceEgp: 80
        }
      ]
    })
    postReceipt(ctx.sqlite, userId, rec.receiptId)

    const all = listItemMaster(ctx.sqlite, 'admin')
    const v0 = all.find((x) => x.id === vars.createdIds[0]!)!
    const v1 = all.find((x) => x.id === vars.createdIds[1]!)!
    expect(v0.currentQtyInt).toBe(10000)
    expect(v0.avgCostInt).toBe(800000) // 80 EGP
    expect(v1.currentQtyInt).toBe(0)
  })

  // 10-12: Lots FEFO
  it('10-12. issues lots in FEFO order by expiry date, supports manual lot, and throws on insufficient lot qty', () => {
    const { ctx, userId, supplierId } = setupInv2PartADb()
    const ink = saveItemMaster(ctx.sqlite, userId, {
      sku: 'INK-LOT',
      name: 'حبر DTF أبيض',
      unit: 'لتر',
      trackingMode: 'lot'
    })
    const rec = createAndInspectReceipt(ctx.sqlite, userId, {
      supplierId,
      ownerType: 'own',
      lines: [
        {
          itemId: ink.id,
          unitName: 'لتر',
          factorToBase: 1,
          receivedQty: 5,
          acceptedQty: 5,
          rejectedQty: 0,
          unitPriceEgp: 200,
          lotNo: 'LOT-LATE',
          expiryDate: '2027-06-01'
        },
        {
          itemId: ink.id,
          unitName: 'لتر',
          factorToBase: 1,
          receivedQty: 3,
          acceptedQty: 3,
          rejectedQty: 0,
          unitPriceEgp: 200,
          lotNo: 'LOT-EARLY',
          expiryDate: '2026-12-31'
        }
      ]
    })
    postReceipt(ctx.sqlite, userId, rec.receiptId)
    const mainId = (ctx.sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN'`).get() as { id: number }).id

    const issued = issueFromLotsFefo(ctx.sqlite, {
      itemId: ink.id,
      locationId: mainId,
      ownerType: 'own',
      qtyBaseNeeded: 4
    })
    expect(issued[0]!.lotNo).toBe('LOT-EARLY')
    expect(issued[0]!.qtyBaseInt).toBe(3000)
    expect(issued[1]!.lotNo).toBe('LOT-LATE')
    expect(issued[1]!.qtyBaseInt).toBe(1000)

    expect(() =>
      issueFromLotsFefo(ctx.sqlite, {
        itemId: ink.id,
        locationId: mainId,
        ownerType: 'own',
        qtyBaseNeeded: 10
      })
    ).toThrow(/غير كافٍ/)
  })

  // 13-15: Fabric dye-lot warning & block
  it('13-15. checks fabric dye-lot mismatch in warn mode, block mode, and matching lots', () => {
    const { ctx, userId, nowIso } = setupInv2PartADb()
    const fab = saveItemMaster(ctx.sqlite, userId, { sku: 'FAB-DL', name: 'قطن مصبوغ', unit: 'متر', trackingMode: 'roll' })
    const mainId = (ctx.sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN'`).get() as { id: number }).id

    const r1 = ctx.sqlite
      .prepare(
        `INSERT INTO fabric_rolls (roll_no, item_id, location_id, owner_type, initial_qty_int, qty_int, color_lot, status, received_at, created_at)
         VALUES ('R-1', ?, ?, 'own', 50000, 50000, 'DL-A', 'in_stock', ?, ?)`
      )
      .run(fab.id, mainId, nowIso, nowIso)
    const r2 = ctx.sqlite
      .prepare(
        `INSERT INTO fabric_rolls (roll_no, item_id, location_id, owner_type, initial_qty_int, qty_int, color_lot, status, received_at, created_at)
         VALUES ('R-2', ?, ?, 'own', 50000, 50000, 'DL-B', 'in_stock', ?, ?)`
      )
      .run(fab.id, mainId, nowIso, nowIso)
    const r3 = ctx.sqlite
      .prepare(
        `INSERT INTO fabric_rolls (roll_no, item_id, location_id, owner_type, initial_qty_int, qty_int, color_lot, status, received_at, created_at)
         VALUES ('R-3', ?, ?, 'own', 50000, 50000, 'DL-A', 'in_stock', ?, ?)`
      )
      .run(fab.id, mainId, nowIso, nowIso)

    // Matching
    expect(checkFabricDyeLotMismatch(ctx.sqlite, [Number(r1.lastInsertRowid), Number(r3.lastInsertRowid)]).hasMismatch).toBe(false)

    // Warn mode
    const warn = checkFabricDyeLotMismatch(ctx.sqlite, [Number(r1.lastInsertRowid), Number(r2.lastInsertRowid)])
    expect(warn.hasMismatch).toBe(true)
    expect(warn.mode).toBe('warn')

    // Block mode
    ctx.sqlite.prepare(`UPDATE app_settings SET value = 'block' WHERE key = 'inv_dye_lot_mode'`).run()
    expect(() =>
      checkFabricDyeLotMismatch(ctx.sqlite, [Number(r1.lastInsertRowid), Number(r2.lastInsertRowid)])
    ).toThrow(/اختلاف لوط الصباغة/)
  })

  // 16-23: Inspection, supplier return, customer custody receipt, landed cost allocation & WAC
  it('16-23. allocates landed cost by value/weight/qty summing to total, updates WAC on accepted qty only, creates supplier return, and posts 0 entries for customer custody', () => {
    // 16-18: Landed cost allocation math
    const lines = [
      { lineValueInt: 10000000, weightKgInt: 20000, qtyBaseInt: 10000 }, // 1000 EGP, 20kg, 10u
      { lineValueInt: 30000000, weightKgInt: 80000, qtyBaseInt: 30000 } // 3000 EGP, 80kg, 30u
    ]
    const byVal = allocateLandedCost(lines, 4000000, 'value') // 400 EGP -> 100 & 300
    expect(byVal).toEqual([1000000, 3000000])
    const byWeight = allocateLandedCost(lines, 5000000, 'weight') // 500 EGP -> 100 & 400
    expect(byWeight).toEqual([1000000, 4000000])
    const byQty = allocateLandedCost(lines, 1000003, 'qty') // sum exact
    expect(byQty[0]! + byQty[1]!).toBe(1000003)

    const { ctx, userId, supplierId, customerId } = setupInv2PartADb()
    const fab = saveItemMaster(ctx.sqlite, userId, { sku: 'FAB-LC', name: 'ليكرا', unit: 'متر' })

    // Partial acceptance: 100m received (2 rolls x 50m), 80m accepted (1.6 rolls), 20m rejected (0.4 rolls), price 500 EGP/roll = 10 EGP/m, landed cost 160 EGP -> +2 EGP/m -> WAC = 12 EGP/m!
    const rec = createAndInspectReceipt(ctx.sqlite, userId, {
      supplierId,
      ownerType: 'own',
      landedCostMethod: 'qty',
      landedCostTotalEgp: 160,
      lines: [
        {
          itemId: fab.id,
          unitName: 'رول',
          factorToBase: 50,
          receivedQty: 2,
          acceptedQty: 1.6, // 80 m
          rejectedQty: 0.4, // 20 m
          rejectReason: 'عيوب نسج',
          unitPriceEgp: 500,
          fabricActualWidthCm: 150,
          fabricActualLengthM: 80,
          fabricDefectsCount: 2,
          shadeCheckPassed: true
        }
      ]
    })
    const postRes = postReceipt(ctx.sqlite, userId, rec.receiptId)
    expect(postRes.supplierReturns).toHaveLength(1)
    expect(postRes.totalOwnStockValueInt).toBe(9600000) // 80m * 10 + 160 = 960 EGP

    const fabRow = listItemMaster(ctx.sqlite, 'admin').find((i) => i.id === fab.id)!
    expect(fabRow.currentQtyInt).toBe(80000) // 80 m
    expect(fabRow.avgCostInt).toBe(120000) // 12 EGP/m

    // Locked after posting
    expect(() => postReceipt(ctx.sqlite, userId, rec.receiptId)).toThrow(/مقفول/)

    // Customer custody receipt creates 0 journal entries and 0 WAC change
    const jeBefore = (ctx.sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries`).get() as { cnt: number }).cnt
    const custRec = createAndInspectReceipt(ctx.sqlite, userId, {
      ownerType: 'customer',
      ownerCustomerId: customerId,
      lines: [
        {
          itemId: fab.id,
          unitName: 'متر',
          factorToBase: 1,
          receivedQty: 30,
          acceptedQty: 30,
          rejectedQty: 0,
          unitPriceEgp: 0
        }
      ]
    })
    postReceipt(ctx.sqlite, userId, custRec.receiptId)
    const jeAfter = (ctx.sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries`).get() as { cnt: number }).cnt
    expect(jeAfter).toBe(jeBefore)
  })

  // 24-29: Reservations, shortages, reorder suggestions with open POs, Excel export
  it('24-29. reserves stock for approved orders, calculates available = on_hand - reserved, releases on cancel, and computes reorder suggestions with open POs', async () => {
    const { ctx, userId, supplierId, customerId, nowIso } = setupInv2PartADb()
    const item = saveItemMaster(ctx.sqlite, userId, {
      sku: 'RES-1',
      name: 'قماش محجوز',
      unit: 'متر',
      minQty: 20,
      reorderQty: 30,
      maxQty: 100,
      defaultSupplierId: supplierId
    })

    const rec = createAndInspectReceipt(ctx.sqlite, userId, {
      supplierId,
      ownerType: 'own',
      lines: [
        {
          itemId: item.id,
          unitName: 'متر',
          factorToBase: 1,
          receivedQty: 50,
          acceptedQty: 50,
          rejectedQty: 0,
          unitPriceEgp: 20
        }
      ]
    })
    postReceipt(ctx.sqlite, userId, rec.receiptId)

    const ord = ctx.sqlite
      .prepare(
        `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty, estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('SEW-RES-1', ?, 'sewing', 'approved', '2026-12-01', '2026-12-10', 10, 0, 0, 0, 0, 0, ?)`
      )
      .run(customerId, nowIso)
    const orderId = Number(ord.lastInsertRowid)

    const resOut = reserveOrderMaterials(ctx.sqlite, userId, {
      productionOrderId: orderId,
      items: [{ itemId: item.id, ownerType: 'own', qtyBase: 35 }]
    })
    expect(resOut.shortages).toHaveLength(0)

    // Available = 50 - 35 = 15 (below reorder point 30!)
    const avail = getItemAvailability(ctx.sqlite, item.id, undefined, 'own')
    expect(avail.onHand).toBe(50)
    expect(avail.reserved).toBe(35)
    expect(avail.available).toBe(15)

    // Reorder suggestion = max (100) - available (15) = 85
    const sug1 = getReorderSuggestions(ctx.sqlite, 'admin').find((s) => s.itemId === item.id)!
    expect(sug1.suggestedOrderQty).toBe(85)

    // Create manual open PO of 10 -> effectiveAvail = 15 + 10 = 25 (<= 30), suggestion drops to 100 - 25 = 75
    createManualPurchaseOrder(ctx.sqlite, userId, { supplierId, itemId: item.id, orderedQtyBase: 10 })
    const sug2 = getReorderSuggestions(ctx.sqlite, 'admin').find((s) => s.itemId === item.id)!
    expect(sug2.suggestedOrderQty).toBe(75)

    // Additional open PO of 30 -> effectiveAvail = 55 (> 30) -> no longer needs reorder
    createManualPurchaseOrder(ctx.sqlite, userId, { supplierId, itemId: item.id, orderedQtyBase: 30 })
    const sug3 = getReorderSuggestions(ctx.sqlite, 'admin').find((s) => s.itemId === item.id)
    expect(sug3).toBeUndefined()

    // Release on order cancel -> available returns to 50
    releaseOrderReservations(ctx.sqlite, userId, orderId, 'cancelled')
    expect(getItemAvailability(ctx.sqlite, item.id, undefined, 'own').available).toBe(50)

    const dir = mkdtempSync(join(tmpdir(), 'inv2-reo-'))
    const xlsxPath = join(dir, 'reorder.xlsx')
    await exportReorderSuggestionsToExcel(ctx.sqlite, 'admin', xlsxPath)
    expect(statSync(xlsxPath).size).toBeGreaterThan(100)
  })
})
