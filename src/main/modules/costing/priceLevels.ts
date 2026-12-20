import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import { recordPriceChange } from './priceHistory'

/**
 * مستويات التسعير (حل 8): جملة / تجزئة / مصنع / براند.
 *
 * الفكرة: نفس المصفوفة، بهامش مختلف لكل مستوى، والمستوى مربوط بالعميل. فسعر
 * البراند مبيتسربش لوسيط، والخصم بيبقى قاعدة مش مزاج. الهامش هنا هو هامش على
 * السعر (زي باقي المحرك)، والافتراضي صفر لحد ما المستخدم يحدده.
 */

export interface PriceLevelRow {
  id: number
  code: string
  nameAr: string
  marginPct: number
  isDefault: boolean
  sortOrder: number
  /** عدد العملاء اللي على المستوى ده. */
  partiesCount: number
}

export interface PriceLevelSaveInput {
  id?: number
  code: string
  nameAr: string
  marginPct: number
  isDefault?: boolean
  sortOrder?: number
}

export function listPriceLevels(sqlite: Database.Database): PriceLevelRow[] {
  const rows = sqlite
    .prepare(
      `SELECT l.id, l.code, l.name_ar AS nameAr, l.margin_pct_x100 AS marginX100,
              l.is_default AS isDefault, l.sort_order AS sortOrder,
              (SELECT COUNT(*) FROM parties p WHERE p.price_level_id = l.id) AS partiesCount
       FROM price_levels l
       ORDER BY l.sort_order, l.id`
    )
    .all() as Array<{
    id: number
    code: string
    nameAr: string
    marginX100: number
    isDefault: number
    sortOrder: number
    partiesCount: number
  }>

  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    nameAr: row.nameAr,
    marginPct: row.marginX100 / 100,
    isDefault: row.isDefault === 1,
    sortOrder: row.sortOrder,
    partiesCount: row.partiesCount
  }))
}

export function savePriceLevel(
  sqlite: Database.Database,
  actorUserId: number,
  input: PriceLevelSaveInput
): PriceLevelRow {
  const code = input.code.trim().toLowerCase()
  const nameAr = input.nameAr.trim()
  if (!code) throw new Error('كود المستوى مطلوب')
  if (!nameAr) throw new Error('اسم المستوى مطلوب')
  if (!Number.isFinite(input.marginPct) || input.marginPct < 0 || input.marginPct >= 100) {
    throw new Error('الهامش لازم يكون بين 0 و100 غير شامل 100')
  }
  const marginX100 = Math.round(input.marginPct * 100)

  return sqlite.transaction(() => {
    let id = input.id
    if (id) {
      const old = sqlite.prepare(`SELECT * FROM price_levels WHERE id = ?`).get(id)
      if (!old) throw new Error('مستوى التسعير غير موجود')
      sqlite
        .prepare(
          `UPDATE price_levels SET code = ?, name_ar = ?, margin_pct_x100 = ?, is_default = ?, sort_order = ?
           WHERE id = ?`
        )
        .run(code, nameAr, marginX100, input.isDefault ? 1 : 0, input.sortOrder ?? 0, id)
      recordPriceChange(sqlite, actorUserId, {
        entityType: 'price_level',
        entityId: id,
        fieldName: 'margin_pct_x100',
        oldValueInt: (old as { margin_pct_x100: number }).margin_pct_x100,
        newValueInt: marginX100,
        reason: 'تعديل هامش مستوى تسعير'
      })
      writeAuditLog(sqlite, {
        userId: actorUserId,
        action: 'UPDATE_PRICE_LEVEL',
        tableName: 'price_levels',
        recordId: String(id),
        oldValue: old,
        newValue: { code, nameAr, marginX100 }
      })
    } else {
      const info = sqlite
        .prepare(
          `INSERT INTO price_levels (code, name_ar, margin_pct_x100, is_default, sort_order)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(code, nameAr, marginX100, input.isDefault ? 1 : 0, input.sortOrder ?? 0)
      id = Number(info.lastInsertRowid)
      writeAuditLog(sqlite, {
        userId: actorUserId,
        action: 'CREATE_PRICE_LEVEL',
        tableName: 'price_levels',
        recordId: String(id),
        newValue: { code, nameAr, marginX100 }
      })
    }

    if (input.isDefault) {
      sqlite.prepare(`UPDATE price_levels SET is_default = 0 WHERE id <> ?`).run(id)
    }

    const saved = listPriceLevels(sqlite).find((level) => level.id === id)
    if (!saved) throw new Error('مستوى التسعير غير موجود')
    return saved
  })()
}

export function deletePriceLevel(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): { deleted: boolean } {
  const old = sqlite.prepare(`SELECT * FROM price_levels WHERE id = ?`).get(id)
  if (!old) throw new Error('مستوى التسعير غير موجود')
  const used = sqlite
    .prepare(`SELECT COUNT(*) AS count FROM parties WHERE price_level_id = ?`)
    .get(id) as { count: number }
  if (used.count > 0) {
    throw new Error('المستوى ده مربوط بعملاء — انقلهم لمستوى تاني الأول')
  }
  sqlite.prepare(`DELETE FROM price_levels WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_PRICE_LEVEL',
    tableName: 'price_levels',
    recordId: String(id),
    oldValue: old
  })
  return { deleted: true }
}

/** هامش المستوى — بيرجع null لو المستوى مش موجود. */
export function getPriceLevelMargin(sqlite: Database.Database, levelId: number): number | null {
  const row = sqlite
    .prepare(`SELECT margin_pct_x100 AS marginX100 FROM price_levels WHERE id = ?`)
    .get(levelId) as { marginX100: number } | undefined
  return row ? row.marginX100 / 100 : null
}

/**
 * ربط عميل بمستوى تسعير (حل 8). القيمة null بترجع العميل لغير مستوى.
 */
export function assignPartyLevel(
  sqlite: Database.Database,
  actorUserId: number,
  input: { partyId: number; priceLevelId: number | null }
): { partyId: number; priceLevelId: number | null } {
  const party = sqlite.prepare(`SELECT id, price_level_id AS levelId FROM parties WHERE id = ?`).get(input.partyId) as
    | { id: number; levelId: number | null }
    | undefined
  if (!party) throw new Error('العميل غير موجود')
  if (input.priceLevelId !== null) {
    const level = sqlite.prepare(`SELECT id FROM price_levels WHERE id = ?`).get(input.priceLevelId)
    if (!level) throw new Error('مستوى التسعير غير موجود')
  }
  sqlite.prepare(`UPDATE parties SET price_level_id = ? WHERE id = ?`).run(input.priceLevelId, input.partyId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ASSIGN_PARTY_PRICE_LEVEL',
    tableName: 'parties',
    recordId: String(input.partyId),
    oldValue: { priceLevelId: party.levelId },
    newValue: { priceLevelId: input.priceLevelId }
  })
  return { partyId: input.partyId, priceLevelId: input.priceLevelId }
}

/** عملاء على مستوى معيّن (أو كل العملاء مع مستواهم) — للشاشة. */
export function listPartyLevels(sqlite: Database.Database): Array<{
  partyId: number
  name: string
  code: string
  priceLevelId: number | null
}> {
  return sqlite
    .prepare(
      `SELECT id AS partyId, name, code, price_level_id AS priceLevelId
       FROM parties WHERE status = 'active' ORDER BY name LIMIT 500`
    )
    .all() as Array<{ partyId: number; name: string; code: string; priceLevelId: number | null }>
}
