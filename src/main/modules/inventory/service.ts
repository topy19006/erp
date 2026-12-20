import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import type {
  CustomerCustodyRowDto,
  CustodyReconciliationRowDto,
  FabricRollDto,
  InventoryMovementType,
  InventoryOperationInput,
  ItemDetailDto,
  ItemDto,
  OwnerType,
  RollStatus,
  StockBalanceRowDto,
  StockLocationDto,
  StockMovementDto
} from '@shared/contracts'
import {
  fromMoneyInt,
  fromQtyInt,
  MONEY_SCALE,
  multiplyQtyByMoney,
  toMoneyInt,
  toQtyInt
} from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import {
  addCostLayer,
  consumeCostLayers,
  getInventoryCostMethod,
  getLayerBalancesMap,
  getLayerUnitCostInt,
  type InventoryCostMethod
} from './costLayers'

/**
 * Pure weighted-average unit cost calculation using Decimal (ROUND_HALF_UP).
 */
export function computeWeightedAvgCostInt(
  currentQtyInt: number,
  currentAvgCostInt: number,
  inQtyInt: number,
  inUnitCostInt: number
): number {
  const totalQty = fromQtyInt(currentQtyInt).plus(fromQtyInt(inQtyInt))
  if (totalQty.lte(0)) return inUnitCostInt

  const currentVal = fromQtyInt(currentQtyInt).times(fromMoneyInt(currentAvgCostInt))
  const inVal = fromQtyInt(inQtyInt).times(fromMoneyInt(inUnitCostInt))
  return currentVal
    .plus(inVal)
    .div(totalQty)
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
}

/**
 * Mixed-order material costing helper: counts ONLY 'own' material lines.
 */
export function computeMixedOrderMaterialCostInt(
  lines: Array<{ source: OwnerType; costInt: number }>
): number {
  return lines
    .filter((l) => l.source === 'own')
    .reduce((sum, l) => sum + l.costInt, 0)
}

/**
 * تكلفة الوحدة اللي المرتجع بيتقيّم بيها: نفس تكلفة آخر صرف لنفس أمر التشغيل
 * لو موجودة (المرتجع بيرجع بالتكلفة اللي خرج بيها)، وإلا تكلفة الطبقات الحالية،
 * وإلا المتوسط المرجح.
 */
function resolveReturnUnitCostInt(
  sqlite: Database.Database,
  costMethod: InventoryCostMethod,
  itemId: number,
  avgCostInt: number,
  productionOrderId: number | null
): number {
  const lastIssue = productionOrderId
    ? (sqlite
        .prepare(
          `SELECT unit_cost_int AS unitCostInt FROM stock_movements
           WHERE item_id = ? AND production_order_id = ? AND movement_type = 'issue_to_order'
             AND unit_cost_int > 0
           ORDER BY created_at DESC, id DESC LIMIT 1`
        )
        .get(itemId, productionOrderId) as { unitCostInt: number } | undefined)
    : undefined
  if (lastIssue) return lastIssue.unitCostInt
  if (costMethod === 'fifo') return getLayerUnitCostInt(sqlite, itemId, avgCostInt)
  return avgCostInt
}

function getSetting(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

function getAllowedLocationCodesForRole(sqlite: Database.Database, role: UserRole): string[] | null {
  if (role !== 'operator') return null
  const dept = getSetting(sqlite, 'operator_department', 'sewing')
  if (dept === 'silk_screen') return ['SILKSCREEN']
  if (dept === 'dtf') return ['DTF']
  return ['SEWING']
}

function getLocationByCode(sqlite: Database.Database, code: string): StockLocationDto {
  const row = sqlite
    .prepare(
      `SELECT id, code, name_ar AS nameAr, department, is_active AS isActive
       FROM stock_locations WHERE code = ?`
    )
    .get(code) as
    | { id: number; code: string; nameAr: string; department: string | null; isActive: number }
    | undefined
  if (!row) throw new Error(`المخزن غير موجود: ${code}`)
  return { ...row, isActive: Boolean(row.isActive) }
}

function upsertBalance(
  sqlite: Database.Database,
  params: {
    itemId: number
    locationId: number
    ownerType: OwnerType
    ownerCustomerId: number | null
    nextQtyInt: number
    nowIso: string
  }
): void {
  const existing = sqlite
    .prepare(
      `SELECT id FROM stock_balances
       WHERE item_id = ? AND location_id = ? AND owner_type = ?
         AND COALESCE(owner_customer_id, 0) = COALESCE(?, 0)`
    )
    .get(params.itemId, params.locationId, params.ownerType, params.ownerCustomerId) as
    | { id: number }
    | undefined

  if (existing) {
    sqlite
      .prepare(`UPDATE stock_balances SET qty_int = ?, updated_at = ? WHERE id = ?`)
      .run(params.nextQtyInt, params.nowIso, existing.id)
  } else {
    sqlite
      .prepare(
        `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.itemId,
        params.locationId,
        params.ownerType,
        params.ownerCustomerId,
        params.nextQtyInt,
        params.nowIso
      )
  }
}

function getBalanceQtyInt(
  sqlite: Database.Database,
  itemId: number,
  locationId: number,
  ownerType: OwnerType,
  ownerCustomerId: number | null
): number {
  const row = sqlite
    .prepare(
      `SELECT qty_int AS qtyInt FROM stock_balances
       WHERE item_id = ? AND location_id = ? AND owner_type = ?
         AND COALESCE(owner_customer_id, 0) = COALESCE(?, 0)`
    )
    .get(itemId, locationId, ownerType, ownerCustomerId) as { qtyInt: number } | undefined
  return row?.qtyInt ?? 0
}

function assertSufficientBalance(
  sqlite: Database.Database,
  currentQtyInt: number,
  deltaOutInt: number,
  ownerType: OwnerType
): void {
  if (currentQtyInt >= deltaOutInt) return
  if (ownerType === 'customer') {
    throw new Error('رصيد أمانة العميل لا يكفي ولا يمكن أن يصبح سالباً')
  }
  const allowNegative = getSetting(sqlite, 'allow_negative_stock', 'false') === 'true'
  if (!allowNegative) {
    throw new Error('الرصيد الحالي لا يكفي لإتمام عملية الصرف (ممنوع الرصيد السالب)')
  }
}

/**
 * Recomputes items.current_qty_int from stock_balances, the single source of truth for on-hand
 * quantity. The stock_balances triggers in client.ts keep the derived column in sync on every
 * write; this helper exists for explicit refreshes and for repairing a drifted database.
 */
export function recomputeItemOnHandQty(sqlite: Database.Database, itemId: number): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(qty_int), 0) AS totalOwnQtyInt
       FROM stock_balances
       WHERE item_id = ? AND owner_type = 'own'`
    )
    .get(itemId) as { totalOwnQtyInt: number }
  sqlite
    .prepare(`UPDATE items SET current_qty_int = ? WHERE id = ?`)
    .run(row.totalOwnQtyInt, itemId)
  return row.totalOwnQtyInt
}

function computeRollStatus(qtyInt: number, initialQtyInt: number): RollStatus {
  if (qtyInt <= 0) return 'finished'
  if (qtyInt < initialQtyInt) return 'partially_used'
  return 'in_stock'
}

export function listStockLocations(sqlite: Database.Database, role: UserRole): StockLocationDto[] {
  const allowed = getAllowedLocationCodesForRole(sqlite, role)
  const rows = sqlite
    .prepare(
      `SELECT id, code, name_ar AS nameAr, department, is_active AS isActive
       FROM stock_locations WHERE is_active = 1 ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    code: string
    nameAr: string
    department: string | null
    isActive: number
  }>

  return rows
    .filter((r) => !allowed || allowed.includes(r.code))
    .map((r) => ({ ...r, isActive: Boolean(r.isActive) }))
}

export function listItems(sqlite: Database.Database, role: UserRole): ItemDto[] {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT id, sku, name, unit, category, tracked_by_roll AS trackedByRoll,
              current_qty_int AS currentQtyInt, min_qty_int AS minQtyInt,
              avg_cost_int AS avgCostInt, created_at AS createdAt
       FROM items
       WHERE deleted_at IS NULL
       ORDER BY id DESC`
    )
    .all() as Array<{
    id: number
    sku: string
    name: string
    unit: string
    category: string
    trackedByRoll: number
    currentQtyInt: number
    minQtyInt: number
    avgCostInt: number
    createdAt: string
  }>

  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    unit: r.unit,
    category: r.category,
    trackedByRoll: Boolean(r.trackedByRoll),
    currentQtyInt: r.currentQtyInt,
    minQtyInt: r.minQtyInt,
    avgCostInt: showCost ? r.avgCostInt : null,
    isLowStock: r.currentQtyInt <= r.minQtyInt,
    createdAt: r.createdAt
  }))
}

