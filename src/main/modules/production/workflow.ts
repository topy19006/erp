import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import type {
  FloorBoardDto,
  FloorOrderRowDto,
  OrderFloorDetailDto,
  ProductionApprovalDto,
  ProductionStatusEventDto
} from '@shared/productionFloorContracts'
import {
  APPROVAL_GATED_STATUS,
  FLOOR_APPROVAL_REQUIRED_MESSAGE,
  assertFloorTransition,
  assertFloorTransitionRole,
  canonicalFloorStatus,
  isMaterialReady,
  type FloorStatus
} from '@shared/productionWorkflow'
import { writeAuditLog } from '@main/services/audit'
import { getMaterialSummary, listMaterialIssues, MATERIAL_READY_DEFAULT_PCT, MATERIAL_READY_SETTING_KEY, readNumberSetting } from './materials'
import { getTimeSummary, listTimeTickets } from './timeTickets'
import { computeOrderVariance, isOrderClosed } from './variance'

/**
 * سير عمل أمر التشغيل (الحل 19) + بوابة الموافقة قبل الطباعة (الحل 21)
 * + لوحة الإنتاج والتأخير (الحل 20).
 *
 * الحالة في قاعدة البيانات بتتخزن بالاسم القديم (draft / confirmed / in_progress /
 * completed / delivered / cancelled) عشان كل الشاشات والتقارير القديمة تفضل شغالة،
 * والمسار المعتمد بيتعرض في الواجهة بالترجمة: مسودة ← معتمد ← على الماكينة ← تشطيب ← مسلَّم.
 */

/** ترجمة الحالة المعروضة للاسم المخزّن في قاعدة البيانات. */
export function dbStatusFor(status: FloorStatus): string {
  switch (status) {
    case 'draft':
      return 'draft'
    case 'approved':
      return 'confirmed'
    case 'on_machine':
      return 'in_progress'
    case 'finishing':
      return 'completed'
    case 'delivered':
      return 'delivered'
    case 'cancelled':
      return 'cancelled'
  }
}

interface OrderCore {
  id: number
  orderNumber: string
  customerName: string
  department: string
  status: string
  startDate: string
  dueDate: string
  qty: number
}

function getOrderCore(sqlite: Database.Database, orderId: number): OrderCore {
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, c.name AS customerName, po.department,
              po.status, po.start_date AS startDate, po.due_date AS dueDate, po.qty
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ? AND po.deleted_at IS NULL`
    )
    .get(orderId) as OrderCore | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')
  return row
}

export function listStatusEvents(
  sqlite: Database.Database,
  orderId: number
): ProductionStatusEventDto[] {
  const rows = sqlite
    .prepare(
      `SELECT e.id, e.from_status AS fromStatus, e.to_status AS toStatus,
              COALESCE(u.full_name, 'النظام') AS actorName, e.actor_role AS actorRole,
              e.note, e.created_at AS createdAt
       FROM production_status_events e
       LEFT JOIN users u ON u.id = e.actor_user_id
       WHERE e.production_order_id = ?
       ORDER BY e.id ASC`
    )
    .all(orderId) as Array<{
    id: number
    fromStatus: string
    toStatus: string
    actorName: string
    actorRole: string
    note: string
    createdAt: string
  }>
  return rows.map((r) => ({
    id: r.id,
    fromStatus: r.fromStatus,
    toStatus: canonicalFloorStatus(r.toStatus),
    actorName: r.actorName,
    actorRole: r.actorRole,
    note: r.note,
    createdAt: r.createdAt
  }))
}

export function listApprovals(
  sqlite: Database.Database,
  orderId: number
): ProductionApprovalDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, approval_type AS approvalType, approver_name AS approverName,
              approved_at AS approvedAt, note, revoked_at AS revokedAt
       FROM production_order_approvals
       WHERE production_order_id = ?
       ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    id: number
    approvalType: 'customer' | 'manager'
    approverName: string
    approvedAt: string
    note: string
    revokedAt: string | null
  }>
  return rows.map((r) => ({
    id: r.id,
    approvalType: r.approvalType,
    approverName: r.approverName,
    approvedAt: r.approvedAt,
    note: r.note,
    active: r.revokedAt === null,
    revokedAt: r.revokedAt
  }))
}

export function getActiveApproval(
  sqlite: Database.Database,
  orderId: number
): ProductionApprovalDto | null {
  return listApprovals(sqlite, orderId).find((a) => a.active) ?? null
}

function insertStatusEvent(
  sqlite: Database.Database,
  params: {
    orderId: number
    fromStatus: string
    toStatus: string
    actorUserId: number
    actorRole: string
    note: string
  }
): void {
  sqlite
    .prepare(
      `INSERT INTO production_status_events
        (production_order_id, from_status, to_status, actor_user_id, actor_role, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.orderId,
      params.fromStatus,
      params.toStatus,
      params.actorUserId,
      params.actorRole,
      params.note,
      new Date().toISOString()
    )
}

