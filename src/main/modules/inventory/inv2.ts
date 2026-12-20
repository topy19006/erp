import Decimal from 'decimal.js'
import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import {
  fromMoneyInt,
  fromQtyInt,
  MONEY_SCALE,
  multiplyQtyByMoney,
  toMoneyInt,
  toQtyInt
} from '@shared/money'
import { convertUnitCostToBase, convertUnitQty } from '@shared/units'
import { writeAuditLog } from '@main/services/audit'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import { computeWeightedAvgCostInt } from './service'
import { addCostLayer, getInventoryCostMethod } from './costLayers'

function getSettingStr(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? row.value : fallback
}

export function nextItemCode(sqlite: Database.Database): string {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(code, 5) AS INTEGER)), 0) + 1 AS nextSeq
       FROM items WHERE code LIKE 'ITM-%'`
    )
    .get() as { nextSeq: number }
  return `ITM-${String(row.nextSeq).padStart(4, '0')}`
}

export function listInvCategories(sqlite: Database.Database) {
  return sqlite
    .prepare(`SELECT id, name, parent_id AS parentId, created_at AS createdAt FROM inv_categories ORDER BY id ASC`)
    .all() as Array<{ id: number; name: string; parentId: number | null; createdAt: string }>
}

export function saveInvCategory(
  sqlite: Database.Database,
  input: { id?: number; name: string; parentId?: number | null }
) {
  if (input.id) {
    sqlite
      .prepare(`UPDATE inv_categories SET name = ?, parent_id = ? WHERE id = ?`)
      .run(input.name, input.parentId ?? null, input.id)
    return { id: input.id }
  }
  const res = sqlite
    .prepare(`INSERT INTO inv_categories (name, parent_id, created_at) VALUES (?, ?, ?)`)
    .run(input.name, input.parentId ?? null, new Date().toISOString())
  return { id: Number(res.lastInsertRowid) }
}

export interface SaveItemMasterInput {
  id?: number
  sku: string
  name: string
  unit: string
  category?: string
  categoryId?: number | null
  itemType?: string
  trackingMode?: 'none' | 'roll' | 'lot'
  minQty?: number
  maxQty?: number
  reorderQty?: number
  leadTimeDays?: number
  defaultLocationId?: number | null
  defaultSupplierId?: number | null
  defaultBinId?: number | null
  purchasePrice?: number
  shelfLifeDays?: number | null
  photoPath?: string
  barcode?: string
  notes?: string
  units?: Array<{ unitName: string; unitRole: 'purchase' | 'issue' | 'both'; factorToBase: number }>
}

export function saveItemMaster(
  sqlite: Database.Database,
  actorUserId: number,
  input: SaveItemMasterInput
) {
  const nowIso = new Date().toISOString()
  const mode = input.trackingMode ?? 'none'
  const trackedByRoll = mode === 'roll' ? 1 : 0

  const tx = sqlite.transaction(() => {
    let itemId = input.id
    if (itemId) {
      sqlite
        .prepare(
          `UPDATE items
           SET sku = ?, name = ?, unit = ?, category = ?, category_id = ?, item_type = ?,
               tracking_mode = ?, tracked_by_roll = ?, min_qty_int = ?, max_qty_int = ?,
               reorder_qty_int = ?, lead_time_days = ?, default_location_id = ?,
               default_supplier_id = ?, default_bin_id = ?, purchase_price_int = ?,
               shelf_life_days = ?, photo_path = ?, barcode = ?, notes = ?
           WHERE id = ?`
        )
        .run(
          input.sku,
          input.name,
          input.unit,
          input.category ?? 'general',
          input.categoryId ?? null,
          input.itemType ?? 'fabric',
          mode,
          trackedByRoll,
          toQtyInt(input.minQty ?? 0),
          toQtyInt(input.maxQty ?? 0),
          toQtyInt(input.reorderQty ?? 0),
          input.leadTimeDays ?? 7,
          input.defaultLocationId ?? null,
          input.defaultSupplierId ?? null,
          input.defaultBinId ?? null,
          toMoneyInt(input.purchasePrice ?? 0),
          input.shelfLifeDays ?? null,
          input.photoPath ?? '',
          input.barcode ?? '',
          input.notes ?? '',
          itemId
        )
    } else {
      const code = nextItemCode(sqlite)
      const res = sqlite
        .prepare(
          `INSERT INTO items
             (code, sku, name, unit, category, category_id, item_type, tracking_mode, tracked_by_roll,
              current_qty_int, min_qty_int, max_qty_int, reorder_qty_int, lead_time_days,
              default_location_id, default_supplier_id, default_bin_id, purchase_price_int,
              shelf_life_days, photo_path, barcode,
              is_active, notes, avg_cost_int, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?)`
        )
        .run(
          code,
          input.sku,
          input.name,
          input.unit,
          input.category ?? 'general',
          input.categoryId ?? null,
          input.itemType ?? 'fabric',
          mode,
          trackedByRoll,
          toQtyInt(input.minQty ?? 0),
          toQtyInt(input.maxQty ?? 0),
          toQtyInt(input.reorderQty ?? 0),
          input.leadTimeDays ?? 7,
          input.defaultLocationId ?? null,
          input.defaultSupplierId ?? null,
          input.defaultBinId ?? null,
          toMoneyInt(input.purchasePrice ?? 0),
          input.shelfLifeDays ?? null,
          input.photoPath ?? '',
          input.barcode || code,
          input.notes ?? '',
          nowIso
        )
      itemId = Number(res.lastInsertRowid)
    }

    if (input.units) {
      sqlite.prepare(`DELETE FROM inv_item_units WHERE item_id = ?`).run(itemId)
      const insU = sqlite.prepare(
        `INSERT INTO inv_item_units (item_id, unit_name, unit_role, factor_to_base_x1000) VALUES (?, ?, ?, ?)`
      )
      for (const u of input.units) {
        insU.run(itemId, u.unitName, u.unitRole, Math.round(u.factorToBase * 1000))
      }
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'INV2_ITEM_UPDATE' : 'INV2_ITEM_CREATE',
      tableName: 'items',
      recordId: String(itemId),
      newValue: { sku: input.sku, name: input.name }
    })

    return { id: itemId }
  })

  return tx()
}

export function archiveItem(sqlite: Database.Database, actorUserId: number, itemId: number) {
  const now = new Date().toISOString()
  sqlite.prepare(`UPDATE items SET is_active = 0, deleted_at = ? WHERE id = ?`).run(now, itemId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_ITEM_ARCHIVE',
    tableName: 'items',
    recordId: String(itemId)
  })
}

export interface ItemMasterRowDto {
  id: number
  code: string
  sku: string
  name: string
  unit: string
  category: string
  itemType: string
  trackingMode: string
  currentQtyInt: number
  minQtyInt: number
  maxQtyInt: number
  reorderQtyInt: number
  avgCostInt: number | null
  parentItemId: number | null
  variantAttrsJson: string
  barcode: string
  defaultSupplierId: number | null
  defaultBinId: number | null
  /** سعر الشراء اللي بيدخله المستخدم (مش متوسط التكلفة). */
  purchasePriceInt: number | null
  isActive: number
}

export function listItemMaster(sqlite: Database.Database, role: UserRole): ItemMasterRowDto[] {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT id, code, sku, name, unit, category, item_type AS itemType, tracking_mode AS trackingMode,
              current_qty_int AS currentQtyInt, min_qty_int AS minQtyInt, max_qty_int AS maxQtyInt,
              reorder_qty_int AS reorderQtyInt, avg_cost_int AS avgCostInt,
              parent_item_id AS parentItemId, variant_attrs_json AS variantAttrsJson,
              barcode, default_supplier_id AS defaultSupplierId, default_bin_id AS defaultBinId,
              purchase_price_int AS purchasePriceInt, is_active AS isActive
       FROM items
       WHERE deleted_at IS NULL AND is_active = 1
       ORDER BY id DESC`
    )
    .all() as Array<Omit<ItemMasterRowDto, 'avgCostInt' | 'purchasePriceInt'> & {
    avgCostInt: number
    purchasePriceInt: number
  }>

  return rows.map((r) => ({
    ...r,
    avgCostInt: showCost ? r.avgCostInt : null,
    purchasePriceInt: showCost ? r.purchasePriceInt : null
  }))
}