export function saveItem(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    id?: number
    sku: string
    name: string
    unit: string
    category?: string
    trackedByRoll?: boolean
    minQty: number
    avgCost?: number
  }
): ItemDto {
  const showCost = canViewCostAndProfit(role)
  const minQtyInt = toQtyInt(input.minQty)
  const category = input.category ?? 'general'
  const trackedByRoll = input.trackedByRoll ? 1 : 0
  const nowIso = new Date().toISOString()

  if (input.id) {
    const existing = sqlite
      .prepare(
        `SELECT id, sku, name, unit, category, tracked_by_roll AS trackedByRoll,
                current_qty_int AS currentQtyInt, min_qty_int AS minQtyInt,
                avg_cost_int AS avgCostInt, created_at AS createdAt
         FROM items WHERE id = ? AND deleted_at IS NULL`
      )
      .get(input.id) as
      | {
          id: number
          sku: string
          name: string
          unit: string
          category: string
          trackedByRoll: number
          currentQtyInt: number
          minQtyInt: number
          avgCostInt: number
          createdAt: string
        }
      | undefined

    if (!existing) throw new Error('الصنف غير موجود')

    const nextCostInt =
      showCost && input.avgCost !== undefined ? toMoneyInt(input.avgCost) : existing.avgCostInt

    sqlite
      .prepare(
        `UPDATE items
         SET sku = ?, name = ?, unit = ?, category = ?, tracked_by_roll = ?, min_qty_int = ?, avg_cost_int = ?
         WHERE id = ?`
      )
      .run(input.sku, input.name, input.unit, category, trackedByRoll, minQtyInt, nextCostInt, input.id)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE_ITEM',
      tableName: 'items',
      recordId: String(input.id),
      oldValue: existing,
      newValue: input
    })

    return {
      id: existing.id,
      sku: input.sku,
      name: input.name,
      unit: input.unit,
      category,
      trackedByRoll: Boolean(trackedByRoll),
      currentQtyInt: existing.currentQtyInt,
      minQtyInt,
      avgCostInt: showCost ? nextCostInt : null,
      isLowStock: existing.currentQtyInt <= minQtyInt,
      createdAt: existing.createdAt
    }
  }

  const avgCostInt = showCost && input.avgCost !== undefined ? toMoneyInt(input.avgCost) : 0
  const info = sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
    .run(input.sku, input.name, input.unit, category, trackedByRoll, minQtyInt, avgCostInt, nowIso)

  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_ITEM',
    tableName: 'items',
    recordId: String(id),
    newValue: input
  })

  return {
    id,
    sku: input.sku,
    name: input.name,
    unit: input.unit,
    category,
    trackedByRoll: Boolean(trackedByRoll),
    currentQtyInt: 0,
    minQtyInt,
    avgCostInt: showCost ? avgCostInt : null,
    isLowStock: 0 <= minQtyInt,
    createdAt: nowIso
  }
}

export function softDeleteItem(sqlite: Database.Database, actorUserId: number, id: number): void {
  const nowIso = new Date().toISOString()
  sqlite.prepare(`UPDATE items SET deleted_at = ? WHERE id = ?`).run(nowIso, id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'SOFT_DELETE_ITEM',
    tableName: 'items',
    recordId: String(id),
    newValue: { deletedAt: nowIso }
  })
}