/**
 * تحريك الأمر لحالة جديدة: يتحقق من المسار ومن دور المستخدم،
 * ويمنع الوصول لحالة «معتمد» أو «على الماكينة» قبل موافقة مسجّلة،
 * وبيسجل مين حرّك الأمر وامتى.
 */
export function transitionFloorStatus(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  orderId: number,
  nextStatus: FloorStatus,
  note = ''
): OrderFloorDetailDto {
  const order = getOrderCore(sqlite, orderId)
  const from = canonicalFloorStatus(order.status)
  assertFloorTransition(from, nextStatus)
  assertFloorTransitionRole(role, nextStatus)

  if (nextStatus === 'approved' || nextStatus === APPROVAL_GATED_STATUS) {
    if (!getActiveApproval(sqlite, orderId)) {
      throw new Error(FLOOR_APPROVAL_REQUIRED_MESSAGE)
    }
  }
  if (isOrderClosed(sqlite, orderId)) {
    throw new Error('الأمر مقفول — مش ينفع تغيّر حالته بعد الإقفال')
  }

  const dbStatus = dbStatusFor(nextStatus)
  sqlite.transaction(() => {
    sqlite.prepare(`UPDATE production_orders SET status = ? WHERE id = ?`).run(dbStatus, orderId)
    insertStatusEvent(sqlite, {
      orderId,
      fromStatus: order.status,
      toStatus: dbStatus,
      actorUserId,
      actorRole: role,
      note
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'TRANSITION_ORDER_STATUS',
      tableName: 'production_orders',
      recordId: String(orderId),
      oldValue: { status: order.status },
      newValue: { status: dbStatus, note }
    })
  })()

  return getOrderFloorDetail(sqlite, role, orderId)
}

/**
 * تسجيل موافقة (عميل أو مدير) بتاريخ ومن اعتمدها، ومعاها نقل الأمر لـ«معتمد».
 */
export function recordOrderApproval(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderId: number
    approvalType: 'customer' | 'manager'
    approverName: string
    note: string
    approveOrder: boolean
  }
): OrderFloorDetailDto {
  const order = getOrderCore(sqlite, input.orderId)
  if (order.status === 'delivered' || order.status === 'cancelled') {
    throw new Error('مش ينفع تسجل موافقة على أمر مسلَّم أو ملغي')
  }
  if (isOrderClosed(sqlite, input.orderId)) {
    throw new Error('الأمر مقفول — مش ينفع تسجل موافقة بعد الإقفال')
  }

  const nowIso = new Date().toISOString()
  sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO production_order_approvals
          (production_order_id, approval_type, approver_name, approver_user_id, approved_at, note)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.orderId, input.approvalType, input.approverName, actorUserId, nowIso, input.note)
    const approvalId = Number(info.lastInsertRowid)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'RECORD_ORDER_APPROVAL',
      tableName: 'production_order_approvals',
      recordId: String(approvalId),
      newValue: {
        orderId: input.orderId,
        approvalType: input.approvalType,
        approverName: input.approverName
      }
    })

    const from = canonicalFloorStatus(order.status)
    if (input.approveOrder && from === 'draft') {
      assertFloorTransitionRole(role, 'approved')
      const dbStatus = dbStatusFor('approved')
      sqlite.prepare(`UPDATE production_orders SET status = ? WHERE id = ?`).run(dbStatus, input.orderId)
      insertStatusEvent(sqlite, {
        orderId: input.orderId,
        fromStatus: order.status,
        toStatus: dbStatus,
        actorUserId,
        actorRole: role,
        note: input.note || 'اعتماد بعد موافقة مسجّلة'
      })
    }
  })()

  return getOrderFloorDetail(sqlite, role, input.orderId)
}

export function revokeOrderApproval(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  approvalId: number,
  note: string
): { revoked: boolean } {
  const row = sqlite
    .prepare(
      `SELECT id, production_order_id AS orderId, revoked_at AS revokedAt
       FROM production_order_approvals WHERE id = ?`
    )
    .get(approvalId) as { id: number; orderId: number; revokedAt: string | null } | undefined
  if (!row) throw new Error('الموافقة غير موجودة')
  if (row.revokedAt) throw new Error('الموافقة ملغية بالفعل')

  sqlite
    .prepare(`UPDATE production_order_approvals SET revoked_at = ?, revoked_by_user_id = ? WHERE id = ?`)
    .run(new Date().toISOString(), actorUserId, approvalId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'REVOKE_ORDER_APPROVAL',
    tableName: 'production_order_approvals',
    recordId: String(approvalId),
    newValue: { orderId: row.orderId, note }
  })
  return { revoked: true }
}