export function generateItemVariants(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    parentItemId: number
    colors: string[]
    sizes: string[]
  }
) {
  const parent = sqlite
    .prepare(
      `SELECT id, sku, name, unit, category, category_id AS categoryId, item_type AS itemType,
              tracking_mode AS trackingMode, tracked_by_roll AS trackedByRoll,
              min_qty_int AS minQtyInt, max_qty_int AS maxQtyInt, reorder_qty_int AS reorderQtyInt,
              default_location_id AS defaultLocationId, default_supplier_id AS defaultSupplierId
       FROM items WHERE id = ?`
    )
    .get(input.parentItemId) as
    | {
        id: number
        sku: string
        name: string
        unit: string
        category: string
        categoryId: number | null
        itemType: string
        trackingMode: string
        trackedByRoll: number
        minQtyInt: number
        maxQtyInt: number
        reorderQtyInt: number
        defaultLocationId: number | null
        defaultSupplierId: number | null
      }
    | undefined
  if (!parent) throw new Error('الصنف الأب غير موجود')

  const colors = input.colors.length > 0 ? input.colors : ['قياسي']
  const sizes = input.sizes.length > 0 ? input.sizes : ['موحد']
  const createdIds: number[] = []
  const nowIso = new Date().toISOString()

  const tx = sqlite.transaction(() => {
    for (const color of colors) {
      for (const size of sizes) {
        const code = nextItemCode(sqlite)
        const varSku = `${parent.sku}-${color}-${size}`
        const varName = `${parent.name} (${color} / ${size})`
        const attrs = JSON.stringify({ color, size })
        const res = sqlite
          .prepare(
            `INSERT INTO items
               (code, sku, name, unit, category, category_id, item_type, tracking_mode, tracked_by_roll,
                current_qty_int, min_qty_int, max_qty_int, reorder_qty_int, default_location_id,
                default_supplier_id, parent_item_id, variant_attrs_json, barcode, is_active, avg_cost_int, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
          )
          .run(
            code,
            varSku,
            varName,
            parent.unit,
            parent.category,
            parent.categoryId,
            parent.itemType,
            parent.trackingMode,
            parent.trackedByRoll,
            parent.minQtyInt,
            parent.maxQtyInt,
            parent.reorderQtyInt,
            parent.defaultLocationId,
            parent.defaultSupplierId,
            parent.id,
            attrs,
            code,
            nowIso
          )
        createdIds.push(Number(res.lastInsertRowid))
      }
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'INV2_GENERATE_VARIANTS',
      tableName: 'items',
      recordId: String(parent.id),
      newValue: { count: createdIds.length }
    })
  })
  tx()
  return { createdIds }
}

export function issueFromLotsFefo(
  sqlite: Database.Database,
  input: {
    itemId: number
    locationId: number
    ownerType: 'own' | 'customer'
    ownerCustomerId?: number | null
    qtyBaseNeeded: number
    manualLotId?: number | null
  }
) {
  let neededInt = toQtyInt(input.qtyBaseNeeded)
  const lots = input.manualLotId
    ? (sqlite
        .prepare(
          `SELECT id, lot_no AS lotNo, expiry_date AS expiryDate, qty_int AS qtyInt
           FROM inv_lots WHERE id = ? AND qty_int > 0`
        )
        .all(input.manualLotId) as Array<{
        id: number
        lotNo: string
        expiryDate: string | null
        qtyInt: number
      }>)
    : (sqlite
        .prepare(
          `SELECT id, lot_no AS lotNo, expiry_date AS expiryDate, qty_int AS qtyInt
           FROM inv_lots
           WHERE item_id = ? AND location_id = ? AND owner_type = ? AND qty_int > 0
           ORDER BY CASE WHEN expiry_date IS NULL OR expiry_date = '' THEN 1 ELSE 0 END ASC,
                    expiry_date ASC, id ASC`
        )
        .all(input.itemId, input.locationId, input.ownerType) as Array<{
        id: number
        lotNo: string
        expiryDate: string | null
        qtyInt: number
      }>)

  const consumed: Array<{ lotId: number; lotNo: string; qtyBaseInt: number }> = []
  for (const lot of lots) {
    if (neededInt <= 0) break
    const takeInt = Math.min(neededInt, lot.qtyInt)
    sqlite.prepare(`UPDATE inv_lots SET qty_int = qty_int - ? WHERE id = ?`).run(takeInt, lot.id)
    consumed.push({ lotId: lot.id, lotNo: lot.lotNo, qtyBaseInt: takeInt })
    neededInt -= takeInt
  }

  if (neededInt > 0) {
    throw new Error('رصيد التشغيلات (Lots) غير كافٍ للصرف المطلوب')
  }
  return consumed
}

export function checkFabricDyeLotMismatch(sqlite: Database.Database, rollIds: number[]) {
  if (rollIds.length <= 1) {
    return { hasMismatch: false, mode: 'ok' as const, dyeLots: [] as string[], message: '' }
  }
  const placeholders = rollIds.map(() => '?').join(',')
  const rows = sqlite
    .prepare(`SELECT DISTINCT color_lot AS dyeLot FROM fabric_rolls WHERE id IN (${placeholders})`)
    .all(...rollIds) as Array<{ dyeLot: string }>
  const dyeLots = rows.map((r) => r.dyeLot).filter((d) => d.trim() !== '')
  const hasMismatch = dyeLots.length > 1
  if (!hasMismatch) {
    return { hasMismatch: false, mode: 'ok' as const, dyeLots, message: '' }
  }

  const mode = getSettingStr(sqlite, 'inv_dye_lot_mode', 'warn') as 'warn' | 'block'
  const message = `تحذير اختلاف لوط الصباغة (Dye Lot): ${dyeLots.join(' / ')}`
  if (mode === 'block') {
    throw new Error(`ممنوع الصرف: ${message}`)
  }
  return { hasMismatch: true, mode, dyeLots, message }
}

export function allocateLandedCost(
  lines: Array<{ lineValueInt: number; weightKgInt: number; qtyBaseInt: number }>,
  totalLandedCostInt: number,
  method: 'value' | 'weight' | 'qty'
): number[] {
  if (lines.length === 0 || totalLandedCostInt <= 0) return lines.map(() => 0)
  const weights = lines.map((l) =>
    method === 'value' ? l.lineValueInt : method === 'weight' ? l.weightKgInt : l.qtyBaseInt
  )
  const sumW = weights.reduce((a, b) => a + b, 0)
  if (sumW <= 0) {
    // Fallback equal split
    const base = Math.floor(totalLandedCostInt / lines.length)
    return lines.map((_, idx) =>
      idx === lines.length - 1 ? totalLandedCostInt - base * (lines.length - 1) : base
    )
  }

  let running = 0
  return weights.map((w, idx) => {
    if (idx === weights.length - 1) return Math.max(0, totalLandedCostInt - running)
    const alloc = new Decimal(totalLandedCostInt)
      .mul(w)
      .div(sumW)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
    running += alloc
    return alloc
  })
}

export interface CreateReceiptInput {
  supplierId?: number | null
  poId?: number | null
  ownerType: 'own' | 'customer'
  ownerCustomerId?: number | null
  deliveryNoteNo?: string
  landedCostMethod?: 'value' | 'weight' | 'qty'
  landedCostTotalEgp?: number
  notes?: string
  lines: Array<{
    itemId: number
    unitName: string
    factorToBase: number
    receivedQty: number
    acceptedQty: number
    rejectedQty: number
    rejectReason?: string
    unitPriceEgp: number
    weightKg?: number
    lotNo?: string
    supplierLot?: string
    expiryDate?: string
    fabricActualWidthCm?: number
    fabricActualLengthM?: number
    fabricDefectsCount?: number
    fabricShrinkagePct?: number
    shadeCheckPassed?: boolean
  }>
}

export function createAndInspectReceipt(
  sqlite: Database.Database,
  actorUserId: number,
  input: CreateReceiptInput
) {
  if (input.lines.length === 0) throw new Error('يجب إضافة بند واحد على الأقل للاستلام')
  const yr = new Date().getFullYear()
  const seqRow = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(receipt_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM inv_receipts WHERE receipt_number LIKE ?`
    )
    .get(`REC-${yr}-%`) as { nextSeq: number }
  const receiptNumber = `REC-${yr}-${String(seqRow.nextSeq).padStart(4, '0')}`
  const landedTotalInt = toMoneyInt(input.landedCostTotalEgp ?? 0)
  const method = input.landedCostMethod ?? 'value'

  const metrics = input.lines.map((l) => {
    const accBaseInt = toQtyInt(convertUnitQty(l.acceptedQty, l.factorToBase, 'to_base'))
    const lineValInt = toMoneyInt(new Decimal(l.acceptedQty).mul(l.unitPriceEgp))
    return {
      lineValueInt: lineValInt,
      weightKgInt: toQtyInt(l.weightKg ?? 0),
      qtyBaseInt: accBaseInt
    }
  })
  const allocs = allocateLandedCost(metrics, landedTotalInt, method)

  const tx = sqlite.transaction(() => {
    const recRes = sqlite
      .prepare(
        `INSERT INTO inv_receipts
           (receipt_number, po_id, supplier_id, owner_type, owner_customer_id, delivery_note_no,
            status, landed_cost_method, landed_cost_total_int, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'inspected', ?, ?, ?, ?, ?)`
      )
      .run(
        receiptNumber,
        input.poId ?? null,
        input.supplierId ?? null,
        input.ownerType,
        input.ownerCustomerId ?? null,
        input.deliveryNoteNo ?? '',
        method,
        landedTotalInt,
        input.notes ?? '',
        actorUserId,
        new Date().toISOString()
      )
    const receiptId = Number(recRes.lastInsertRowid)

    const insLine = sqlite.prepare(
      `INSERT INTO inv_receipt_lines
         (receipt_id, item_id, unit_name, factor_to_base_x1000, received_qty_int, accepted_qty_int,
          rejected_qty_int, reject_reason, unit_price_int, weight_kg_int, allocated_landed_cost_int,
          lot_no, supplier_lot, expiry_date, fabric_actual_width_cm, fabric_actual_length_m,
          fabric_defects_count, fabric_shrinkage_pct_x100, shade_check_passed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    input.lines.forEach((l, idx) => {
      insLine.run(
        receiptId,
        l.itemId,
        l.unitName,
        Math.round(l.factorToBase * 1000),
        toQtyInt(l.receivedQty),
        toQtyInt(l.acceptedQty),
        toQtyInt(l.rejectedQty),
        l.rejectReason ?? '',
        toMoneyInt(l.unitPriceEgp),
        toQtyInt(l.weightKg ?? 0),
        allocs[idx] ?? 0,
        l.lotNo ?? '',
        l.supplierLot ?? '',
        l.expiryDate ?? null,
        l.fabricActualWidthCm ?? null,
        l.fabricActualLengthM ?? null,
        l.fabricDefectsCount ?? null,
        l.fabricShrinkagePct !== undefined ? Math.round(l.fabricShrinkagePct * 100) : null,
        l.shadeCheckPassed === undefined ? null : l.shadeCheckPassed ? 1 : 0
      )
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'INV2_RECEIPT_INSPECT',
      tableName: 'inv_receipts',
      recordId: String(receiptId),
      newValue: { receiptNumber, landedTotalInt }
    })

    return { receiptId, receiptNumber, allocatedLandedCostsInt: allocs }
  })
  return tx()
}

export function postReceipt(sqlite: Database.Database, actorUserId: number, receiptId: number) {
  const rec = sqlite
    .prepare(
      `SELECT id, receipt_number AS receiptNumber, po_id AS poId, supplier_id AS supplierId,
              owner_type AS ownerType, owner_customer_id AS ownerCustomerId,
              delivery_note_no AS deliveryNoteNo, status, landed_cost_total_int AS landedCostTotalInt
       FROM inv_receipts WHERE id = ?`
    )
    .get(receiptId) as
    | {
        id: number
        receiptNumber: string
        poId: number | null
        supplierId: number | null
        ownerType: 'own' | 'customer'
        ownerCustomerId: number | null
        deliveryNoteNo: string
        status: string
        landedCostTotalInt: number
      }
    | undefined
  if (!rec) throw new Error('مستند الاستلام غير موجود')
  if (rec.status === 'posted') throw new Error('تم ترحيل هذا الاستلام مسبقاً وهو مقفول — استخدم تسوية')

  const lines = sqlite
    .prepare(
      `SELECT id, item_id AS itemId, factor_to_base_x1000 AS factorX1000,
              accepted_qty_int AS acceptedInt, rejected_qty_int AS rejectedInt,
              reject_reason AS rejectReason, unit_price_int AS unitPriceInt,
              allocated_landed_cost_int AS allocLandedInt, lot_no AS lotNo,
              supplier_lot AS supplierLot, expiry_date AS expiryDate
       FROM inv_receipt_lines WHERE receipt_id = ?`
    )
    .all(receiptId) as Array<{
    id: number
    itemId: number
    factorX1000: number
    acceptedInt: number
    rejectedInt: number
    rejectReason: string
    unitPriceInt: number
    allocLandedInt: number
    lotNo: string
    supplierLot: string
    expiryDate: string | null
  }>

  const mainLoc = sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN'`).get() as {
    id: number
  }
  const nowIso = new Date().toISOString()

  const tx = sqlite.transaction(() => {
    let totalOwnStockValueInt = 0
    const supplierReturns: number[] = []

    for (const l of lines) {
      const factor = l.factorX1000 / 1000
      const acceptedUnitQty = fromQtyInt(l.acceptedInt)
      const acceptedBaseQtyDec = convertUnitQty(acceptedUnitQty, factor, 'to_base')
      const acceptedBaseInt = toQtyInt(acceptedBaseQtyDec)

      const rejectedBaseInt = toQtyInt(convertUnitQty(fromQtyInt(l.rejectedInt), factor, 'to_base'))
      if (rejectedBaseInt > 0) {
        const retNum = `RET-${rec.receiptNumber}-${l.id}`
        const retRes = sqlite
          .prepare(
            `INSERT INTO inv_supplier_returns
               (return_number, receipt_id, supplier_id, item_id, qty_base_int, reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(retNum, receiptId, rec.supplierId, l.itemId, rejectedBaseInt, l.rejectReason, nowIso)
        supplierReturns.push(Number(retRes.lastInsertRowid))
      }

      if (acceptedBaseInt <= 0) continue

      const item = sqlite
        .prepare(`SELECT current_qty_int AS currentQtyInt, avg_cost_int AS avgCostInt FROM items WHERE id = ?`)
        .get(l.itemId) as { currentQtyInt: number; avgCostInt: number }

      let effectiveBaseCostInt = 0
      if (rec.ownerType === 'own') {
        const basePriceDec = convertUnitCostToBase(fromMoneyInt(l.unitPriceInt), factor)
        const baseLineGoodsValDec = basePriceDec.mul(acceptedBaseQtyDec)
        const landedDec = fromMoneyInt(l.allocLandedInt)
        const totalLineValDec = baseLineGoodsValDec.plus(landedDec)
        totalOwnStockValueInt += toMoneyInt(totalLineValDec)
        effectiveBaseCostInt = totalLineValDec
          .div(acceptedBaseQtyDec)
          .mul(MONEY_SCALE)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()

        const newAvg = computeWeightedAvgCostInt(
          item.currentQtyInt,
          item.avgCostInt,
          acceptedBaseInt,
          effectiveBaseCostInt
        )
        // items.current_qty_int is derived from stock_balances (see the triggers in client.ts);
        // only the weighted average cost is written here.
        sqlite
          .prepare(`UPDATE items SET avg_cost_int = ? WHERE id = ?`)
          .run(newAvg, l.itemId)

        // FIFO: كل استلام بيفتح طبقة بسعره الفعلي بعد تحميل المصاريف (landed cost)
        if (getInventoryCostMethod(sqlite) === 'fifo') {
          addCostLayer(sqlite, {
            itemId: l.itemId,
            qtyInt: acceptedBaseInt,
            unitCostInt: effectiveBaseCostInt,
            sourceType: 'purchase_receipt',
            createdAt: nowIso
          })
        }
      }

      // Upsert stock_balances
      const bal = sqlite
        .prepare(
          `SELECT id FROM stock_balances
           WHERE item_id = ? AND location_id = ? AND owner_type = ?
             AND COALESCE(owner_customer_id, 0) = COALESCE(?, 0)`
        )
        .get(l.itemId, mainLoc.id, rec.ownerType, rec.ownerCustomerId) as { id: number } | undefined
      if (bal) {
        sqlite
          .prepare(`UPDATE stock_balances SET qty_int = qty_int + ?, updated_at = ? WHERE id = ?`)
          .run(acceptedBaseInt, nowIso, bal.id)
      } else {
        sqlite
          .prepare(
            `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(l.itemId, mainLoc.id, rec.ownerType, rec.ownerCustomerId, acceptedBaseInt, nowIso)
      }

      sqlite
        .prepare(
          `INSERT INTO stock_movements
             (item_id, location_id, owner_type, owner_customer_id, movement_type, qty_int,
              unit_cost_int, total_cost_int, delivery_note_no, reason, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          l.itemId,
          mainLoc.id,
          rec.ownerType,
          rec.ownerCustomerId,
          rec.ownerType === 'own' ? 'purchase_receipt' : 'customer_receipt',
          acceptedBaseInt,
          rec.ownerType === 'own' ? effectiveBaseCostInt : 0,
          rec.ownerType === 'own' ? multiplyQtyByMoney(acceptedBaseInt, effectiveBaseCostInt) : 0,
          rec.deliveryNoteNo,
          rec.receiptNumber,
          actorUserId,
          nowIso
        )

      if (l.lotNo) {
        sqlite
          .prepare(
            `INSERT INTO inv_lots
               (lot_no, item_id, location_id, owner_type, owner_customer_id, supplier_lot, received_date, expiry_date, qty_int, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            l.lotNo,
            l.itemId,
            mainLoc.id,
            rec.ownerType,
            rec.ownerCustomerId,
            l.supplierLot,
            nowIso.slice(0, 10),
            l.expiryDate,
            acceptedBaseInt,
            nowIso
          )
      }

      if (rec.poId) {
        sqlite
          .prepare(
            `UPDATE inv_purchase_orders SET received_qty_base_int = received_qty_base_int + ? WHERE id = ? AND item_id = ?`
          )
          .run(acceptedBaseInt, rec.poId, l.itemId)
        // حالة الأمر بتتحدّث من الكميات: استلام جزئي أو مكتمل.
        sqlite
          .prepare(
            `UPDATE inv_purchase_orders
             SET status = CASE
                   WHEN received_qty_base_int >= ordered_qty_base_int THEN 'received'
                   ELSE 'partially_received'
                 END
             WHERE id = ?`
          )
          .run(rec.poId)
      }
    }

    // Own receipt posts balanced journal entry; customer receipt posts NOTHING
    if (rec.ownerType === 'own' && totalOwnStockValueInt > 0) {
      postSystemJournalEntry(sqlite, {
        journalType: 'system',
        description: `استلام مخزني معتمد ${rec.receiptNumber}`,
        referenceType: 'inv_receipt',
        referenceId: String(receiptId),
        lines: [
          { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: totalOwnStockValueInt, creditInt: 0 },
          { accountCode: getMappedAccountCode(sqlite, 'accounts_payable'), debitInt: 0, creditInt: totalOwnStockValueInt }
        ]
      })
    }

    sqlite
      .prepare(`UPDATE inv_receipts SET status = 'posted', posted_at = ? WHERE id = ?`)
      .run(nowIso, receiptId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'INV2_RECEIPT_POST',
      tableName: 'inv_receipts',
      recordId: String(receiptId),
      newValue: { totalOwnStockValueInt, supplierReturns }
    })

    return { receiptId, totalOwnStockValueInt, supplierReturns }
  })

  return tx()
}

export function getItemAvailability(
  sqlite: Database.Database,
  itemId: number,
  locationId?: number,
  ownerType: 'own' | 'customer' = 'own'
) {
  const onHandRow = locationId
    ? (sqlite
        .prepare(
          `SELECT COALESCE(SUM(qty_int), 0) AS qtyInt FROM stock_balances
           WHERE item_id = ? AND location_id = ? AND owner_type = ?`
        )
        .get(itemId, locationId, ownerType) as { qtyInt: number })
    : (sqlite
        .prepare(
          `SELECT COALESCE(SUM(qty_int), 0) AS qtyInt FROM stock_balances
           WHERE item_id = ? AND owner_type = ?`
        )
        .get(itemId, ownerType) as { qtyInt: number })

  const resRow = locationId
    ? (sqlite
        .prepare(
          `SELECT COALESCE(SUM(reserved_qty_int), 0) AS qtyInt FROM inv_reservations
           WHERE item_id = ? AND location_id = ? AND owner_type = ? AND status = 'active'`
        )
        .get(itemId, locationId, ownerType) as { qtyInt: number })
    : (sqlite
        .prepare(
          `SELECT COALESCE(SUM(reserved_qty_int), 0) AS qtyInt FROM inv_reservations
           WHERE item_id = ? AND owner_type = ? AND status = 'active'`
        )
        .get(itemId, ownerType) as { qtyInt: number })

  const onHand = fromQtyInt(onHandRow.qtyInt).toNumber()
  const reserved = fromQtyInt(resRow.qtyInt).toNumber()
  const available = new Decimal(onHand).minus(reserved).toDecimalPlaces(3).toNumber()
  return { onHand, reserved, available }
}

export function reserveOrderMaterials(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    productionOrderId: number
    locationCode?: string
    items: Array<{ itemId: number; ownerType: 'own' | 'customer'; ownerCustomerId?: number | null; qtyBase: number }>
  }
) {
  const loc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = ?`)
    .get(input.locationCode ?? 'MAIN') as { id: number } | undefined
  if (!loc) throw new Error('المخزن غير موجود')
  const nowIso = new Date().toISOString()

  const shortages: Array<{ itemId: number; needed: number; available: number; shortage: number }> = []
  const tx = sqlite.transaction(() => {
    const ins = sqlite.prepare(
      `INSERT INTO inv_reservations
         (production_order_id, item_id, location_id, owner_type, owner_customer_id, reserved_qty_int, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
    )
    for (const line of input.items) {
      const avail = getItemAvailability(sqlite, line.itemId, loc.id, line.ownerType)
      if (avail.available < line.qtyBase) {
        shortages.push({
          itemId: line.itemId,
          needed: line.qtyBase,
          available: avail.available,
          shortage: Number((line.qtyBase - Math.max(0, avail.available)).toFixed(3))
        })
      }
      ins.run(
        input.productionOrderId,
        line.itemId,
        loc.id,
        line.ownerType,
        line.ownerCustomerId ?? null,
        toQtyInt(line.qtyBase),
        nowIso
      )
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'INV2_RESERVE_ORDER',
      tableName: 'inv_reservations',
      recordId: String(input.productionOrderId),
      newValue: { lines: input.items.length, shortages }
    })
  })
  tx()
  return { shortages }
}

export function releaseOrderReservations(
  sqlite: Database.Database,
  actorUserId: number,
  productionOrderId: number,
  newStatus: 'issued' | 'released' | 'cancelled'
) {
  sqlite
    .prepare(`UPDATE inv_reservations SET status = ? WHERE production_order_id = ? AND status = 'active'`)
    .run(newStatus, productionOrderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_RELEASE_RESERVATIONS',
    tableName: 'inv_reservations',
    recordId: String(productionOrderId),
    newValue: { status: newStatus }
  })
}

export function createManualPurchaseOrder(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    supplierId?: number | null
    itemId: number
    orderedQtyBase: number
    unitPriceEgp?: number
    expectedDate?: string
    notes?: string
  }
) {
  const yr = new Date().getFullYear()
  const seq = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(po_number, 9) AS INTEGER)), 0) + 1 AS nextSeq
       FROM inv_purchase_orders WHERE po_number LIKE ?`
    )
    .get(`PO-${yr}-%`) as { nextSeq: number }
  const poNumber = `PO-${yr}-${String(seq.nextSeq).padStart(4, '0')}`
  const res = sqlite
    .prepare(
      `INSERT INTO inv_purchase_orders
         (po_number, supplier_id, item_id, ordered_qty_base_int, received_qty_base_int, status,
          unit_price_int, expected_date, notes, created_at)
       VALUES (?, ?, ?, ?, 0, 'draft', ?, ?, ?, ?)`
    )
    .run(
      poNumber,
      input.supplierId ?? null,
      input.itemId,
      toQtyInt(input.orderedQtyBase),
      toMoneyInt(input.unitPriceEgp ?? 0),
      input.expectedDate ?? '',
      input.notes ?? '',
      new Date().toISOString()
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_CREATE_PO',
    tableName: 'inv_purchase_orders',
    recordId: String(res.lastInsertRowid),
    newValue: { poNumber, itemId: input.itemId, orderedQtyBase: input.orderedQtyBase }
  })
  return { id: Number(res.lastInsertRowid), poNumber }
}

/** أمر شراء كامل: بند واحد وصنف واحد — نفس شكل الجدول الحالي. */
export interface PurchaseOrderRowDto {
  id: number
  poNumber: string
  supplierId: number | null
  supplierName: string
  itemId: number
  itemName: string
  unit: string
  orderedQty: number
  receivedQty: number
  remainingQty: number
  unitPriceInt: number | null
  totalValueEgp: number | null
  expectedDate: string
  status: string
  notes: string
  createdAt: string
  approvedAt: string
}

export function listPurchaseOrders(sqlite: Database.Database, role: UserRole): PurchaseOrderRowDto[] {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT po.id AS id, po.po_number AS poNumber, po.supplier_id AS supplierId,
              COALESCE(s.name, 'بدون مورد') AS supplierName,
              po.item_id AS itemId, i.name AS itemName, i.unit AS unit,
              po.ordered_qty_base_int AS orderedQtyInt, po.received_qty_base_int AS receivedQtyInt,
              po.unit_price_int AS unitPriceInt, po.expected_date AS expectedDate,
              po.status AS status, po.notes AS notes, po.created_at AS createdAt,
              COALESCE(po.approved_at, '') AS approvedAt
       FROM inv_purchase_orders po
       LEFT JOIN suppliers s ON s.id = po.supplier_id
       JOIN items i ON i.id = po.item_id
       ORDER BY po.id DESC`
    )
    .all() as Array<{
    id: number
    poNumber: string
    supplierId: number | null
    supplierName: string
    itemId: number
    itemName: string
    unit: string
    orderedQtyInt: number
    receivedQtyInt: number
    unitPriceInt: number
    expectedDate: string
    status: string
    notes: string
    createdAt: string
    approvedAt: string
  }>

  return rows.map((r) => {
    const orderedQty = fromQtyInt(r.orderedQtyInt).toNumber()
    const receivedQty = fromQtyInt(r.receivedQtyInt).toNumber()
    const unitPrice = fromMoneyInt(r.unitPriceInt).toNumber()
    return {
      id: r.id,
      poNumber: r.poNumber,
      supplierId: r.supplierId,
      supplierName: r.supplierName,
      itemId: r.itemId,
      itemName: r.itemName,
      unit: r.unit,
      orderedQty,
      receivedQty,
      remainingQty: Math.max(0, orderedQty - receivedQty),
      unitPriceInt: showCost ? r.unitPriceInt : null,
      totalValueEgp: showCost ? unitPrice * orderedQty : null,
      expectedDate: r.expectedDate,
      status: r.status,
      notes: r.notes,
      createdAt: r.createdAt,
      approvedAt: r.approvedAt
    }
  })
}