export function listStockBalances(
  sqlite: Database.Database,
  role: UserRole,
  filters?: {
    locationCode?: string
    ownerType?: OwnerType
    ownerCustomerId?: number
    itemId?: number
  }
): StockBalanceRowDto[] {
  const showCost = canViewCostAndProfit(role)
  const allowedCodes = getAllowedLocationCodesForRole(sqlite, role)
  const where: string[] = ['i.deleted_at IS NULL', 'sb.qty_int != 0']
  const params: unknown[] = []

  if (filters?.locationCode) {
    where.push('sl.code = ?')
    params.push(filters.locationCode)
  }
  if (filters?.ownerType) {
    where.push('sb.owner_type = ?')
    params.push(filters.ownerType)
  }
  if (filters?.ownerCustomerId) {
    where.push('sb.owner_customer_id = ?')
    params.push(filters.ownerCustomerId)
  }
  if (filters?.itemId) {
    where.push('sb.item_id = ?')
    params.push(filters.itemId)
  }

  const rows = sqlite
    .prepare(
      `SELECT sb.id, sb.item_id AS itemId, i.sku, i.name AS itemName, i.category, i.unit,
              i.tracked_by_roll AS trackedByRoll, i.min_qty_int AS minQtyInt,
              i.avg_cost_int AS itemAvgCostInt, i.current_qty_int AS itemOwnQtyInt,
              sb.location_id AS locationId, sl.code AS locationCode, sl.name_ar AS locationName,
              sb.owner_type AS ownerType, sb.owner_customer_id AS ownerCustomerId,
              c.name AS ownerCustomerName, sb.qty_int AS qtyInt
       FROM stock_balances sb
       INNER JOIN items i ON i.id = sb.item_id
       INNER JOIN stock_locations sl ON sl.id = sb.location_id
       LEFT JOIN customers c ON c.id = sb.owner_customer_id
       WHERE ${where.join(' AND ')}
       ORDER BY i.name ASC, sl.id ASC, sb.owner_type ASC`
    )
    .all(...params) as Array<{
    id: number
    itemId: number
    sku: string
    itemName: string
    category: string
    unit: string
    trackedByRoll: number
    minQtyInt: number
    itemAvgCostInt: number
    itemOwnQtyInt: number
    locationId: number
    locationCode: string
    locationName: string
    ownerType: OwnerType
    ownerCustomerId: number | null
    ownerCustomerName: string | null
    qtyInt: number
  }>

  // FIFO: قيمة الرصيد بسعر الطبقات المتبقية (متوسط الطبقات للوحدة)، مش المتوسط المختلط
  const costMethod = getInventoryCostMethod(sqlite)
  const layerBalances = costMethod === 'fifo' ? getLayerBalancesMap(sqlite) : null
  const unitCostFor = (itemId: number, avgCostInt: number): number => {
    if (!layerBalances) return avgCostInt
    const bal = layerBalances.get(itemId)
    if (!bal || bal.qtyInt <= 0) return avgCostInt
    return new Decimal(bal.valueInt)
      .div(fromQtyInt(bal.qtyInt))
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
  }

  return rows
    .filter((r) => !allowedCodes || allowedCodes.includes(r.locationCode))
    .map((r) => {
      const isOwn = r.ownerType === 'own'
      const unitCostInt = unitCostFor(r.itemId, r.itemAvgCostInt)
      return {
        id: r.id,
        itemId: r.itemId,
        sku: r.sku,
        itemName: r.itemName,
        category: r.category,
        unit: r.unit,
        trackedByRoll: Boolean(r.trackedByRoll),
        minQtyInt: r.minQtyInt,
        locationId: r.locationId,
        locationCode: r.locationCode,
        locationName: r.locationName,
        ownerType: r.ownerType,
        ownerCustomerId: r.ownerCustomerId,
        ownerCustomerName: r.ownerCustomerName,
        qtyInt: r.qtyInt,
        avgCostInt: showCost && isOwn ? unitCostInt : null,
        valueInt: showCost && isOwn ? multiplyQtyByMoney(r.qtyInt, unitCostInt) : null,
        isLowStock: isOwn && r.itemOwnQtyInt <= r.minQtyInt
      }
    })
}

export function listStockMovements(
  sqlite: Database.Database,
  role: UserRole,
  itemId?: number
): StockMovementDto[] {
  const showCost = canViewCostAndProfit(role)
  const allowedCodes = getAllowedLocationCodesForRole(sqlite, role)
  const filter = itemId ? 'WHERE sm.item_id = ?' : ''
  const params = itemId ? [itemId] : []

  const rows = sqlite
    .prepare(
      `SELECT sm.id, sm.item_id AS itemId, i.name AS itemName, i.sku,
              sm.movement_type AS movementType,
              sl.code AS locationCode, sl.name_ar AS locationName,
              tl.code AS toLocationCode, tl.name_ar AS toLocationName,
              sm.owner_type AS ownerType, sm.owner_customer_id AS ownerCustomerId,
              c.name AS ownerCustomerName,
              fr.roll_no AS rollNo,
              sm.delivery_note_no AS deliveryNoteNo, sm.reason,
              sm.production_order_id AS productionOrderId, po.order_number AS orderNumber,
              sm.qty_int AS qtyInt, sm.unit_cost_int AS unitCostInt, sm.created_at AS createdAt,
              u.full_name AS createdByName
       FROM stock_movements sm
       LEFT JOIN users u ON u.id = sm.created_by_user_id
       INNER JOIN items i ON i.id = sm.item_id
       LEFT JOIN production_orders po ON po.id = sm.production_order_id
       LEFT JOIN stock_locations sl ON sl.id = sm.location_id
       LEFT JOIN stock_locations tl ON tl.id = sm.to_location_id
       LEFT JOIN customers c ON c.id = sm.owner_customer_id
       LEFT JOIN fabric_rolls fr ON fr.id = sm.roll_id
       ${filter}
       ORDER BY sm.id DESC
       LIMIT 250`
    )
    .all(...params) as Array<{
    id: number
    itemId: number
    itemName: string
    sku: string
    movementType: InventoryMovementType
    locationCode: string | null
    locationName: string | null
    toLocationCode: string | null
    toLocationName: string | null
    ownerType: OwnerType | null
    ownerCustomerId: number | null
    ownerCustomerName: string | null
    rollNo: string | null
    deliveryNoteNo: string
    reason: string
    productionOrderId: number | null
    orderNumber: string | null
    qtyInt: number
    unitCostInt: number
    createdAt: string
    createdByName: string | null
  }>

  return rows
    .filter((r) => !allowedCodes || !r.locationCode || allowedCodes.includes(r.locationCode) || (r.toLocationCode && allowedCodes.includes(r.toLocationCode)))
    .map((r) => ({
      ...r,
      locationCode: r.locationCode ?? 'MAIN',
      locationName: r.locationName ?? 'المخزن الرئيسي',
      ownerType: r.ownerType ?? 'own',
      unitCostInt: showCost && (r.ownerType ?? 'own') === 'own' ? r.unitCostInt : null
    }))
}

