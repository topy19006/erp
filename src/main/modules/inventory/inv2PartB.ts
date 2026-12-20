import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt, fromQtyInt, MONEY_SCALE, multiplyQtyByMoney, toQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import { addCostLayer, consumeCostLayers, getInventoryCostMethod, getLayerUnitCostInt } from './costLayers'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function listInvBins(sqlite: Database.Database, locationId?: number) {
  return locationId
    ? sqlite
        .prepare(
          `SELECT b.id, b.location_id AS locationId, sl.name_ar AS locationName,
                  b.bin_code AS binCode, b.description
           FROM inv_bins b
           JOIN stock_locations sl ON sl.id = b.location_id
           WHERE b.location_id = ? AND b.is_active = 1
           ORDER BY b.bin_code ASC`
        )
        .all(locationId)
    : sqlite
        .prepare(
          `SELECT b.id, b.location_id AS locationId, sl.name_ar AS locationName,
                  b.bin_code AS binCode, b.description
           FROM inv_bins b
           JOIN stock_locations sl ON sl.id = b.location_id
           WHERE b.is_active = 1
           ORDER BY sl.id ASC, b.bin_code ASC`
        )
        .all()
}

export function saveInvBin(
  sqlite: Database.Database,
  actorUserId: number,
  input: { locationCode: string; binCode: string; description?: string }
) {
  const loc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = ?`)
    .get(input.locationCode) as { id: number } | undefined
  if (!loc) throw new Error('المخزن غير موجود')
  const res = sqlite
    .prepare(`INSERT INTO inv_bins (location_id, bin_code, description, is_active) VALUES (?, ?, ?, 1)`)
    .run(loc.id, input.binCode.trim(), input.description ?? '')
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_BIN_CREATE',
    tableName: 'inv_bins',
    recordId: String(res.lastInsertRowid),
    newValue: input
  })
  return { id: Number(res.lastInsertRowid) }
}

export function transferBetweenBins(
  sqlite: Database.Database,
  actorUserId: number,
  input: { itemId: number; fromBinId: number; toBinId: number; qty: number }
) {
  // Bin-to-bin transfer inside the same warehouse has NO accounting effect
  sqlite
    .prepare(`UPDATE items SET default_bin_id = ? WHERE id = ?`)
    .run(input.toBinId, input.itemId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_BIN_TRANSFER',
    tableName: 'inv_bins',
    recordId: String(input.itemId),
    newValue: input
  })
}

export function createCountSession(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    locationCode: string
    ownerType?: 'own' | 'customer'
    binId?: number | null
    isBlind: boolean
  }
) {
  const loc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = ?`)
    .get(input.locationCode) as { id: number } | undefined
  if (!loc) throw new Error('المخزن غير موجود')

  const owner = input.ownerType ?? 'own'
  const yr = new Date().getFullYear()
  const seq = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(session_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM inv_count_sessions WHERE session_number LIKE ?`
    )
    .get(`CNT-${yr}-%`) as { nextSeq: number }
  const sessionNumber = `CNT-${yr}-${String(seq.nextSeq).padStart(4, '0')}`
  const nowIso = new Date().toISOString()

  const tx = sqlite.transaction(() => {
    const res = sqlite
      .prepare(
        `INSERT INTO inv_count_sessions
           (session_number, location_id, owner_type, bin_id, is_blind, status, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`
      )
      .run(sessionNumber, loc.id, owner, input.binId ?? null, input.isBlind ? 1 : 0, actorUserId, nowIso)
    const sessionId = Number(res.lastInsertRowid)

    const balances = sqlite
      .prepare(
        `SELECT sb.item_id AS itemId, COALESCE(SUM(sb.qty_int), 0) AS qtyInt
         FROM stock_balances sb
         JOIN items i ON i.id = sb.item_id
         WHERE sb.location_id = ? AND sb.owner_type = ? AND i.deleted_at IS NULL
           AND (? IS NULL OR i.default_bin_id = ?)
         GROUP BY sb.item_id`
      )
      .all(loc.id, owner, input.binId ?? null, input.binId ?? null) as Array<{
      itemId: number
      qtyInt: number
    }>

    const insL = sqlite.prepare(
      `INSERT INTO inv_count_lines (session_id, item_id, bin_id, system_qty_int, counted_qty_int, variance_qty_int)
       VALUES (?, ?, ?, ?, NULL, 0)`
    )
    for (const b of balances) {
      insL.run(sessionId, b.itemId, input.binId ?? null, b.qtyInt)
    }

    return { sessionId, sessionNumber }
  })
  return tx()
}

export function getCountSession(sqlite: Database.Database, sessionId: number) {
  const s = sqlite
    .prepare(
      `SELECT cs.id, cs.session_number AS sessionNumber, cs.location_id AS locationId,
              sl.name_ar AS locationName, cs.owner_type AS ownerType,
              cs.is_blind AS isBlind, cs.status, cs.created_at AS createdAt
       FROM inv_count_sessions cs
       JOIN stock_locations sl ON sl.id = cs.location_id
       WHERE cs.id = ?`
    )
    .get(sessionId) as
    | {
        id: number
        sessionNumber: string
        locationId: number
        locationName: string
        ownerType: string
        isBlind: number
        status: string
        createdAt: string
      }
    | undefined
  if (!s) throw new Error('جلسة الجرد غير موجودة')

  const hideSystem = Boolean(s.isBlind) && s.status === 'open'
  const lines = sqlite
    .prepare(
      `SELECT cl.id, cl.item_id AS itemId, i.code, i.sku, i.name AS itemName, i.unit,
              cl.system_qty_int AS systemQtyInt, cl.counted_qty_int AS countedQtyInt,
              cl.variance_qty_int AS varianceQtyInt, cl.variance_reason AS varianceReason
       FROM inv_count_lines cl
       JOIN items i ON i.id = cl.item_id
       WHERE cl.session_id = ?`
    )
    .all(sessionId) as Array<{
    id: number
    itemId: number
    code: string
    sku: string
    itemName: string
    unit: string
    systemQtyInt: number
    countedQtyInt: number | null
    varianceQtyInt: number
    varianceReason: string
  }>

  return {
    ...s,
    isBlind: Boolean(s.isBlind),
    lines: lines.map((l) => ({
      ...l,
      systemQtyInt: hideSystem ? null : l.systemQtyInt,
      varianceQtyInt: hideSystem ? null : l.varianceQtyInt
    }))
  }
}

export function recordCountEntry(
  sqlite: Database.Database,
  sessionId: number,
  itemId: number,
  countedQty: number,
  varianceReason?: string
) {
  const s = sqlite
    .prepare(`SELECT status FROM inv_count_sessions WHERE id = ?`)
    .get(sessionId) as { status: string } | undefined
  if (!s) throw new Error('جلسة الجرد غير موجودة')
  if (s.status !== 'open') throw new Error('جلسة الجرد مقفولة بعد الاعتماد')

  const line = sqlite
    .prepare(`SELECT id, system_qty_int AS sysInt FROM inv_count_lines WHERE session_id = ? AND item_id = ?`)
    .get(sessionId, itemId) as { id: number; sysInt: number } | undefined
  if (!line) throw new Error('الصنف غير مدرج في جلسة الجرد')

  const countedInt = toQtyInt(countedQty)
  const varianceInt = countedInt - line.sysInt
  sqlite
    .prepare(
      `UPDATE inv_count_lines SET counted_qty_int = ?, variance_qty_int = ?, variance_reason = ? WHERE id = ?`
    )
    .run(countedInt, varianceInt, varianceReason ?? '', line.id)
}

export function approveCountSession(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  sessionId: number
) {
  if (actorRole !== 'admin' && actorRole !== 'manager') {
    throw new Error('اعتماد الجرد متاح للمدير أو المسؤول فقط')
  }
  const s = sqlite
    .prepare(
      `SELECT id, session_number AS sessionNumber, location_id AS locationId, owner_type AS ownerType, status
       FROM inv_count_sessions WHERE id = ?`
    )
    .get(sessionId) as
    | { id: number; sessionNumber: string; locationId: number; ownerType: 'own' | 'customer'; status: string }
    | undefined
  if (!s) throw new Error('جلسة الجرد غير موجودة')
  if (s.status !== 'open') throw new Error('تم اعتماد هذه الجلسة مسبقاً')

  const lines = sqlite
    .prepare(
      `SELECT cl.id, cl.item_id AS itemId, cl.system_qty_int AS sysInt, cl.counted_qty_int AS countedInt,
              cl.variance_qty_int AS varInt, cl.variance_reason AS reason, i.avg_cost_int AS avgCostInt
       FROM inv_count_lines cl
       JOIN items i ON i.id = cl.item_id
       WHERE cl.session_id = ?`
    )
    .all(sessionId) as Array<{
    id: number
    itemId: number
    sysInt: number
    countedInt: number | null
    varInt: number
    reason: string
    avgCostInt: number
  }>

  const nowIso = new Date().toISOString()
  const costMethod = getInventoryCostMethod(sqlite)
  const tx = sqlite.transaction(() => {
    let netAdjValueInt = 0

    for (const l of lines) {
      if (l.countedInt === null || l.varInt === 0) continue

      sqlite
        .prepare(
          `UPDATE stock_balances SET qty_int = qty_int + ?, updated_at = ?
           WHERE item_id = ? AND location_id = ? AND owner_type = ?`
        )
        .run(l.varInt, nowIso, l.itemId, s.locationId, s.ownerType)

      sqlite
        .prepare(
          `INSERT INTO stock_movements
             (item_id, location_id, owner_type, movement_type, qty_int, unit_cost_int, delivery_note_no, reason, created_by_user_id, created_at)
           VALUES (?, ?, ?, 'adjustment', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          l.itemId,
          s.locationId,
          s.ownerType,
          l.varInt,
          s.ownerType === 'own' ? l.avgCostInt : 0,
          s.sessionNumber,
          l.reason || 'تسوية جرد',
          actorUserId,
          nowIso
        )

      if (s.ownerType === 'own') {
        // FIFO: الزيادة بتفتح طبقة بسعر الطبقات الحالي، والعجز بيستهلك من الأقدم
        let lineVal = fromQtyInt(l.varInt)
          .mul(fromMoneyInt(l.avgCostInt))
          .mul(MONEY_SCALE)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
        if (costMethod === 'fifo') {
          if (l.varInt > 0) {
            const unitCostInt = getLayerUnitCostInt(sqlite, l.itemId, l.avgCostInt)
            addCostLayer(sqlite, {
              itemId: l.itemId,
              qtyInt: l.varInt,
              unitCostInt,
              sourceType: 'adjustment',
              createdAt: nowIso
            })
            lineVal = multiplyQtyByMoney(l.varInt, unitCostInt)
          } else {
            lineVal = -consumeCostLayers(sqlite, l.itemId, Math.abs(l.varInt), l.avgCostInt).totalCostInt
          }
        }
        netAdjValueInt += lineVal
      }

      writeAuditLog(sqlite, {
        userId: actorUserId,
        action: 'INV2_COUNT_VARIANCE',
        tableName: 'inv_count_lines',
        recordId: String(l.id),
        newValue: { itemId: l.itemId, varianceInt: l.varInt, reason: l.reason }
      })
    }

    if (s.ownerType === 'own' && netAdjValueInt !== 0) {
      const absVal = Math.abs(netAdjValueInt)
      postSystemJournalEntry(sqlite, {
        journalType: 'system',
        description: `تسوية فروقات جرد ${s.sessionNumber}`,
        referenceType: 'inv_count',
        referenceId: String(sessionId),
        lines:
          netAdjValueInt > 0
            ? [
                { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: absVal, creditInt: 0 },
                { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: 0, creditInt: absVal }
              ]
            : [
                { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: absVal, creditInt: 0 },
                { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: absVal }
              ]
      })
    }

    sqlite
      .prepare(`UPDATE inv_count_sessions SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?`)
      .run(actorUserId, nowIso, sessionId)
  })
  tx()
}

