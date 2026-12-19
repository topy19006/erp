import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import { buildSilkScreenEngineInputFromDb } from '@main/modules/silkscreen/costEngine'
import { listDtfConsumables } from '@main/modules/dtf/master'
import { listLcMaterials } from '@main/modules/lc/master'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

function linkedMaterialId(sqlite: ReturnType<typeof setup>['sqlite'], sourceTable: string, sourceId: number) {
  const row = sqlite
    .prepare(`SELECT material_id AS id FROM cost_material_links WHERE source_table = ? AND source_id = ?`)
    .get(sourceTable, sourceId) as { id: number } | undefined
  return row?.id ?? null
}

function setCatalogPrice(sqlite: ReturnType<typeof setup>['sqlite'], materialId: number, priceEgp: number) {
  sqlite.prepare(`UPDATE cost_materials SET unit_price_int = ? WHERE id = ?`).run(toMoneyInt(priceEgp), materialId)
}

describe('كتالوج الأسعار الموحّد لكل الأقسام', () => {
  it('السلك سكرين: سعر الحبر بييجي من الكتالوج وبيتغير معاه', () => {
    const { sqlite } = setup()
    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types WHERE code = 'INK-PLAST'`).get() as { id: number }
    const materialId = linkedMaterialId(sqlite, 'silk_ink_types', ink.id)
    expect(materialId).not.toBeNull()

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

    // الترحيل حافظ على السعر القديم (٣٢٠ ج/كجم)
    expect(lookup().colors[0]!.inkPricePerKg).toBe(320)
    setCatalogPrice(sqlite, materialId!, 800)
    expect(lookup().colors[0]!.inkPricePerKg).toBe(800)
    sqlite.close()
  })

  it('DTF: سعر الفيلم والمستهلكات بييجي من الكتالوج', () => {
    const { sqlite } = setup()
    const film = sqlite
      .prepare(`SELECT id, roll_length_m AS rollLen, fallback_unit_cost_int AS fallbackInt FROM dtf_consumables WHERE kind = 'film' LIMIT 1`)
      .get() as { id: number; rollLen: number; fallbackInt: number }
    const materialId = linkedMaterialId(sqlite, 'dtf_consumables', film.id)
    expect(materialId).not.toBeNull()

    const before = listDtfConsumables(sqlite).find((c) => c.id === film.id)!
    expect(before.effectiveUnitCostInt).toBe(film.fallbackInt)

    // سعر الكتالوج لكل متر × طول الرول = سعر الرول
    setCatalogPrice(sqlite, materialId!, 100)
    const after = listDtfConsumables(sqlite).find((c) => c.id === film.id)!
    expect(after.effectiveUnitCostInt).toBe(toMoneyInt(100) * film.rollLen)
    sqlite.close()
  })

  it('القص والنقش: سعر الخامة بييجي من الكتالوج', () => {
    const { sqlite } = setup()
    const material = sqlite
      .prepare(`SELECT id, fallback_unit_cost_int AS fallbackInt FROM lc_materials LIMIT 1`)
      .get() as { id: number; fallbackInt: number }
    const materialId = linkedMaterialId(sqlite, 'lc_materials', material.id)
    expect(materialId).not.toBeNull()

    const before = listLcMaterials(sqlite).find((m) => m.id === material.id)!
    expect(before.effectiveUnitCostInt).toBe(material.fallbackInt)

    setCatalogPrice(sqlite, materialId!, 250)
    const after = listLcMaterials(sqlite).find((m) => m.id === material.id)!
    expect(after.effectiveUnitCostInt).toBe(toMoneyInt(250))
    sqlite.close()
  })

  it('الترحيل بيعمل رابط واحد لكل صف ولا بيكرر الخامات', () => {
    const { sqlite } = setup()
    const first = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM cost_material_links`).get() as { cnt: number }
    ensureSchemaAndIndexes(sqlite)
    const second = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM cost_material_links`).get() as { cnt: number }
    expect(second.cnt).toBe(first.cnt)
    sqlite.close()
  })
})
