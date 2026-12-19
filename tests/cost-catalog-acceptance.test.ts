import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import { catalogLinkedPriceInt } from '@main/db/costCatalogMigration'
import { buildSilkScreenEngineInputFromDb } from '@main/modules/silkscreen/costEngine'
import { listLcFinishingRates, listLcMachines } from '@main/modules/lc/master'
import { listDtfPrinters } from '@main/modules/dtf/master'
import { previewMatrixSewingOrder } from '@main/modules/sewing/service'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

describe('قبول: كل بند في التكلفة مصدره الكتالوج', () => {
  it('١) تحضير الشبلونة: تغيير سعر الإطار في الكتالوج يغيّر تكلفة تحضير الشبلونة', () => {
    const { sqlite } = setup()
    const nowIso = new Date().toISOString()
    sqlite
      .prepare(
        `INSERT INTO silk_screens (code, mesh_count, frame_size, max_uses, frame_cost_int, mesh_cost_int, emulsion_cost_int, film_cost_int, chemical_cost_int, created_at)
         VALUES ('SCR-TEST', 55, 'M', 50, ?, ?, ?, ?, ?, ?)`
      )
      .run(toMoneyInt(200), toMoneyInt(40), toMoneyInt(15), toMoneyInt(10), toMoneyInt(5), nowIso)
    // الترحيل بيربط الشبلونة الجديدة بالكتالوج
    ensureSchemaAndIndexes(sqlite)
    const screen = sqlite
      .prepare(
        `SELECT id, frame_cost_int AS frameInt, max_uses AS maxUses FROM silk_screens ORDER BY id LIMIT 1`
      )
      .get() as { id: number; frameInt: number; maxUses: number }
    expect(catalogLinkedPriceInt(sqlite, 'silk_screens', screen.id, 'frame')).toBe(screen.frameInt)

    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
    const lookup = () =>
      buildSilkScreenEngineInputFromDb(sqlite, {
        goodQty: 100,
        fabricType: 'cotton',
        pressType: 'manual_carousel',
        blanksSource: 'customer',
        blankItemId: null,
        isRush: false,
        sellingPricePerPiece: 95,
        colors: [
          {
            name: 'أسود',
            isUnderbase: false,
            inkTypeId: ink.id,
            meshCount: 55,
            areaCm2: 300,
            coveragePct: 60,
            screenMode: 'new',
            screenId: screen.id
          }
        ]
      } as never)

    const before = lookup().colors[0]!.screenPrepCost
    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = ?
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'silk_screens' AND source_id = ? AND component = 'frame')`
      )
      .run(screen.frameInt + toMoneyInt(500), screen.id)
    const after = lookup().colors[0]!.screenPrepCost
    // زيادة ٥٠٠ ج على الإطار تتوزع على عدد مرات الاستخدام
    expect(after - before).toBeCloseTo(500 / Math.max(1, screen.maxUses), 2)
    sqlite.close()
  })

  it('٢) أجور التشغيل: سعر الساعة من الكتالوج مش من إعداد مخفي', () => {
    const { sqlite } = setup()
    const labor = sqlite
      .prepare(
        `SELECT id, unit_price_int AS priceInt FROM cost_materials
         WHERE department = 'silk_screen' AND kind = 'labor' LIMIT 1`
      )
      .get() as { id: number; priceInt: number }
    expect(labor).toBeTruthy()

    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
    const lookup = () =>
      buildSilkScreenEngineInputFromDb(sqlite, {
        goodQty: 100,
        fabricType: 'cotton',
        pressType: 'manual_carousel',
        blanksSource: 'customer',
        blankItemId: null,
        isRush: false,
        sellingPricePerPiece: 95,
        colors: [
          {
            name: 'أسود',
            isUnderbase: false,
            inkTypeId: ink.id,
            meshCount: 55,
            areaCm2: 300,
            coveragePct: 60,
            screenMode: 'new'
          }
        ]
      } as never)

    const before = lookup().laborRatePerHour
    sqlite.prepare(`UPDATE cost_materials SET unit_price_int = ? WHERE id = ?`).run(toMoneyInt(120), labor.id)
    expect(lookup().laborRatePerHour).toBe(120)
    expect(before).not.toBe(120)
    sqlite.close()
  })

  it('٣) رسوم التشطيب في القص: السعر من الكتالوج', () => {
    const { sqlite } = setup()
    const rate = sqlite
      .prepare(`SELECT id, consumable_cost_per_unit_int AS priceInt FROM lc_finishing_rates LIMIT 1`)
      .get() as { id: number; priceInt: number }
    const materialId = catalogLinkedPriceInt(sqlite, 'lc_finishing_rates', rate.id)
    expect(materialId).toBe(rate.priceInt)

    const before = listLcFinishingRates(sqlite).find((r) => r.id === rate.id)!
    expect(before.consumableCostPerUnitInt).toBe(rate.priceInt)

    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = ?
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'lc_finishing_rates' AND source_id = ?)`
      )
      .run(toMoneyInt(7), rate.id)
    const after = listLcFinishingRates(sqlite).find((r) => r.id === rate.id)!
    expect(after.consumableCostPerUnitInt).toBe(toMoneyInt(7))
    sqlite.close()
  })

  it('٤) ماكينات القص: سعر الأنبوب من الكتالوج', () => {
    const { sqlite } = setup()
    const machine = sqlite
      .prepare(`SELECT id, tube_cost_int AS tubeInt FROM lc_machines LIMIT 1`)
      .get() as { id: number; tubeInt: number }
    expect(catalogLinkedPriceInt(sqlite, 'lc_machines', machine.id, 'tube')).toBe(machine.tubeInt)

    const before = listLcMachines(sqlite).find((m) => m.id === machine.id)!
    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = ?
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'lc_machines' AND source_id = ? AND component = 'tube')`
      )
      .run(toMoneyInt(3000), machine.id)
    const after = listLcMachines(sqlite).find((m) => m.id === machine.id)!
    expect(after).not.toEqual(before)
    sqlite.close()
  })

  it('٥) الخياطة: سعر القماش من كتالوج الخياطة مش من المخزون مباشرة', () => {
    const { sqlite } = setup()
    const nowIso = new Date().toISOString()
    const customer = sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }

    const itemInfo = sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, category, current_qty_int, min_qty_int, avg_cost_int, created_at)
         VALUES ('FAB-TEST', 'قماش قطن تجريبي', 'm', 'fabric', 1000000, 0, ?, ?)`
      )
      .run(toMoneyInt(60), nowIso)
    const itemId = Number(itemInfo.lastInsertRowid)

    // تشغيل الترحيل يربط صنف المخزون بالكتالوج بنفس سعر المتوسط
    ensureSchemaAndIndexes(sqlite)
    expect(catalogLinkedPriceInt(sqlite, 'items', itemId)).toBe(toMoneyInt(60))

    const styleInfo = sqlite
      .prepare(`INSERT INTO styles (code, name, created_at) VALUES ('ST-TEST', 'تيشيرت تجريبي', ?)`)
      .run(nowIso)
    const styleId = Number(styleInfo.lastInsertRowid)
    const versionInfo = sqlite
      .prepare(
        `INSERT INTO style_versions (style_id, version_no, created_at) VALUES (?, 'v1', ?)`
      )
      .run(styleId, nowIso)
    const versionId = Number(versionInfo.lastInsertRowid)
    sqlite
      .prepare(
        `INSERT INTO style_bom_lines (style_version_id, group_name, item_id, qty_per_piece_int, waste_pct_x100, source_default, sort_order)
         VALUES (?, 'body', ?, ?, 0, 'own', 0)`
      )
      .run(versionId, itemId, 2000)

    const preview = () =>
      previewMatrixSewingOrder(sqlite, 'admin', {
        customerId: customer.id,
        styleId,
        styleVersionId: versionId,
        mode: 'own',
        startDate: '2026-12-20',
        dueDate: '2026-12-25',
        notes: '',
        matrix: [{ size: 'L', color: 'أبيض', qty: 100 }],
        sourceOverrides: {},
        serviceFeePerPiece: 0,
        chargeOwnTrims: true,
        sellingPricePerPiece: 0,
        initialStatus: 'draft'
      })

    const before = preview()
    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = ?
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'items' AND source_id = ?)`
      )
      .run(toMoneyInt(90), itemId)
    const after = preview()
    expect(after.materialCostInt ?? 0).toBeGreaterThan(before.materialCostInt ?? 0)
    sqlite.close()
  })

  it('٦) أجور الخياطة (SAM): سعر الدقيقة من الكتالوج', () => {
    const { sqlite } = setup()
    const nowIso = new Date().toISOString()
    const customer = sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }

    const styleInfo = sqlite
      .prepare(`INSERT INTO styles (code, name, created_at) VALUES ('ST-LAB', 'تيشيرت أجور', ?)`)
      .run(nowIso)
    const styleId = Number(styleInfo.lastInsertRowid)
    const versionInfo = sqlite
      .prepare(`INSERT INTO style_versions (style_id, version_no, created_at) VALUES (?, 'v1', ?)`)
      .run(styleId, nowIso)
    const versionId = Number(versionInfo.lastInsertRowid)
    const opInfo = sqlite
      .prepare(
        `INSERT INTO sewing_operations (code, name, sam_minutes_x100, skill_level, piece_rate_int, created_at)
         VALUES ('OP-TEST', 'خياطة كتف', 1000, 'skilled', 0, ?)`
      )
      .run(nowIso)
    sqlite
      .prepare(`INSERT INTO style_routing_steps (style_version_id, operation_id, step_order) VALUES (?, ?, 1)`)
      .run(versionId, Number(opInfo.lastInsertRowid))

    const preview = () =>
      previewMatrixSewingOrder(sqlite, 'admin', {
        customerId: customer.id,
        styleId,
        styleVersionId: versionId,
        mode: 'own',
        startDate: '2026-12-20',
        dueDate: '2026-12-25',
        notes: '',
        matrix: [{ size: 'L', color: 'أبيض', qty: 100 }],
        sourceOverrides: {},
        serviceFeePerPiece: 0,
        chargeOwnTrims: true,
        sellingPricePerPiece: 0,
        initialStatus: 'draft'
      })

    const before = preview()
    const material = sqlite
      .prepare(
        `SELECT id FROM cost_materials WHERE department = 'sewing' AND kind = 'labor' AND name_ar LIKE '%ماهر%' LIMIT 1`
      )
      .get() as { id: number }
    expect(material).toBeTruthy()
    sqlite.prepare(`UPDATE cost_materials SET unit_price_int = ? WHERE id = ?`).run(toMoneyInt(180), material.id)
    const after = preview()
    // ١٠ دقايق × (٣ ج/دقيقة بدل ١٫٨) = +١٢ ج للقطعة × ١٠٠ = +١٢٠٠ ج
    expect((after.laborCostInt ?? 0) - (before.laborCostInt ?? 0)).toBe(toMoneyInt(1200))
    sqlite.close()
  })

  it('٧) ماكينة الضغط في السلك سكرين: تكلفة الساعة من الكتالوج', () => {
    const { sqlite } = setup()
    const press = sqlite
      .prepare(`SELECT id, machine_cost_per_hour_int AS priceInt FROM silk_press_rates ORDER BY id LIMIT 1`)
      .get() as { id: number; priceInt: number }
    expect(catalogLinkedPriceInt(sqlite, 'silk_press_rates', press.id)).toBe(press.priceInt)

    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
    const lookup = () =>
      buildSilkScreenEngineInputFromDb(sqlite, {
        goodQty: 100,
        fabricType: 'cotton',
        pressType: 'manual_carousel',
        blanksSource: 'customer',
        blankItemId: null,
        isRush: false,
        sellingPricePerPiece: 95,
        colors: [
          {
            name: 'أسود',
            isUnderbase: false,
            inkTypeId: ink.id,
            meshCount: 55,
            areaCm2: 300,
            coveragePct: 60,
            screenMode: 'new'
          }
        ]
      } as never)

    const before = lookup().machineCostPerHour
    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = ?
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'silk_press_rates' AND source_id = ?)`
      )
      .run(toMoneyInt(250), press.id)
    expect(lookup().machineCostPerHour).toBe(250)
    expect(before).not.toBe(250)
    sqlite.close()
  })

  it('٨) ماكينات DTF: رأس الطباعة والقيمة والكهربا والصيانة من الكتالوج', () => {
    const { sqlite } = setup()
    const printer = sqlite
      .prepare(`SELECT id, head_cost_int AS headInt FROM dtf_printers ORDER BY id LIMIT 1`)
      .get() as { id: number; headInt: number }
    expect(catalogLinkedPriceInt(sqlite, 'dtf_printers', printer.id, 'head')).toBe(printer.headInt)

    const before = listDtfPrinters(sqlite).find((p) => p.id === printer.id)!
    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = ?
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'dtf_printers' AND source_id = ? AND component = 'head')`
      )
      .run(printer.headInt + toMoneyInt(4000), printer.id)
    const after = listDtfPrinters(sqlite).find((p) => p.id === printer.id)!
    expect(after.headCostInt).toBe(printer.headInt + toMoneyInt(4000))
    expect(after.derivedCostPerM2Int).not.toBe(before.derivedCostPerM2Int)
    sqlite.close()
  })
})