export function getCycleCountSuggestions(sqlite: Database.Database) {
  const days = getSettingNum(sqlite, 'inv_cycle_count_days', 30)
  return sqlite
    .prepare(
      `SELECT i.id, i.code, i.sku, i.name,
              MAX(cs.approved_at) AS lastCountedAt
       FROM items i
       LEFT JOIN inv_count_lines cl ON cl.item_id = i.id
       LEFT JOIN inv_count_sessions cs ON cs.id = cl.session_id AND cs.status = 'approved'
       WHERE i.deleted_at IS NULL AND i.is_active = 1
       GROUP BY i.id
       HAVING lastCountedAt IS NULL OR julianday('now') - julianday(lastCountedAt) >= ?`
    )
    .all(days)
}

export function addInvOffcut(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    itemId: number
    locationCode: string
    ownerType: 'own' | 'customer'
    ownerCustomerId?: number | null
    widthMm: number
    lengthMm: number
  }
) {
  const loc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = ?`)
    .get(input.locationCode) as { id: number } | undefined
  if (!loc) throw new Error('المخزن غير موجود')
  const res = sqlite
    .prepare(
      `INSERT INTO inv_offcuts (item_id, location_id, owner_type, owner_customer_id, width_mm, length_mm, is_usable, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      input.itemId,
      loc.id,
      input.ownerType,
      input.ownerCustomerId ?? null,
      input.widthMm,
      input.lengthMm,
      new Date().toISOString()
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_OFFCUT_ADD',
    tableName: 'inv_offcuts',
    recordId: String(res.lastInsertRowid),
    newValue: input
  })
  return { id: Number(res.lastInsertRowid) }
}