export function getOrderFloorDetail(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): OrderFloorDetailDto {
  const order = getOrderCore(sqlite, orderId)
  const approvals = listApprovals(sqlite, orderId)
  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      department: order.department,
      status: canonicalFloorStatus(order.status),
      rawStatus: order.status,
      qty: order.qty,
      startDate: order.startDate,
      dueDate: order.dueDate
    },
    events: listStatusEvents(sqlite, orderId),
    approvals,
    hasActiveApproval: approvals.some((a) => a.active),
    issues: listMaterialIssues(sqlite, role, orderId),
    tickets: listTimeTickets(sqlite, role, orderId),
    time: getTimeSummary(sqlite, role, orderId),
    material: getMaterialSummary(sqlite, role, orderId),
    variance: computeOrderVariance(sqlite, role, orderId)
  }
}

function daysBetween(fromDate: string, toDate: string): number {
  const from = new Date(`${fromDate.slice(0, 10)}T00:00:00Z`).getTime()
  const to = new Date(`${toDate.slice(0, 10)}T00:00:00Z`).getTime()
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0
  return Math.round((to - from) / 86400000)
}

/** لوحة الإنتاج (الحل 20): متأخر / على الماكينة / مستني مواد / تشطيب. */
export function getProductionBoard(
  sqlite: Database.Database,
  today: string
): FloorBoardDto {
  const readyPct = readNumberSetting(sqlite, MATERIAL_READY_SETTING_KEY, MATERIAL_READY_DEFAULT_PCT)

  const rows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, c.name AS customerName, po.department,
              po.status, po.due_date AS dueDate, po.qty
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL
       ORDER BY po.due_date ASC, po.id ASC`
    )
    .all() as Array<{
    id: number
    orderNumber: string
    customerName: string
    department: string
    status: string
    dueDate: string
    qty: number
  }>

  const issuedByOrder = new Map<number, number>()
  for (const row of sqlite
    .prepare(
      `SELECT i.production_order_id AS orderId, COALESCE(SUM(l.actual_cost_int), 0) AS issuedInt
       FROM production_material_issues i
       INNER JOIN production_material_issue_lines l ON l.issue_id = i.id
       WHERE i.status = 'posted'
       GROUP BY i.production_order_id`
    )
    .all() as Array<{ orderId: number; issuedInt: number }>) {
    issuedByOrder.set(row.orderId, row.issuedInt)
  }

  const estimatedByOrder = new Map<number, number>()
  for (const row of sqlite
    .prepare(
      `SELECT ref_id AS orderId, material_cost_int AS estimatedInt
       FROM cost_snapshots WHERE ref_type = 'order' AND material_cost_int > 0`
    )
    .all() as Array<{ orderId: number; estimatedInt: number }>) {
    estimatedByOrder.set(row.orderId, row.estimatedInt)
  }

  const toRow = (row: (typeof rows)[number]): FloorOrderRowDto => {
    const status = canonicalFloorStatus(row.status)
    const issuedInt = issuedByOrder.get(row.id) ?? 0
    const estimatedInt = estimatedByOrder.get(row.id) ?? 0
    const issuedPctInt = estimatedInt > 0 ? Math.round((issuedInt * 10000) / estimatedInt) : 0
    const ready = isMaterialReady(issuedInt, estimatedInt, readyPct)
    let waitingReason: 'no_issue' | 'shortfall' | null = null
    if (!ready && (status === 'approved' || status === 'on_machine')) {
      waitingReason = issuedInt <= 0 ? 'no_issue' : 'shortfall'
    }
    return {
      id: row.id,
      orderNumber: row.orderNumber,
      customerName: row.customerName,
      department: row.department,
      status,
      rawStatus: row.status,
      dueDate: row.dueDate,
      daysLate: 0,
      qty: row.qty,
      issuedPctInt,
      materialReady: ready,
      waitingReason
    }
  }

  const mapped = rows.map(toRow)
  const openStatuses: FloorStatus[] = ['draft', 'approved', 'on_machine', 'finishing']
  const overdue = mapped
    .filter((row) => openStatuses.includes(row.status) && row.dueDate.slice(0, 10) < today)
    .map((row) => ({ ...row, daysLate: Math.max(0, daysBetween(row.dueDate.slice(0, 10), today)) }))
  const onMachine = mapped.filter((row) => row.status === 'on_machine')
  const finishing = mapped.filter((row) => row.status === 'finishing')
  const waitingMaterials = mapped.filter(
    (row) => (row.status === 'approved' || row.status === 'on_machine') && !row.materialReady
  )

  return {
    today,
    readyPct,
    counts: {
      overdue: overdue.length,
      onMachine: onMachine.length,
      waitingMaterials: waitingMaterials.length,
      finishing: finishing.length,
      approved: mapped.filter((row) => row.status === 'approved').length
    },
    overdue,
    onMachine,
    waitingMaterials,
    finishing
  }
}
