import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import type { InventoryOperationInput, StockMovementDto } from '@shared/contracts'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import { writeAuditLog } from '@main/services/audit'

/**
 * عهدة العملاء (Customer custody).
 *
 * العميل بيسلّم بضاعة (قماش، عينات، تيشيرتات للطباعة) فبتتحفظ في المخزن باسمه
 * (owner_type = 'customer'), وبتتصرف على أمر تشغيل، وبيترجع الباقي له.
 * كل ده بيتسجل في stock_movements و stock_balances — نفس مصدر الحقيقة للمخزون
 * وتقارير التسوية — فمفيش جدول موازي بيفصل الأرقام عن بعضها.
 *
 * الكشف هنا بيقرأ الحركات ويرتّبها FIFO: أول عهدة دخلت هي أول واحدة بتتصرف،
 * فتقدر تقول «العهدة دي لسه مفتوحة عند العميل من كذا يوم» وتنبّه عليها.
 */

export interface CustodyBalanceDto {
  itemId: number
  sku: string
  itemName: string
  unit: string
  locationCode: string
  locationName: string
  qtyInt: number
  updatedAt: string
  daysHeld: number
}

export interface CustodyReceiptDto {
  id: number
  itemId: number
  sku: string
  itemName: string
  unit: string
  receivedAt: string
  qtyInt: number
  openQtyInt: number
  consumedQtyInt: number
  reason: string
  deliveryNoteNo: string
  locationName: string
  daysHeld: number
  stale: boolean
}

export interface CustodyMovementDto {
  id: number
  createdAt: string
  movementType: string
  itemId: number
  itemName: string
  unit: string
  qtyInt: number
  direction: 'in' | 'out'
  locationName: string
  orderId: number | null
  orderNumber: string | null
  reason: string
  deliveryNoteNo: string
  userName: string
}

export interface CustodyItemSummaryDto {
  itemId: number
  sku: string
  itemName: string
  unit: string
  receivedInt: number
  issuedInt: number
  returnedInt: number
  wasteInt: number
  remainingInt: number
  diffInt: number
  flagged: boolean
}

export interface CustodyOrderOptionDto {
  id: number
  orderNumber: string
  department: string
  status: string
  qty: number
  dueDate: string
  issuedInt: number
}

export interface CustodyOverviewDto {
  partyId: number
  customerId: number | null
  customerName: string
  customerCode: string
  alertDays: number
  tolerancePct: number
  totals: {
    receivedInt: number
    issuedInt: number
    returnedInt: number
    wasteInt: number
    remainingInt: number
    openReceipts: number
    staleReceipts: number
    oldestDays: number
  }
  receipts: CustodyReceiptDto[]
  items: CustodyItemSummaryDto[]
  balances: CustodyBalanceDto[]
  movements: CustodyMovementDto[]
  orders: CustodyOrderOptionDto[]
}

interface PartyRow {
  id: number
  code: string
  name: string
  phone: string
  customerId: number | null
}

const IN_TYPES = new Set(['customer_receipt', 'return_from_order'])

