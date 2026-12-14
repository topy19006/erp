import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  computeMixedOrderMaterialCostInt,
  computeWeightedAvgCostInt,
  executeInventoryOperation,
  getCustodyReconciliation,
  getItemDetail,
  listCustomerCustody,
  listStockBalances,
  listStockLocations
} from '@main/modules/inventory/service'
import { generateReport } from '@main/modules/reports/service'
import { toMoneyInt, toQtyInt } from '@shared/money'

function setupTestDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()
  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_test', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = 1

  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-001', 'عميل النور', '01000000000', 0, ?)`
    )
    .run(nowIso)
  const customerId = 1

  ctx.sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('FAB-01', 'قماش قطن بيكيه', 'متر', 'fabric', 1, 0, 10000, 0, ?)`
    )
    .run(nowIso)
  const itemId = 1

  return { sqlite: ctx.sqlite, userId, customerId, itemId }
}

describe('INV-1 Department stores & ownership', () => {
  it('1. computes company-wide WAC across receipts into MAIN and SEWING', () => {
    // Pure math check: 100 @ 50 + 100 @ 80 = 13000 / 200 = 65.00
    expect(computeWeightedAvgCostInt(toQtyInt(100), toMoneyInt(50), toQtyInt(100), toMoneyInt(80))).toBe(
      toMoneyInt(65)
    )
    const { sqlite, userId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 100,
      unitCost: 50,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'own',
      qty: 100,
      unitCost: 80,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const balances = listStockBalances(sqlite, 'admin')
    expect(balances).toHaveLength(2)
    expect(balances[0]?.avgCostInt).toBe(toMoneyInt(65))
    expect(balances[1]?.avgCostInt).toBe(toMoneyInt(65))
  })

  it('2. transfer between MAIN and SEWING preserves WAC and creates NO P&L journal entry', () => {
    const { sqlite, userId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 100,
      unitCost: 60,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const jeBefore = (sqlite.prepare(`SELECT COUNT(*) AS c FROM journal_entries`).get() as { c: number }).c

    const move = executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'transfer',
      itemId,
      locationCode: 'MAIN',
      toLocationCode: 'SEWING',
      ownerType: 'own',
      qty: 40,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const jeAfter = (sqlite.prepare(`SELECT COUNT(*) AS c FROM journal_entries`).get() as { c: number }).c
    expect(jeAfter).toBe(jeBefore)
    expect(move.unitCostInt).toBe(toMoneyInt(60))

    const mainBal = listStockBalances(sqlite, 'admin', { locationCode: 'MAIN' })[0]
    const sewBal = listStockBalances(sqlite, 'admin', { locationCode: 'SEWING' })[0]
    expect(mainBal?.qtyInt).toBe(toQtyInt(60))
    expect(sewBal?.qtyInt).toBe(toQtyInt(40))
  })

  it('3. own and customer stock in the same location stay separate and never merge', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'own',
      qty: 50,
      unitCost: 40,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 80,
      unitCost: 0,
      deliveryNoteNo: 'DN-101',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const sewBalances = listStockBalances(sqlite, 'admin', { locationCode: 'SEWING' })
    expect(sewBalances).toHaveLength(2)
    expect(sewBalances.find((b) => b.ownerType === 'own')?.qtyInt).toBe(toQtyInt(50))
    expect(sewBalances.find((b) => b.ownerType === 'customer')?.qtyInt).toBe(toQtyInt(80))
  })

  it('4. issuing own stock never consumes customer stock', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 100,
      unitCost: 0,
      deliveryNoteNo: 'DN-102',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    expect(() =>
      executeInventoryOperation(sqlite, userId, 'admin', {
        operation: 'issue_to_order',
        itemId,
        locationCode: 'SEWING',
        ownerType: 'own',
        qty: 10,
        unitCost: 0,
        deliveryNoteNo: '',
        reason: '',
        colorLot: '',
        paymentMethod: 'credit'
      })
    ).toThrow()
  })

  it('5. issuing customer stock never consumes own stock', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'own',
      qty: 100,
      unitCost: 50,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    expect(() =>
      executeInventoryOperation(sqlite, userId, 'admin', {
        operation: 'issue_to_order',
        itemId,
        locationCode: 'SEWING',
        ownerType: 'customer',
        ownerCustomerId: customerId,
        qty: 10,
        unitCost: 0,
        deliveryNoteNo: '',
        reason: '',
        colorLot: '',
        paymentMethod: 'credit'
      })
    ).toThrow()
  })

  it('6. customer stock has 0 cost, no journal entries, and is excluded from valuation report', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 20,
      unitCost: 100,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const jeBefore = (sqlite.prepare(`SELECT COUNT(*) AS c FROM journal_entries`).get() as { c: number }).c
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 500,
      unitCost: 0,
      deliveryNoteNo: 'DN-103',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const jeAfter = (sqlite.prepare(`SELECT COUNT(*) AS c FROM journal_entries`).get() as { c: number }).c
    expect(jeAfter).toBe(jeBefore)

    const valuation = generateReport(sqlite, 'admin', {
      reportType: 'inventory_valuation',
      from: '2026-01-01',
      to: '2026-12-31'
    })
    // 20 * 100 = 2000 EGP ONLY (500 customer meters excluded)
    expect(valuation.totals?.valuationInt).toBe(toMoneyInt(2000))
  })

  it('7. negative stock is blocked by default for own, allowed when setting is true', () => {
    const { sqlite, userId, itemId } = setupTestDb()
    expect(() =>
      executeInventoryOperation(sqlite, userId, 'admin', {
        operation: 'waste',
        itemId,
        locationCode: 'MAIN',
        ownerType: 'own',
        qty: 5,
        unitCost: 0,
        deliveryNoteNo: '',
        reason: 'test',
        colorLot: '',
        paymentMethod: 'credit'
      })
    ).toThrow()

    sqlite.prepare(`UPDATE app_settings SET value = 'true' WHERE key = 'allow_negative_stock'`).run()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'waste',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 5,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: 'test',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const bal = listStockBalances(sqlite, 'admin', { locationCode: 'MAIN' })[0]
    expect(bal?.qtyInt).toBe(toQtyInt(-5))
  })

  it('8. customer custody can NEVER go negative even when allow_negative_stock is true', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    sqlite.prepare(`UPDATE app_settings SET value = 'true' WHERE key = 'allow_negative_stock'`).run()
    expect(() =>
      executeInventoryOperation(sqlite, userId, 'admin', {
        operation: 'customer_return',
        itemId,
        locationCode: 'SEWING',
        ownerType: 'customer',
        ownerCustomerId: customerId,
        qty: 5,
        unitCost: 0,
        deliveryNoteNo: '',
        reason: '',
        colorLot: '',
        paymentMethod: 'credit'
      })
    ).toThrow()
  })

  it('9. allow_direct_issue_from_main blocks MAIN issue when false and auto-transfers when true', () => {
    const { sqlite, userId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 100,
      unitCost: 50,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    expect(() =>
      executeInventoryOperation(sqlite, userId, 'admin', {
        operation: 'issue_to_order',
        itemId,
        locationCode: 'MAIN',
        ownerType: 'own',
        qty: 25,
        unitCost: 0,
        deliveryNoteNo: '',
        reason: '',
        colorLot: '',
        paymentMethod: 'credit'
      })
    ).toThrow()

    sqlite
      .prepare(`UPDATE app_settings SET value = 'true' WHERE key = 'allow_direct_issue_from_main'`)
      .run()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'issue_to_order',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 25,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const mainBal = listStockBalances(sqlite, 'admin', { locationCode: 'MAIN' })[0]
    expect(mainBal?.qtyInt).toBe(toQtyInt(75))
  })

  it('10. fabric roll balance equals item balance across receipt, issue, and return', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 120,
      unitCost: 0,
      deliveryNoteNo: 'DN-R1',
      reason: '',
      rollNo: 'ROLL-001',
      colorLot: 'Navy-A',
      weightKg: 30,
      paymentMethod: 'credit'
    })

    const rollId = (
      sqlite.prepare(`SELECT id FROM fabric_rolls WHERE roll_no = 'ROLL-001'`).get() as { id: number }
    ).id

    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'issue_to_order',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      rollId,
      qty: 50,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'return_from_order',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      rollId,
      qty: 10,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const detail = getItemDetail(sqlite, 'admin', itemId)
    const rollSum = detail.rolls.reduce((s, r) => s + r.qtyInt, 0)
    const balSum = detail.balances.reduce((s, b) => s + b.qtyInt, 0)
    expect(rollSum).toBe(toQtyInt(80))
    expect(rollSum).toBe(balSum)
    expect(detail.rolls[0]?.status).toBe('partially_used')
  })

  it('11. mixed order material costing counts ONLY own lines', () => {
    const total = computeMixedOrderMaterialCostInt([
      { source: 'customer', costInt: toMoneyInt(15000) },
      { source: 'own', costInt: toMoneyInt(450) },
      { source: 'own', costInt: toMoneyInt(300) }
    ])
    expect(total).toBe(toMoneyInt(750))
  })

  it('12. custody reconciliation math: received = used + returned + waste + remaining', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 200,
      unitCost: 0,
      deliveryNoteNo: 'DN-REC',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'issue_to_order',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 120,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'waste',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 10,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: 'عيب نسيج',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_return',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 30,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const recon = getCustodyReconciliation(sqlite, customerId)[0]!
    expect(recon.receivedInt).toBe(toQtyInt(200))
    expect(recon.usedInt).toBe(toQtyInt(120))
    expect(recon.wasteInt).toBe(toQtyInt(10))
    expect(recon.returnedInt).toBe(toQtyInt(30))
    expect(recon.remainingInt).toBe(toQtyInt(40))
    expect(recon.diffInt).toBe(0)
    expect(recon.flagged).toBe(false)
  })

  it('13. startup migration keeps old item balances in (MAIN, own) and preserves history', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    const nowIso = new Date().toISOString()
    // Simulate legacy item row inserted before stock_balances existed
    ctx.sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, current_qty_int, min_qty_int, avg_cost_int, created_at)
         VALUES ('OLD-1', 'خامة قديمة', 'كجم', 75000, 10000, 1200000, ?)`
      )
      .run(nowIso)
    ensureSchemaAndIndexes(ctx.sqlite)

    const bals = listStockBalances(ctx.sqlite, 'admin')
    const oldBal = bals.find((b) => b.sku === 'OLD-1')
    expect(oldBal?.locationCode).toBe('MAIN')
    expect(oldBal?.ownerType).toBe('own')
    expect(oldBal?.qtyInt).toBe(75000)
  })

  it('14. role-based visibility: operator sees only their dept store; storekeeper/operator have cost redacted', () => {
    const { sqlite, userId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 50,
      unitCost: 90,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'transfer',
      itemId,
      locationCode: 'MAIN',
      toLocationCode: 'SEWING',
      ownerType: 'own',
      qty: 20,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const opLocations = listStockLocations(sqlite, 'operator')
    expect(opLocations.map((l) => l.code)).toEqual(['SEWING'])

    const opBalances = listStockBalances(sqlite, 'operator')
    expect(opBalances).toHaveLength(1)
    expect(opBalances[0]?.locationCode).toBe('SEWING')
    expect(opBalances[0]?.avgCostInt).toBeNull()
    expect(opBalances[0]?.valueInt).toBeNull()

    const skBalances = listStockBalances(sqlite, 'storekeeper')
    expect(skBalances).toHaveLength(2)
    expect(skBalances[0]?.avgCostInt).toBeNull()
  })

  it('15. "الكل" totals exclude customer custody from financial valuation', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'purchase_receipt',
      itemId,
      locationCode: 'MAIN',
      ownerType: 'own',
      qty: 10,
      unitCost: 200,
      deliveryNoteNo: '',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'SEWING',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 100,
      unitCost: 0,
      deliveryNoteNo: 'DN-200',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })

    const allBalances = listStockBalances(sqlite, 'admin')
    const ownValueTotal = allBalances
      .filter((b) => b.ownerType === 'own')
      .reduce((s, b) => s + (b.valueInt ?? 0), 0)
    expect(ownValueTotal).toBe(toMoneyInt(2000))
    expect(allBalances.find((b) => b.ownerType === 'customer')?.valueInt).toBeNull()
  })

  it('16. customer custody aging list tracks held items per customer', () => {
    const { sqlite, userId, customerId, itemId } = setupTestDb()
    executeInventoryOperation(sqlite, userId, 'admin', {
      operation: 'customer_receipt',
      itemId,
      locationCode: 'DTF',
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: 45,
      unitCost: 0,
      deliveryNoteNo: 'DN-300',
      reason: '',
      colorLot: '',
      paymentMethod: 'credit'
    })
    const custody = listCustomerCustody(sqlite, 'admin', customerId)
    expect(custody).toHaveLength(1)
    expect(custody[0]?.locationCode).toBe('DTF')
    expect(custody[0]?.qtyInt).toBe(toQtyInt(45))
    expect(custody[0]?.daysHeld).toBeGreaterThanOrEqual(0)
  })
})