export function resolveScanBarcode(sqlite: Database.Database, rawCode: string) {
  const code = rawCode.trim()
  if (!code) return null

  const item = sqlite
    .prepare(
      `SELECT id, code, sku, name, unit FROM items
       WHERE (code = ? OR sku = ? OR barcode = ?) AND deleted_at IS NULL LIMIT 1`
    )
    .get(code, code, code) as { id: number; code: string; sku: string; name: string; unit: string } | undefined
  if (item) return { kind: 'item' as const, ...item }

  const lot = sqlite
    .prepare(
      `SELECT l.id, l.lot_no AS lotNo, l.item_id AS itemId, i.name AS itemName, l.qty_int AS qtyInt
       FROM inv_lots l JOIN items i ON i.id = l.item_id WHERE l.lot_no = ? LIMIT 1`
    )
    .get(code) as { id: number; lotNo: string; itemId: number; itemName: string; qtyInt: number } | undefined
  if (lot) return { kind: 'lot' as const, ...lot }

  const roll = sqlite
    .prepare(
      `SELECT r.id, r.roll_no AS rollNo, r.item_id AS itemId, i.name AS itemName, r.qty_int AS qtyInt
       FROM fabric_rolls r JOIN items i ON i.id = r.item_id WHERE r.roll_no = ? LIMIT 1`
    )
    .get(code) as { id: number; rollNo: string; itemId: number; itemName: string; qtyInt: number } | undefined
  if (roll) return { kind: 'roll' as const, ...roll }

  const bin = sqlite
    .prepare(
      `SELECT b.id, b.bin_code AS binCode, b.location_id AS locationId
       FROM inv_bins b WHERE b.bin_code = ? AND b.is_active = 1 LIMIT 1`
    )
    .get(code) as { id: number; binCode: string; locationId: number } | undefined
  if (bin) return { kind: 'bin' as const, ...bin }

  return null
}