/** تعديل أمر شراء في المسودة/المعتمد (الكمية والسعر والتاريخ والمورد). */
export function updatePurchaseOrder(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id: number
    supplierId?: number | null
    orderedQtyBase?: number
    unitPriceEgp?: number
    expectedDate?: string
    notes?: string
  }
): { id: number } {
  const row = sqlite.prepare(`SELECT status FROM inv_purchase_orders WHERE id = ?`).get(input.id) as
    | { status: string }
    | undefined
  if (!row) throw new Error('أمر الشراء غير موجود')
  if (row.status === 'received' || row.status === 'cancelled') {
    throw new Error('الأمر مقفول — مش ممكن تعديله')
  }
  sqlite
    .prepare(
      `UPDATE inv_purchase_orders
       SET supplier_id = COALESCE(?, supplier_id),
           ordered_qty_base_int = COALESCE(?, ordered_qty_base_int),
           unit_price_int = COALESCE(?, unit_price_int),
           expected_date = COALESCE(?, expected_date),
           notes = COALESCE(?, notes)
       WHERE id = ?`
    )
    .run(
      input.supplierId ?? null,
      input.orderedQtyBase === undefined ? null : toQtyInt(input.orderedQtyBase),
      input.unitPriceEgp === undefined ? null : toMoneyInt(input.unitPriceEgp),
      input.expectedDate ?? null,
      input.notes ?? null,
      input.id
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_UPDATE_PO',
    tableName: 'inv_purchase_orders',
    recordId: String(input.id),
    newValue: { ...input }
  })
  return { id: input.id }
}

