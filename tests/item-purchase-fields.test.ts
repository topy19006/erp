import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { listItemMaster, saveItemMaster } from '@main/modules/inventory/inv2'
import { listInvBins } from '@main/modules/inventory/inv2PartB'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

describe('نموذج الصنف: بيانات الشراء والتخزين', () => {
  it('بيحفظ المورد الافتراضي والباركود والرف وسعر الشراء ويرجعهم', () => {
    const ctx = setup()
    const supplier = ctx.sqlite.prepare(`SELECT id FROM suppliers LIMIT 1`).get() as { id: number } | undefined
    const location = ctx.sqlite.prepare(`SELECT id FROM stock_locations LIMIT 1`).get() as { id: number }
    ctx.sqlite
      .prepare(`INSERT INTO inv_bins (location_id, bin_code, description, is_active) VALUES (?, 'B-01', 'رف أول', 1)`)
      .run(location.id)
    const bin = ctx.sqlite.prepare(`SELECT id FROM inv_bins LIMIT 1`).get() as { id: number }

    const created = saveItemMaster(ctx.sqlite, 1, {
      sku: 'SKU-TEST-1',
      name: 'قماش اختبار',
      unit: 'متر',
      defaultSupplierId: supplier?.id ?? null,
      defaultBinId: bin.id,
      barcode: '6221234567890',
      purchasePrice: 125.5
    })

    const row = listItemMaster(ctx.sqlite, 'admin').find((i) => Number(i.id) === created.id)
    expect(row).toBeDefined()
    expect(row!.defaultSupplierId).toBe(supplier?.id ?? null)
    expect(row!.defaultBinId).toBe(bin.id)
    expect(row!.barcode).toBe('6221234567890')
    expect(row!.purchasePriceInt).toBe(1255000) // ×10000
    // متوسط التكلفة ما بيتلمسش من سعر الشراء — ده بيتحسب من الاستلامات
    expect(row!.avgCostInt).toBe(0)
  })

  it('الأرفف بتترجع بالاسم والمخزن', () => {
    const ctx = setup()
    const location = ctx.sqlite.prepare(`SELECT id FROM stock_locations LIMIT 1`).get() as { id: number }
    ctx.sqlite
      .prepare(`INSERT INTO inv_bins (location_id, bin_code, description, is_active) VALUES (?, 'B-02', '', 1)`)
      .run(location.id)
    const bins = listInvBins(ctx.sqlite) as Array<{ binCode?: string; locationName?: string }>
    expect(bins.length).toBeGreaterThan(0)
    expect(bins[0]!.binCode).toBeTruthy()
    expect(bins[0]!.locationName).toBeTruthy()
  })

  it('الدور اللي مالوش صلاحية التكلفة مش بيشوف سعر الشراء', () => {
    const ctx = setup()
    const created = saveItemMaster(ctx.sqlite, 1, {
      sku: 'SKU-TEST-2',
      name: 'صنف تاني',
      unit: 'كجم',
      purchasePrice: 50
    })
    const row = listItemMaster(ctx.sqlite, 'operator').find((i) => Number(i.id) === created.id)
    expect(row!.purchasePriceInt).toBeNull()
  })
})