export function getItemDetail(
  sqlite: Database.Database,
  role: UserRole,
  itemId: number
): ItemDetailDto {
  const item = listItems(sqlite, role).find((i) => i.id === itemId)
  if (!item) throw new Error('الصنف غير موجود')

  const allowedCodes = getAllowedLocationCodesForRole(sqlite, role)
  const balances = listStockBalances(sqlite, role, { itemId })
  const movements = listStockMovements(sqlite, role, itemId)

  const rollRows = sqlite
    .prepare(
      `SELECT fr.id, fr.roll_no AS rollNo, fr.item_id AS itemId, i.name AS itemName, i.sku,
              fr.location_id AS locationId, sl.code AS locationCode, sl.name_ar AS locationName,
              fr.owner_type AS ownerType, fr.owner_customer_id AS ownerCustomerId,
              c.name AS ownerCustomerName, fr.initial_qty_int AS initialQtyInt,
              fr.qty_int AS qtyInt, fr.weight_kg_int AS weightKgInt,
              fr.color_lot AS colorLot, fr.status, fr.received_at AS receivedAt
       FROM fabric_rolls fr
       INNER JOIN items i ON i.id = fr.item_id
       INNER JOIN stock_locations sl ON sl.id = fr.location_id
       LEFT JOIN customers c ON c.id = fr.owner_customer_id
       WHERE fr.item_id = ?
       ORDER BY fr.id DESC`
    )
    .all(itemId) as FabricRollDto[]

  const rolls = rollRows.filter((r) => !allowedCodes || allowedCodes.includes(r.locationCode))

  return { item, balances, rolls, movements }
}

/**
 * Executes any of the 8 inventory operations inside ONE DB transaction with audit logging
 * and balanced accounting journal posting (for factory-owned movements only).
 */