/** اعتماد أمر الشراء — لازم قبل الاستلام. */
export function approvePurchaseOrder(sqlite: Database.Database, actorUserId: number, id: number) {
  const row = sqlite.prepare(`SELECT status, po_number AS poNumber FROM inv_purchase_orders WHERE id = ?`).get(id) as
    | { status: string; poNumber: string }
    | undefined
  if (!row) throw new Error('أمر الشراء غير موجود')
  if (row.status === 'cancelled') throw new Error('أمر ملغي — مش ممكن اعتماده')
  if (row.status === 'approved' || row.status === 'partially_received' || row.status === 'received') {
    return { id, status: row.status }
  }
  sqlite
    .prepare(`UPDATE inv_purchase_orders SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?`)
    .run(actorUserId, new Date().toISOString(), id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_APPROVE_PO',
    tableName: 'inv_purchase_orders',
    recordId: String(id),
    newValue: { poNumber: row.poNumber, status: 'approved' }
  })
  return { id, status: 'approved' }
}

export function cancelPurchaseOrder(sqlite: Database.Database, actorUserId: number, id: number) {
  const row = sqlite.prepare(`SELECT status, received_qty_base_int AS receivedInt FROM inv_purchase_orders WHERE id = ?`).get(id) as
    | { status: string; receivedInt: number }
    | undefined
  if (!row) throw new Error('أمر الشراء غير موجود')
  if (row.receivedInt > 0) throw new Error('فيه استلام مسجل — اعمل مرتجع مورد بدل الإلغاء')
  sqlite
    .prepare(`UPDATE inv_purchase_orders SET status = 'cancelled', cancelled_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'INV2_CANCEL_PO',
    tableName: 'inv_purchase_orders',
    recordId: String(id),
    newValue: { status: 'cancelled' }
  })
  return { id, status: 'cancelled' }
}

export function getReorderSuggestions(sqlite: Database.Database, role: UserRole) {
  const showCost = canViewCostAndProfit(role)
  const items = sqlite
    .prepare(
      `SELECT i.id, i.code, i.sku, i.name, i.unit, i.min_qty_int AS minQtyInt,
              i.max_qty_int AS maxQtyInt, i.reorder_qty_int AS reorderQtyInt,
              i.avg_cost_int AS avgCostInt, i.default_supplier_id AS supplierId,
              COALESCE(s.name, 'بدون مورد افتراضي') AS supplierName
       FROM items i
       LEFT JOIN suppliers s ON s.id = i.default_supplier_id
       WHERE i.deleted_at IS NULL AND i.is_active = 1`
    )
    .all() as Array<{
    id: number
    code: string
    sku: string
    name: string
    unit: string
    minQtyInt: number
    maxQtyInt: number
    reorderQtyInt: number
    avgCostInt: number
    supplierId: number | null
    supplierName: string
  }>

  const suggestions: Array<{
    itemId: number
    code: string
    sku: string
    name: string
    unit: string
    supplierId: number | null
    supplierName: string
    onHand: number
    reserved: number
    available: number
    openPoQty: number
    reorderPoint: number
    maxQty: number
    suggestedOrderQty: number
    estUnitCostInt: number | null
  }> = []

  for (const it of items) {
    const avail = getItemAvailability(sqlite, it.id, undefined, 'own')
    const poRow = sqlite
      .prepare(
        `SELECT COALESCE(SUM(ordered_qty_base_int - received_qty_base_int), 0) AS openInt
         FROM inv_purchase_orders WHERE item_id = ? AND status IN ('draft', 'approved', 'partially_received')`
      )
      .get(it.id) as { openInt: number }
    const openPoQty = Math.max(0, fromQtyInt(poRow.openInt).toNumber())
    const minQty = fromQtyInt(it.minQtyInt).toNumber()
    const reorderQty = fromQtyInt(it.reorderQtyInt).toNumber()
    const threshold = reorderQty > 0 ? reorderQty : minQty
    const maxQty = fromQtyInt(it.maxQtyInt).toNumber() || threshold * 2

    const effectiveAvail = avail.available + openPoQty
    if (threshold > 0 && effectiveAvail <= threshold) {
      const suggested = Math.max(0, Number((maxQty - effectiveAvail).toFixed(3)))
      if (suggested > 0) {
        suggestions.push({
          itemId: it.id,
          code: it.code,
          sku: it.sku,
          name: it.name,
          unit: it.unit,
          supplierId: it.supplierId,
          supplierName: it.supplierName,
          onHand: avail.onHand,
          reserved: avail.reserved,
          available: avail.available,
          openPoQty,
          reorderPoint: threshold,
          maxQty,
          suggestedOrderQty: suggested,
          estUnitCostInt: showCost ? it.avgCostInt : null
        })
      }
    }
  }

  return suggestions
}

export async function exportReorderSuggestionsToExcel(
  sqlite: Database.Database,
  role: UserRole,
  filePath: string
) {
  const rows = getReorderSuggestions(sqlite, role)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('اقتراحات إعادة الطلب')
  ws.views = [{ rightToLeft: true }]
  ws.addRow(['المورد', 'الكود', 'الصنف', 'الوحدة', 'الفعلي', 'المحجوز', 'المتاح', 'أوامر مفتوحة', 'الكمية المقترحة'])
  for (const r of rows) {
    ws.addRow([
      r.supplierName,
      r.code,
      r.name,
      r.unit,
      r.onHand,
      r.reserved,
      r.available,
      r.openPoQty,
      r.suggestedOrderQty
    ])
  }
  await wb.xlsx.writeFile(filePath)
}
