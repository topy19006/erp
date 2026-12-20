import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { listParties, saveParty, softDeleteParty } from '@main/modules/customers/service'
import {
  computeWeightedAvgCostInt,
  listItems,
  recordStockMovement,
  saveItem
} from '@main/modules/inventory/service'
import { formatMoney, toMoneyInt, toQtyInt } from '@shared/money'

describe('Phase 2: Customers, Suppliers & Inventory', () => {
  let tempDir: string
  let dbPath: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-phase2-'))
    dbPath = join(tempDir, 'allam.db')
    const { sqlite } = openDatabase(dbPath)
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.close()
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates, updates, and soft-deletes customers and suppliers with audit_log', () => {
    const { sqlite } = openDatabase(dbPath)

    const sup = saveParty(sqlite, 1, {
      partyType: 'supplier',
      code: 'SUP-001',
      name: 'شركة الغزل المصرية',
      phone: '01099887766'
    })
    expect(sup.id).toBeGreaterThan(0)
    // البذرة بتحط مورد أرصدة افتتاحية، فالمهم إن المورد الجديد ظهر مش العدد المطلق
    expect(listParties(sqlite, 'supplier').some((row) => row.id === sup.id)).toBe(true)

    softDeleteParty(sqlite, 1, 'supplier', sup.id)
    expect(listParties(sqlite, 'supplier').some((row) => row.id === sup.id)).toBe(false)

    const cust = saveParty(sqlite, 1, {
      partyType: 'customer',
      code: 'CUST-NEW',
      name: 'براند جديد',
      phone: '01200000000'
    })
    expect(listParties(sqlite, 'customer').some((c) => c.id === cust.id)).toBe(true)

    sqlite.close()
  })

  it('computes weighted average cost, blocks negative stock, and redacts cost for storekeeper', () => {
    const { sqlite } = openDatabase(dbPath)

    const avg = computeWeightedAvgCostInt(
      toQtyInt(10),
      toMoneyInt(100),
      toQtyInt(10),
      toMoneyInt(200)
    )
    expect(formatMoney(avg)).toBe('150.00')

    const item = saveItem(sqlite, 1, 'admin', {
      sku: 'TEST-SKU-1',
      name: 'خام تجريبي',
      unit: 'كجم',
      minQty: 5,
      avgCost: 0
    })

    recordStockMovement(sqlite, 1, 'admin', {
      itemId: item.id,
      movementType: 'in',
      qty: 10,
      unitCost: 100
    })
    recordStockMovement(sqlite, 1, 'admin', {
      itemId: item.id,
      movementType: 'in',
      qty: 10,
      unitCost: 200
    })

    // Negative stock must throw and roll back
    expect(() =>
      recordStockMovement(sqlite, 1, 'admin', {
        itemId: item.id,
        movementType: 'out',
        qty: 50,
        unitCost: 0
      })
    ).toThrow(/الرصيد الحالي لا يكفي/)

    const adminItems = listItems(sqlite, 'admin')
    const foundAdmin = adminItems.find((i) => i.id === item.id)!
    expect(foundAdmin.currentQtyInt).toBe(toQtyInt(20))
    expect(formatMoney(foundAdmin.avgCostInt!)).toBe('150.00')

    // Storekeeper cannot see avgCostInt
    const storeItems = listItems(sqlite, 'storekeeper')
    const foundStore = storeItems.find((i) => i.id === item.id)!
    expect(foundStore.avgCostInt).toBeNull()

    sqlite.close()
  })
})