function getSetting(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

function daysBetween(fromIso: string, nowMs: number): number {
  const at = new Date(fromIso).getTime()
  if (!Number.isFinite(at)) return 0
  return Math.max(0, Math.floor((nowMs - at) / (24 * 60 * 60 * 1000)))
}

function requireParty(sqlite: Database.Database, partyId: number): PartyRow {
  const party = sqlite
    .prepare(
      `SELECT id, code, name, phone, legacy_customer_id AS customerId
       FROM parties WHERE id = ? AND deleted_at IS NULL`
    )
    .get(partyId) as PartyRow | undefined
  if (!party) throw new Error('العميل غير موجود أو محذوف')
  return party
}

/**
 * ملف العميل بيفضل شغال حتى لو الأثر القديم (customers) مش موجود،
 * فأول عهدة بتعمل سطر العميل القديم وتربطه بالملف الموحّد.
 */
function ensureLegacyCustomer(sqlite: Database.Database, party: PartyRow): number {
  if (party.customerId) return party.customerId
  const nowIso = new Date().toISOString()
  const code = `CUS-P${party.id}`
  const existing = sqlite.prepare(`SELECT id FROM customers WHERE code = ?`).get(code) as
    | { id: number }
    | undefined
  const customerId = existing
    ? existing.id
    : Number(
        sqlite
          .prepare(
            `INSERT INTO customers (code, name, phone, balance_int, created_at)
             VALUES (?, ?, ?, 0, ?)`
          )
          .run(code, party.name, party.phone ?? '', nowIso).lastInsertRowid
      )
  sqlite.prepare(`UPDATE parties SET legacy_customer_id = ? WHERE id = ?`).run(customerId, party.id)
  return customerId
}

function requireItem(sqlite: Database.Database, itemId: number) {
  const item = sqlite
    .prepare(`SELECT id, sku, name, unit FROM items WHERE id = ? AND deleted_at IS NULL`)
    .get(itemId) as { id: number; sku: string; name: string; unit: string } | undefined
  if (!item) throw new Error('الصنف غير موجود أو محذوف')
  return item
}

function departmentLocationCode(department: string): string {
  if (department === 'silk_screen') return 'SILKSCREEN'
  if (department === 'dtf') return 'DTF'
  if (department === 'lc') return 'LC'
  return 'SEWING'
}

/** كشف العهدة الكامل لعميل: أرصدة، عهود مفتوحة، تسوية، حركة، وأوامر التشغيل. */
export function getCustodyOverview(
  sqlite: Database.Database,
  partyId: number
): CustodyOverviewDto {
  const party = requireParty(sqlite, partyId)
  const alertDays = Math.max(1, Number(getSetting(sqlite, 'cus_custody_alert_days', '30')) || 30)
  const tolerancePct = Math.max(
    0,
    Number(getSetting(sqlite, 'custody_reconciliation_tolerance_pct', '2')) || 0
  )
  const nowMs = Date.now()
  const customerId = party.customerId

  const empty: CustodyOverviewDto = {
    partyId: party.id,
    customerId,
    customerName: party.name,
    customerCode: party.code,
    alertDays,
    tolerancePct,
    totals: {
      receivedInt: 0,
      issuedInt: 0,
      returnedInt: 0,
      wasteInt: 0,
      remainingInt: 0,
      openReceipts: 0,
      staleReceipts: 0,
      oldestDays: 0
    },
    receipts: [],
    items: [],
    balances: [],
    movements: [],
    orders: []
  }
  if (!customerId) return empty

  const balances = sqlite
    .prepare(
      `SELECT sb.item_id AS itemId, i.sku, i.name AS itemName, i.unit,
              sl.code AS locationCode, sl.name_ar AS locationName,
              sb.qty_int AS qtyInt, sb.updated_at AS updatedAt
       FROM stock_balances sb
       INNER JOIN items i ON i.id = sb.item_id
       INNER JOIN stock_locations sl ON sl.id = sb.location_id
       WHERE sb.owner_type = 'customer' AND sb.owner_customer_id = ? AND sb.qty_int > 0
       ORDER BY i.name ASC, sl.code ASC`
    )
    .all(customerId) as Array<{
    itemId: number
    sku: string
    itemName: string
    unit: string
    locationCode: string
    locationName: string
    qtyInt: number
    updatedAt: string
  }>

  const receiptsRaw = sqlite
    .prepare(
      `SELECT sm.id, sm.item_id AS itemId, i.sku, i.name AS itemName, i.unit,
              sm.qty_int AS qtyInt, sm.created_at AS receivedAt,
              sm.reason, sm.delivery_note_no AS deliveryNoteNo,
              COALESCE(sl.name_ar, '') AS locationName
       FROM stock_movements sm
       INNER JOIN items i ON i.id = sm.item_id
       LEFT JOIN stock_locations sl ON sl.id = sm.location_id
       WHERE sm.owner_type = 'customer' AND sm.owner_customer_id = ?
         AND sm.movement_type = 'customer_receipt'
       ORDER BY sm.created_at ASC, sm.id ASC`
    )
    .all(customerId) as Array<{
    id: number
    itemId: number
    sku: string
    itemName: string
    unit: string
    qtyInt: number
    receivedAt: string
    reason: string
    deliveryNoteNo: string
    locationName: string
  }>

  const agg = sqlite
    .prepare(
      `SELECT sm.item_id AS itemId, i.sku, i.name AS itemName, i.unit,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_receipt' THEN sm.qty_int ELSE 0 END), 0) AS receivedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'issue_to_order' THEN sm.qty_int ELSE 0 END), 0) AS issuedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_return' THEN sm.qty_int ELSE 0 END), 0) AS returnedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'waste' THEN sm.qty_int ELSE 0 END), 0) AS wasteInt
       FROM stock_movements sm
       INNER JOIN items i ON i.id = sm.item_id
       WHERE sm.owner_type = 'customer' AND sm.owner_customer_id = ?
       GROUP BY sm.item_id, i.sku, i.name, i.unit`
    )
    .all(customerId) as Array<{
    itemId: number
    sku: string
    itemName: string
    unit: string
    receivedInt: number
    issuedInt: number
    returnedInt: number
    wasteInt: number
  }>

  const remainingByItem = new Map<number, number>()
  for (const b of balances) {
    remainingByItem.set(b.itemId, (remainingByItem.get(b.itemId) ?? 0) + b.qtyInt)
  }

  // FIFO: بنوزّع الصادر على العهود من الأقدم للأحدث، فالباقي في كل عهدة حقيقي.
  const outByItem = new Map<number, number>()
  for (const row of agg) {
    outByItem.set(row.itemId, row.issuedInt + row.returnedInt + row.wasteInt)
  }

  const receipts: CustodyReceiptDto[] = []
  for (const row of receiptsRaw) {
    const pendingOut = outByItem.get(row.itemId) ?? 0
    const consumed = Math.min(row.qtyInt, pendingOut)
    outByItem.set(row.itemId, pendingOut - consumed)
    const openQtyInt = row.qtyInt - consumed
    const daysHeld = daysBetween(row.receivedAt, nowMs)
    receipts.push({
      ...row,
      openQtyInt,
      consumedQtyInt: consumed,
      daysHeld,
      stale: openQtyInt > 0 && daysHeld >= alertDays
    })
  }

  const items: CustodyItemSummaryDto[] = agg
    .map((row) => {
      const remainingInt = remainingByItem.get(row.itemId) ?? 0
      const diffInt =
        row.receivedInt - (row.issuedInt + row.returnedInt + row.wasteInt + remainingInt)
      const toleranceInt = Math.round((row.receivedInt * tolerancePct) / 100)
      return {
        itemId: row.itemId,
        sku: row.sku,
        itemName: row.itemName,
        unit: row.unit,
        receivedInt: row.receivedInt,
        issuedInt: row.issuedInt,
        returnedInt: row.returnedInt,
        wasteInt: row.wasteInt,
        remainingInt,
        diffInt,
        flagged: Math.abs(diffInt) > toleranceInt
      }
    })
    .sort((a, b) => a.itemName.localeCompare(b.itemName, 'ar'))

  const movementsRaw = sqlite
    .prepare(
      `SELECT sm.id, sm.created_at AS createdAt, sm.movement_type AS movementType,
              sm.item_id AS itemId, i.name AS itemName, i.unit, sm.qty_int AS qtyInt,
              COALESCE(sl.name_ar, '') AS locationName,
              sm.production_order_id AS orderId, po.order_number AS orderNumber,
              sm.reason, sm.delivery_note_no AS deliveryNoteNo,
              COALESCE(u.full_name, u.username, 'النظام') AS userName
       FROM stock_movements sm
       INNER JOIN items i ON i.id = sm.item_id
       LEFT JOIN stock_locations sl ON sl.id = sm.location_id
       LEFT JOIN production_orders po ON po.id = sm.production_order_id
       LEFT JOIN users u ON u.id = sm.created_by_user_id
       WHERE sm.owner_type = 'customer' AND sm.owner_customer_id = ?
         AND sm.movement_type IN ('customer_receipt', 'issue_to_order', 'customer_return', 'waste', 'return_from_order')
       ORDER BY sm.created_at DESC, sm.id DESC
       LIMIT 300`
    )
    .all(customerId) as Array<Omit<CustodyMovementDto, 'direction'>>

  const movements: CustodyMovementDto[] = movementsRaw.map((m) => ({
    ...m,
    direction: IN_TYPES.has(m.movementType) ? ('in' as const) : ('out' as const)
  }))

  const orders = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.department, po.status,
              po.qty, po.due_date AS dueDate,
              COALESCE((
                SELECT SUM(sm.qty_int) FROM stock_movements sm
                WHERE sm.production_order_id = po.id
                  AND sm.movement_type = 'issue_to_order'
                  AND sm.owner_type = 'customer'
                  AND sm.owner_customer_id = po.customer_id
              ), 0) AS issuedInt
       FROM production_orders po
       WHERE po.customer_id = ? AND po.deleted_at IS NULL AND po.status != 'cancelled'
       ORDER BY po.id DESC
       LIMIT 100`
    )
    .all(customerId) as CustodyOrderOptionDto[]

  const openReceipts = receipts.filter((r) => r.openQtyInt > 0)
  const totals = {
    receivedInt: agg.reduce((s, r) => s + r.receivedInt, 0),
    issuedInt: agg.reduce((s, r) => s + r.issuedInt, 0),
    returnedInt: agg.reduce((s, r) => s + r.returnedInt, 0),
    wasteInt: agg.reduce((s, r) => s + r.wasteInt, 0),
    remainingInt: balances.reduce((s, b) => s + b.qtyInt, 0),
    openReceipts: openReceipts.length,
    staleReceipts: openReceipts.filter((r) => r.stale).length,
    oldestDays: openReceipts.reduce((max, r) => Math.max(max, r.daysHeld), 0)
  }

  return {
    ...empty,
    totals,
    receipts,
    items,
    balances: balances.map((b) => ({ ...b, daysHeld: daysBetween(b.updatedAt, nowMs) })),
    movements,
    orders
  }
}

export interface CustodyReceiptInput {
  partyId: number
  itemId: number
  locationCode: InventoryOperationInput['locationCode']
  qty: number
  description: string
  date?: string
  deliveryNoteNo?: string
  rollNo?: string
  colorLot?: string
  weightKg?: number | null
}

/** تسجيل بضاعة سلّمها العميل (عهدة جديدة). */
export function recordCustodyReceipt(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: CustodyReceiptInput
): StockMovementDto {
  const party = requireParty(sqlite, input.partyId)
  requireItem(sqlite, input.itemId)
  if (!(input.qty > 0)) throw new Error('كمية العهدة لازم تكون أكبر من صفر')
  const description = input.description.trim()
  if (description.length < 3) throw new Error('اكتب وصف العهدة (نوع البضاعة المستلمة)')

  const tx = sqlite.transaction((): StockMovementDto => {
    const customerId = ensureLegacyCustomer(sqlite, party)
    const move = executeInventoryOperation(sqlite, actorUserId, role, {
      operation: 'customer_receipt',
      itemId: input.itemId,
      locationCode: input.locationCode,
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: input.qty,
      unitCost: 0,
      deliveryNoteNo: input.deliveryNoteNo ?? '',
      reason: description,
      rollNo: input.rollNo?.trim() || undefined,
      colorLot: input.colorLot ?? '',
      weightKg: input.weightKg ?? null,
      paymentMethod: 'credit',
      date: input.date
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CUSTODY_RECEIPT',
      tableName: 'stock_movements',
      recordId: String(move.id),
      newValue: {
        partyId: party.id,
        customerId,
        itemId: input.itemId,
        qtyInt: move.qtyInt,
        description,
        date: input.date ?? null
      }
    })
    return move
  })
  return tx()
}

export interface CustodyIssueInput {
  partyId: number
  itemId: number
  productionOrderId: number
  locationCode: InventoryOperationInput['locationCode']
  qty: number
  description?: string
  date?: string
}

/**
 * صرف عهدة على أمر تشغيل: الكمية بتتخصم من رصيد العميل والحركة بتتربط بالأمر.
 * لو الرصيد في المخزن الرئيسي والقاعدة بتمنع الصرف المباشر منه، بنحوّل لمخزن
 * القسم الأول ثم نصرف — زي ما شاشة المخزون بتعمل، وبنسجل الاتنين في الكشف.
 */
export function issueCustodyToOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: CustodyIssueInput
): StockMovementDto {
  const party = requireParty(sqlite, input.partyId)
  requireItem(sqlite, input.itemId)
  if (!(input.qty > 0)) throw new Error('الكمية المصروفة لازم تكون أكبر من صفر')
  if (!party.customerId) throw new Error('مفيش رصيد عهدة مسجل للعميل ده — سجّل استلام العهدة الأول')
  const customerId = party.customerId

  const order = sqlite
    .prepare(
      `SELECT id, order_number AS orderNumber, department, status
       FROM production_orders
       WHERE id = ? AND customer_id = ? AND deleted_at IS NULL`
    )
    .get(input.productionOrderId, customerId) as
    | { id: number; orderNumber: string; department: string; status: string }
    | undefined
  if (!order) throw new Error('أمر التشغيل مش تابع للعميل ده')
  if (order.status === 'cancelled') throw new Error('الأمر ملغي — مش ممكن الصرف عليه')

  const reason = input.description?.trim() || `صرف عهدة على الأمر ${order.orderNumber}`

  const tx = sqlite.transaction((): StockMovementDto => {
    let locationCode = input.locationCode
    if (
      locationCode === 'MAIN' &&
      getSetting(sqlite, 'allow_direct_issue_from_main', 'false') !== 'true'
    ) {
      const deptCode = departmentLocationCode(order.department)
      executeInventoryOperation(sqlite, actorUserId, role, {
        operation: 'transfer',
        itemId: input.itemId,
        locationCode: 'MAIN',
        toLocationCode: deptCode as InventoryOperationInput['toLocationCode'],
        ownerType: 'customer',
        ownerCustomerId: customerId,
        qty: input.qty,
        unitCost: 0,
        deliveryNoteNo: '',
        reason: 'تحويل تلقائي لمخزن القسم قبل صرف العهدة',
        colorLot: '',
        paymentMethod: 'credit',
        date: input.date
      })
      locationCode = deptCode as InventoryOperationInput['locationCode']
    }

    const move = executeInventoryOperation(sqlite, actorUserId, role, {
      operation: 'issue_to_order',
      itemId: input.itemId,
      locationCode,
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: input.qty,
      unitCost: 0,
      productionOrderId: order.id,
      deliveryNoteNo: '',
      reason,
      colorLot: '',
      paymentMethod: 'credit',
      date: input.date
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CUSTODY_ISSUE',
      tableName: 'stock_movements',
      recordId: String(move.id),
      newValue: {
        partyId: party.id,
        customerId,
        itemId: input.itemId,
        qtyInt: move.qtyInt,
        productionOrderId: order.id,
        orderNumber: order.orderNumber,
        locationCode
      }
    })
    return move
  })
  return tx()
}

export interface CustodyReturnInput {
  partyId: number
  itemId: number
  locationCode: InventoryOperationInput['locationCode']
  qty: number
  reason?: string
  date?: string
}

/** إرجاع الباقي من العهدة للعميل. */
export function returnCustody(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: CustodyReturnInput
): StockMovementDto {
  const party = requireParty(sqlite, input.partyId)
  requireItem(sqlite, input.itemId)
  if (!(input.qty > 0)) throw new Error('الكمية المرتجعة لازم تكون أكبر من صفر')
  if (!party.customerId) throw new Error('مفيش عهدة مسجلة للعميل ده')
  const customerId = party.customerId

  const tx = sqlite.transaction((): StockMovementDto => {
    const move = executeInventoryOperation(sqlite, actorUserId, role, {
      operation: 'customer_return',
      itemId: input.itemId,
      locationCode: input.locationCode,
      ownerType: 'customer',
      ownerCustomerId: customerId,
      qty: input.qty,
      unitCost: 0,
      deliveryNoteNo: '',
      reason: input.reason?.trim() || 'إرجاع باقي العهدة للعميل',
      colorLot: '',
      paymentMethod: 'credit',
      date: input.date
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CUSTODY_RETURN',
      tableName: 'stock_movements',
      recordId: String(move.id),
      newValue: {
        partyId: party.id,
        customerId,
        itemId: input.itemId,
        qtyInt: move.qtyInt,
        reason: input.reason?.trim() || 'إرجاع باقي العهدة للعميل'
      }
    })
    return move
  })
  return tx()
}