export function executeInventoryOperation(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: InventoryOperationInput
): StockMovementDto {
  const showCost = canViewCostAndProfit(role)
  const qtyInt = toQtyInt(input.qty)
  const nowIso = input.date ? `${input.date}T12:00:00.000Z` : new Date().toISOString()

  const tx = sqlite.transaction((): StockMovementDto => {
    const item = sqlite
      .prepare(
        `SELECT id, sku, name, tracked_by_roll AS trackedByRoll,
                current_qty_int AS currentQtyInt, avg_cost_int AS avgCostInt
         FROM items WHERE id = ? AND deleted_at IS NULL`
      )
      .get(input.itemId) as
      | {
          id: number
          sku: string
          name: string
          trackedByRoll: number
          currentQtyInt: number
          avgCostInt: number
        }
      | undefined

    if (!item) throw new Error('الصنف غير موجود')

    const loc = getLocationByCode(sqlite, input.locationCode)
    const op = input.operation
    const ownerType: OwnerType =
      op === 'purchase_receipt'
        ? 'own'
        : op === 'customer_receipt' || op === 'customer_return'
          ? 'customer'
          : input.ownerType
    const ownerCustomerId = ownerType === 'customer' ? (input.ownerCustomerId ?? null) : null

    if (ownerType === 'customer' && !ownerCustomerId) {
      throw new Error('يجب تحديد العميل عند التعامل مع أمانة عميل')
    }
    if (op !== 'adjustment' && qtyInt <= 0) {
      throw new Error('يجب أن تكون الكمية أكبر من صفر')
    }
    if (op === 'waste' && ownerType === 'customer' && !input.reason.trim()) {
      throw new Error('يجب إدخال سبب الهالك لأمانة العميل')
    }

    const insertMovement = sqlite.prepare(
      `INSERT INTO stock_movements (
        item_id, order_id, production_order_id, location_id, to_location_id,
        owner_type, owner_customer_id, roll_id, movement_type, qty_int,
        unit_cost_int, total_cost_int, delivery_note_no, reason, department,
        created_by_user_id, created_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    const costMethod = getInventoryCostMethod(sqlite)
    let movementUnitCostInt = ownerType === 'own' ? item.avgCostInt : 0
    let movementTotalCostInt = 0
    let activeRollId = input.rollId ?? null
    let toLocationId: number | null = null
    let nextAvgCostInt = item.avgCostInt

    if (op === 'purchase_receipt') {
      const unitCostInt = toMoneyInt(input.unitCost)
      movementUnitCostInt = unitCostInt
      nextAvgCostInt = computeWeightedAvgCostInt(
        item.currentQtyInt,
        item.avgCostInt,
        qtyInt,
        unitCostInt
      )
      sqlite.prepare(`UPDATE items SET avg_cost_int = ? WHERE id = ?`).run(nextAvgCostInt, item.id)
      // FIFO: التوريد بيفتح طبقة بسعره هو، مش بسعر مختلط
      if (costMethod === 'fifo') {
        addCostLayer(sqlite, {
          itemId: item.id,
          qtyInt,
          unitCostInt,
          sourceType: 'purchase_receipt',
          createdAt: nowIso
        })
      }

      const curLocQty = getBalanceQtyInt(sqlite, item.id, loc.id, 'own', null)
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType: 'own',
        ownerCustomerId: null,
        nextQtyInt: curLocQty + qtyInt,
        nowIso
      })

      if (item.trackedByRoll && input.rollNo?.trim()) {
        const rollInfo = sqlite
          .prepare(
            `INSERT INTO fabric_rolls (
              roll_no, item_id, location_id, owner_type, owner_customer_id,
              initial_qty_int, qty_int, weight_kg_int, color_lot, status, received_at, created_at
            ) VALUES (?, ?, ?, 'own', NULL, ?, ?, ?, ?, 'in_stock', ?, ?)`
          )
          .run(
            input.rollNo.trim(),
            item.id,
            loc.id,
            qtyInt,
            qtyInt,
            input.weightKg != null ? toQtyInt(input.weightKg) : null,
            input.colorLot,
            nowIso.slice(0, 10),
            nowIso
          )
        activeRollId = Number(rollInfo.lastInsertRowid)
      }

      const totalValInt = multiplyQtyByMoney(qtyInt, unitCostInt)
      movementTotalCostInt = totalValInt
      if (totalValInt > 0) {
        const creditAcc =
          input.paymentMethod === 'cash'
            ? '1100'
            : input.paymentMethod === 'bank'
              ? '1110'
              : '2100'
        postSystemJournalEntry(sqlite, {
          journalType: 'system',
          description: `توريد مشتريات خامات: ${item.name} (${loc.nameAr})`,
          referenceType: 'stock_movement',
          referenceId: String(item.id),
          lines: [
            { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: totalValInt, creditInt: 0, department: loc.department },
            { accountCode: creditAcc, debitInt: 0, creditInt: totalValInt }
          ]
        })
      }
    } else if (op === 'customer_receipt') {
      movementUnitCostInt = 0
      const curLocQty = getBalanceQtyInt(sqlite, item.id, loc.id, 'customer', ownerCustomerId)
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType: 'customer',
        ownerCustomerId,
        nextQtyInt: curLocQty + qtyInt,
        nowIso
      })

      if (item.trackedByRoll && input.rollNo?.trim()) {
        const rollInfo = sqlite
          .prepare(
            `INSERT INTO fabric_rolls (
              roll_no, item_id, location_id, owner_type, owner_customer_id,
              initial_qty_int, qty_int, weight_kg_int, color_lot, status, received_at, created_at
            ) VALUES (?, ?, ?, 'customer', ?, ?, ?, ?, ?, 'in_stock', ?, ?)`
          )
          .run(
            input.rollNo.trim(),
            item.id,
            loc.id,
            ownerCustomerId,
            qtyInt,
            qtyInt,
            input.weightKg != null ? toQtyInt(input.weightKg) : null,
            input.colorLot,
            nowIso.slice(0, 10),
            nowIso
          )
        activeRollId = Number(rollInfo.lastInsertRowid)
      }
    } else if (op === 'transfer') {
      if (!input.toLocationCode || input.toLocationCode === input.locationCode) {
        throw new Error('يجب تحديد مخزن وجهة مختلف للتحويل')
      }
      const toLoc = getLocationByCode(sqlite, input.toLocationCode)
      toLocationId = toLoc.id

      const fromQty = getBalanceQtyInt(sqlite, item.id, loc.id, ownerType, ownerCustomerId)
      assertSufficientBalance(sqlite, fromQty, qtyInt, ownerType)

      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType,
        ownerCustomerId,
        nextQtyInt: fromQty - qtyInt,
        nowIso
      })
      const toQty = getBalanceQtyInt(sqlite, item.id, toLoc.id, ownerType, ownerCustomerId)
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: toLoc.id,
        ownerType,
        ownerCustomerId,
        nextQtyInt: toQty + qtyInt,
        nowIso
      })

      if (activeRollId) {
        const roll = sqlite
          .prepare(`SELECT id, roll_no AS rollNo, qty_int AS qtyInt, initial_qty_int AS initialQtyInt FROM fabric_rolls WHERE id = ?`)
          .get(activeRollId) as { id: number; rollNo: string; qtyInt: number; initialQtyInt: number } | undefined
        if (!roll || roll.qtyInt < qtyInt) {
          throw new Error('رصيد الرول لا يكفي للتحويل')
        }
        if (roll.qtyInt === qtyInt) {
          sqlite.prepare(`UPDATE fabric_rolls SET location_id = ? WHERE id = ?`).run(toLoc.id, roll.id)
        } else {
          const remain = roll.qtyInt - qtyInt
          sqlite
            .prepare(`UPDATE fabric_rolls SET qty_int = ?, status = ? WHERE id = ?`)
            .run(remain, computeRollStatus(remain, roll.initialQtyInt), roll.id)
          sqlite
            .prepare(
              `INSERT INTO fabric_rolls (
                roll_no, item_id, location_id, owner_type, owner_customer_id,
                initial_qty_int, qty_int, weight_kg_int, color_lot, status, received_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, '', 'in_stock', ?, ?)`
            )
            .run(
              `${roll.rollNo}-T${Date.now().toString().slice(-4)}`,
              item.id,
              toLoc.id,
              ownerType,
              ownerCustomerId,
              qtyInt,
              qtyInt,
              nowIso.slice(0, 10),
              nowIso
            )
        }
      }
      // Transfer creates NO P&L journal entry
    } else if (op === 'issue_to_order') {
      let issueLoc = loc
      if (loc.code === 'MAIN') {
        const allowDirect = getSetting(sqlite, 'allow_direct_issue_from_main', 'false') === 'true'
        if (!allowDirect) {
          throw new Error('يجب التحويل من المخزن الرئيسي إلى مخزن القسم قبل الصرف لأمر الإنتاج')
        }
        // Determine department store from production order if available, else SEWING
        let targetCode = 'SEWING'
        if (input.productionOrderId) {
          const po = sqlite
            .prepare(`SELECT department FROM production_orders WHERE id = ?`)
            .get(input.productionOrderId) as { department: string } | undefined
          if (po?.department === 'silk_screen') targetCode = 'SILKSCREEN'
          else if (po?.department === 'dtf') targetCode = 'DTF'
        }
        const deptLoc = getLocationByCode(sqlite, targetCode)
        // Auto-transfer MAIN -> deptLoc
        const mainQty = getBalanceQtyInt(sqlite, item.id, loc.id, ownerType, ownerCustomerId)
        assertSufficientBalance(sqlite, mainQty, qtyInt, ownerType)
        upsertBalance(sqlite, {
          itemId: item.id,
          locationId: loc.id,
          ownerType,
          ownerCustomerId,
          nextQtyInt: mainQty - qtyInt,
          nowIso
        })
        const deptQty = getBalanceQtyInt(sqlite, item.id, deptLoc.id, ownerType, ownerCustomerId)
        upsertBalance(sqlite, {
          itemId: item.id,
          locationId: deptLoc.id,
          ownerType,
          ownerCustomerId,
          nextQtyInt: deptQty + qtyInt,
          nowIso
        })
        insertMovement.run(
          item.id,
          input.productionOrderId ?? null,
          loc.id,
          deptLoc.id,
          ownerType,
          ownerCustomerId,
          activeRollId,
          'transfer',
          qtyInt,
          movementUnitCostInt,
          movementTotalCostInt,
          '',
          'تحويل تلقائي عند الصرف المباشر',
          deptLoc.department,
          actorUserId,
          nowIso
        )
        issueLoc = deptLoc
      }

      const curQty = getBalanceQtyInt(sqlite, item.id, issueLoc.id, ownerType, ownerCustomerId)
      assertSufficientBalance(sqlite, curQty, qtyInt, ownerType)
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: issueLoc.id,
        ownerType,
        ownerCustomerId,
        nextQtyInt: curQty - qtyInt,
        nowIso
      })

      if (activeRollId) {
        const roll = sqlite
          .prepare(`SELECT id, qty_int AS qtyInt, initial_qty_int AS initialQtyInt FROM fabric_rolls WHERE id = ?`)
          .get(activeRollId) as { id: number; qtyInt: number; initialQtyInt: number } | undefined
        if (!roll || roll.qtyInt < qtyInt) throw new Error('رصيد الرول لا يكفي للصرف')
        const remain = roll.qtyInt - qtyInt
        sqlite
          .prepare(`UPDATE fabric_rolls SET qty_int = ?, status = ? WHERE id = ?`)
          .run(remain, computeRollStatus(remain, roll.initialQtyInt), roll.id)
      }

      if (ownerType === 'own') {
        const consumed =
          costMethod === 'fifo'
            ? consumeCostLayers(sqlite, item.id, qtyInt, item.avgCostInt)
            : {
                totalCostInt: multiplyQtyByMoney(qtyInt, item.avgCostInt),
                unitCostInt: item.avgCostInt
              }
        movementUnitCostInt = consumed.unitCostInt
        movementTotalCostInt = consumed.totalCostInt
        const totalValInt = consumed.totalCostInt
        if (totalValInt > 0) {
          postSystemJournalEntry(sqlite, {
            journalType: 'system',
            description: `صرف خامات لأمر إنتاج: ${item.name} (${issueLoc.nameAr})`,
            referenceType: 'stock_movement',
            referenceId: String(input.productionOrderId ?? item.id),
            lines: [
              { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: totalValInt, creditInt: 0, department: issueLoc.department },
              { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: totalValInt, department: issueLoc.department }
            ]
          })
        }
      }
    } else if (op === 'return_from_order') {
      const curQty = getBalanceQtyInt(sqlite, item.id, loc.id, ownerType, ownerCustomerId)
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType,
        ownerCustomerId,
        nextQtyInt: curQty + qtyInt,
        nowIso
      })

      if (activeRollId) {
        const roll = sqlite
          .prepare(`SELECT id, qty_int AS qtyInt, initial_qty_int AS initialQtyInt FROM fabric_rolls WHERE id = ?`)
          .get(activeRollId) as { id: number; qtyInt: number; initialQtyInt: number } | undefined
        if (roll) {
          const nextRollQty = roll.qtyInt + qtyInt
          sqlite
            .prepare(`UPDATE fabric_rolls SET qty_int = ?, status = ? WHERE id = ?`)
            .run(nextRollQty, computeRollStatus(nextRollQty, roll.initialQtyInt), roll.id)
        }
      }

      if (ownerType === 'own') {
        const returnUnitCostInt = resolveReturnUnitCostInt(
          sqlite,
          costMethod,
          item.id,
          item.avgCostInt,
          input.productionOrderId ?? null
        )
        movementUnitCostInt = returnUnitCostInt
        const totalValInt = multiplyQtyByMoney(qtyInt, returnUnitCostInt)
        movementTotalCostInt = totalValInt
        if (costMethod === 'fifo') {
          addCostLayer(sqlite, {
            itemId: item.id,
            qtyInt,
            unitCostInt: returnUnitCostInt,
            sourceType: 'return_from_order',
            createdAt: nowIso
          })
        }
        if (totalValInt > 0) {
          postSystemJournalEntry(sqlite, {
            journalType: 'system',
            description: `مرتجع خامات من التشغيل: ${item.name} (${loc.nameAr})`,
            referenceType: 'stock_movement',
            referenceId: String(input.productionOrderId ?? item.id),
            lines: [
              { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: totalValInt, creditInt: 0, department: loc.department },
              { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: totalValInt, department: loc.department }
            ]
          })
        }
      }
    } else if (op === 'customer_return') {
      movementUnitCostInt = 0
      const curQty = getBalanceQtyInt(sqlite, item.id, loc.id, 'customer', ownerCustomerId)
      assertSufficientBalance(sqlite, curQty, qtyInt, 'customer')
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType: 'customer',
        ownerCustomerId,
        nextQtyInt: curQty - qtyInt,
        nowIso
      })

      if (activeRollId) {
        const roll = sqlite
          .prepare(`SELECT id, qty_int AS qtyInt, initial_qty_int AS initialQtyInt FROM fabric_rolls WHERE id = ?`)
          .get(activeRollId) as { id: number; qtyInt: number; initialQtyInt: number } | undefined
        if (!roll || roll.qtyInt < qtyInt) throw new Error('رصيد الرول لا يكفي لإرجاع العهدة')
        const remain = roll.qtyInt - qtyInt
        sqlite
          .prepare(`UPDATE fabric_rolls SET qty_int = ?, status = ? WHERE id = ?`)
          .run(remain, computeRollStatus(remain, roll.initialQtyInt), roll.id)
      }
    } else if (op === 'waste') {
      const curQty = getBalanceQtyInt(sqlite, item.id, loc.id, ownerType, ownerCustomerId)
      assertSufficientBalance(sqlite, curQty, qtyInt, ownerType)
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType,
        ownerCustomerId,
        nextQtyInt: curQty - qtyInt,
        nowIso
      })

      if (activeRollId) {
        const roll = sqlite
          .prepare(`SELECT id, qty_int AS qtyInt, initial_qty_int AS initialQtyInt FROM fabric_rolls WHERE id = ?`)
          .get(activeRollId) as { id: number; qtyInt: number; initialQtyInt: number } | undefined
        if (!roll || roll.qtyInt < qtyInt) throw new Error('رصيد الرول لا يكفي لتسجيل الهالك')
        const remain = roll.qtyInt - qtyInt
        sqlite
          .prepare(`UPDATE fabric_rolls SET qty_int = ?, status = ? WHERE id = ?`)
          .run(remain, computeRollStatus(remain, roll.initialQtyInt), roll.id)
      }

      if (ownerType === 'own') {
        const consumed =
          costMethod === 'fifo'
            ? consumeCostLayers(sqlite, item.id, qtyInt, item.avgCostInt)
            : {
                totalCostInt: multiplyQtyByMoney(qtyInt, item.avgCostInt),
                unitCostInt: item.avgCostInt
              }
        movementUnitCostInt = consumed.unitCostInt
        movementTotalCostInt = consumed.totalCostInt
        const totalValInt = consumed.totalCostInt
        if (totalValInt > 0) {
          postSystemJournalEntry(sqlite, {
            journalType: 'system',
            description: `هالك وتالف خامات: ${item.name} (${loc.nameAr})`,
            referenceType: 'stock_movement',
            referenceId: String(item.id),
            lines: [
              { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: totalValInt, creditInt: 0, department: loc.department },
              { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: totalValInt, department: loc.department }
            ]
          })
        }
      }
    } else if (op === 'adjustment') {
      if (ownerType === 'customer' && qtyInt < 0) {
        throw new Error('رصيد أمانة العميل لا يمكن أن يكون سالباً')
      }
      const curQty = getBalanceQtyInt(sqlite, item.id, loc.id, ownerType, ownerCustomerId)
      const deltaInt = qtyInt - curQty
      upsertBalance(sqlite, {
        itemId: item.id,
        locationId: loc.id,
        ownerType,
        ownerCustomerId,
        nextQtyInt: qtyInt,
        nowIso
      })

      if (ownerType === 'own' && deltaInt !== 0) {
        let adjUnitCostInt = item.avgCostInt
        let absValInt = multiplyQtyByMoney(Math.abs(deltaInt), item.avgCostInt)
        if (costMethod === 'fifo') {
          if (deltaInt > 0) {
            adjUnitCostInt = getLayerUnitCostInt(sqlite, item.id, item.avgCostInt)
            addCostLayer(sqlite, {
              itemId: item.id,
              qtyInt: deltaInt,
              unitCostInt: adjUnitCostInt,
              sourceType: 'adjustment',
              createdAt: nowIso
            })
            absValInt = multiplyQtyByMoney(deltaInt, adjUnitCostInt)
          } else {
            const consumed = consumeCostLayers(sqlite, item.id, Math.abs(deltaInt), item.avgCostInt)
            adjUnitCostInt = consumed.unitCostInt
            absValInt = consumed.totalCostInt
          }
        }
        movementUnitCostInt = adjUnitCostInt
        movementTotalCostInt = absValInt
        if (absValInt > 0) {
          postSystemJournalEntry(sqlite, {
            journalType: 'system',
            description: `تسوية جرد مخزون: ${item.name} (${loc.nameAr})`,
            referenceType: 'stock_movement',
            referenceId: String(item.id),
            lines:
              deltaInt > 0
                ? [
                    { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: absValInt, creditInt: 0, department: loc.department },
                    { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: 0, creditInt: absValInt, department: loc.department }
                  ]
                : [
                    { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: absValInt, creditInt: 0, department: loc.department },
                    { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: absValInt, department: loc.department }
                  ]
          })
        }
      }
    }

    const nextOwnTotal = recomputeItemOnHandQty(sqlite, item.id)

    const moveInfo = insertMovement.run(
      item.id,
      input.productionOrderId ?? null,
      loc.id,
      toLocationId,
      ownerType,
      ownerCustomerId,
      activeRollId,
      op,
      qtyInt,
      movementUnitCostInt,
      movementTotalCostInt,
      input.deliveryNoteNo,
      input.reason,
      loc.department,
      actorUserId,
      nowIso
    )

    const moveId = Number(moveInfo.lastInsertRowid)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'STOCK_MOVEMENT',
      tableName: 'stock_movements',
      recordId: String(moveId),
      newValue: {
        operation: op,
        locationCode: loc.code,
        toLocationCode: input.toLocationCode ?? null,
        ownerType,
        ownerCustomerId,
        qtyInt,
        nextOwnTotal,
        nextAvgCostInt,
        costMethod,
        movementTotalCostInt
      }
    })

    return {
      id: moveId,
      itemId: item.id,
      itemName: item.name,
      sku: item.sku,
      movementType: op,
      locationCode: loc.code,
      locationName: loc.nameAr,
      toLocationCode: input.toLocationCode ?? null,
      ownerType,
      ownerCustomerId,
      qtyInt,
      unitCostInt: showCost && ownerType === 'own' ? movementUnitCostInt : null,
      createdAt: nowIso
    }
  })

  return tx()
}

/**
 * Legacy-compatible wrapper for simple in/out/adjustment movements on MAIN (own).
 */
export function recordStockMovement(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: { itemId: number; movementType: 'in' | 'out' | 'adjustment'; qty: number; unitCost: number }
): StockMovementDto {
  const operation: InventoryOperationInput['operation'] =
    input.movementType === 'in'
      ? 'purchase_receipt'
      : input.movementType === 'out'
        ? 'waste'
        : 'adjustment'

  return executeInventoryOperation(sqlite, actorUserId, role, {
    operation,
    itemId: input.itemId,
    locationCode: 'MAIN',
    ownerType: 'own',
    qty: input.qty,
    unitCost: input.unitCost,
    deliveryNoteNo: '',
    reason: input.movementType === 'out' ? 'صرف مباشر' : '',
    colorLot: '',
    paymentMethod: 'credit'
  })
}

export function listCustomerCustody(
  sqlite: Database.Database,
  role: UserRole,
  customerId?: number
): CustomerCustodyRowDto[] {
  const allowedCodes = getAllowedLocationCodesForRole(sqlite, role)
  const filter = customerId ? 'AND sb.owner_customer_id = ?' : ''
  const params = customerId ? [customerId] : []

  const rows = sqlite
    .prepare(
      `SELECT sb.owner_customer_id AS customerId, c.name AS customerName,
              i.id AS itemId, i.sku, i.name AS itemName, i.unit,
              sl.code AS locationCode, sl.name_ar AS locationName,
              sb.qty_int AS qtyInt,
              COALESCE(
                (SELECT MIN(sm.created_at) FROM stock_movements sm
                 WHERE sm.item_id = i.id AND sm.owner_customer_id = sb.owner_customer_id
                   AND sm.movement_type = 'customer_receipt'),
                sb.updated_at
              ) AS receivedAt
       FROM stock_balances sb
       INNER JOIN items i ON i.id = sb.item_id
       INNER JOIN stock_locations sl ON sl.id = sb.location_id
       INNER JOIN customers c ON c.id = sb.owner_customer_id
       WHERE sb.owner_type = 'customer' AND sb.qty_int > 0 AND i.deleted_at IS NULL ${filter}
       ORDER BY c.name ASC, i.name ASC`
    )
    .all(...params) as Array<{
    customerId: number
    customerName: string
    itemId: number
    sku: string
    itemName: string
    unit: string
    locationCode: string
    locationName: string
    qtyInt: number
    receivedAt: string
  }>

  const nowMs = Date.now()
  return rows
    .filter((r) => !allowedCodes || allowedCodes.includes(r.locationCode))
    .map((r) => {
      const daysHeld = Math.max(
        0,
        Math.floor((nowMs - new Date(r.receivedAt).getTime()) / (24 * 60 * 60 * 1000))
      )
      return {
        ...r,
        rollNo: null,
        daysHeld
      }
    })
}

export function getCustodyReconciliation(
  sqlite: Database.Database,
  customerId?: number
): CustodyReconciliationRowDto[] {
  const tolerancePct = Number(
    getSetting(sqlite, 'custody_reconciliation_tolerance_pct', '2')
  )
  const filter = customerId ? 'AND c.id = ?' : ''
  const params = customerId ? [customerId] : []

  const pairs = sqlite
    .prepare(
      `SELECT DISTINCT sm.owner_customer_id AS customerId, c.name AS customerName,
              i.id AS itemId, i.sku, i.name AS itemName, i.unit
       FROM stock_movements sm
       INNER JOIN customers c ON c.id = sm.owner_customer_id
       INNER JOIN items i ON i.id = sm.item_id
       WHERE sm.owner_type = 'customer' AND sm.owner_customer_id IS NOT NULL ${filter}
       ORDER BY c.name ASC, i.name ASC`
    )
    .all(...params) as Array<{
    customerId: number
    customerName: string
    itemId: number
    sku: string
    itemName: string
    unit: string
  }>

  const aggMovements = sqlite.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN movement_type = 'customer_receipt' THEN qty_int ELSE 0 END), 0) AS receivedInt,
       COALESCE(SUM(CASE WHEN movement_type = 'issue_to_order' THEN qty_int ELSE 0 END), 0) -
       COALESCE(SUM(CASE WHEN movement_type = 'return_from_order' THEN qty_int ELSE 0 END), 0) AS usedInt,
       COALESCE(SUM(CASE WHEN movement_type = 'customer_return' THEN qty_int ELSE 0 END), 0) AS returnedInt,
       COALESCE(SUM(CASE WHEN movement_type = 'waste' THEN qty_int ELSE 0 END), 0) AS wasteInt
     FROM stock_movements
     WHERE owner_type = 'customer' AND owner_customer_id = ? AND item_id = ?`
  )

  const getRem = sqlite.prepare(
    `SELECT COALESCE(SUM(qty_int), 0) AS remainingInt
     FROM stock_balances
     WHERE owner_type = 'customer' AND owner_customer_id = ? AND item_id = ?`
  )

  return pairs.map((p) => {
    const agg = aggMovements.get(p.customerId, p.itemId) as {
      receivedInt: number
      usedInt: number
      returnedInt: number
      wasteInt: number
    }
    const rem = getRem.get(p.customerId, p.itemId) as { remainingInt: number }
    const accounted = agg.usedInt + agg.returnedInt + agg.wasteInt + rem.remainingInt
    const diffInt = agg.receivedInt - accounted
    const toleranceInt = Math.round((agg.receivedInt * tolerancePct) / 100)
    const flagged = Math.abs(diffInt) > toleranceInt

    return {
      ...p,
      receivedInt: agg.receivedInt,
      usedInt: agg.usedInt,
      returnedInt: agg.returnedInt,
      wasteInt: agg.wasteInt,
      remainingInt: rem.remainingInt,
      diffInt,
      tolerancePct,
      flagged
    }
  })
}
