import type Database from 'better-sqlite3'
import type { Department, UserRole } from '@shared/constants'
import { canViewCostAndProfit } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import type { TimeSummaryDto, TimeTicketDto } from '@shared/productionFloorContracts'
import { computeTicketLaborCostInt } from '@shared/productionWorkflow'
import { writeAuditLog } from '@main/services/audit'

/**
 * تذاكر وقت العمالة (الحل 23): تسجيل وقت فعلي لكل عامل/مرحلة على الأمر،
 * ومنه الزمن الفعلي مقابل الزمن المقدّر في وصفة المنتج.
 */

function getOrder(sqlite: Database.Database, orderId: number): { id: number; qty: number; department: string } {
  const row = sqlite
    .prepare(`SELECT id, qty, department FROM production_orders WHERE id = ? AND deleted_at IS NULL`)
    .get(orderId) as { id: number; qty: number; department: string } | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')
  return row
}

export function listTimeTickets(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): TimeTicketDto[] {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT id, employee_id AS employeeId, worker_name AS workerName, department, stage,
              work_date AS workDate, minutes_int AS minutes, qty_int AS pieces,
              labor_cost_int AS laborCostInt
       FROM production_time_tickets
       WHERE production_order_id = ?
       ORDER BY work_date DESC, id DESC`
    )
    .all(orderId) as Array<{
    id: number
    employeeId: number | null
    workerName: string
    department: string
    stage: string
    workDate: string
    minutes: number
    pieces: number
    laborCostInt: number
  }>

  return rows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    workerName: r.workerName,
    department: r.department,
    stage: r.stage,
    workDate: r.workDate,
    minutes: r.minutes,
    pieces: r.pieces,
    laborCostInt: showCost ? r.laborCostInt : null
  }))
}

export function createTimeTicket(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderId: number
    employeeId?: number | null
    workerName: string
    department: Department
    stage: string
    workDate: string
    minutes: number
    pieces: number
    hourlyCost: number
    pieceRate: number
  }
): TimeTicketDto {
  const order = getOrder(sqlite, input.orderId)
  if (order.department !== input.department && !input.department.startsWith('sewing')) {
    // مسموح بتسجيل مرحلة في قسم مختلف (مثال: تشطيب في الخياطة لأمر سلك سكرين) لكن بنبّه في السجل
  }
  if (input.minutes === 0 && input.pieces === 0) {
    throw new Error('التذكرة لازم فيها وقت أو كمية منجزة')
  }

  const hourlyCostInt = toMoneyInt(input.hourlyCost)
  const pieceRateInt = toMoneyInt(input.pieceRate)
  const laborCostInt = computeTicketLaborCostInt({
    minutes: input.minutes,
    hourlyCostInt,
    pieces: input.pieces,
    pieceRateInt
  })

  const nowIso = new Date().toISOString()
  const ticketId = sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO production_time_tickets
          (production_order_id, employee_id, worker_name, department, stage, work_date,
           minutes_int, qty_int, hourly_cost_int, piece_rate_int, labor_cost_int,
           created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.orderId,
        input.employeeId ?? null,
        input.workerName,
        input.department,
        input.stage,
        input.workDate,
        input.minutes,
        input.pieces,
        hourlyCostInt,
        pieceRateInt,
        laborCostInt,
        actorUserId,
        nowIso
      )
    const id = Number(info.lastInsertRowid)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_TIME_TICKET',
      tableName: 'production_time_tickets',
      recordId: String(id),
      newValue: {
        orderId: input.orderId,
        workerName: input.workerName,
        minutes: input.minutes,
        pieces: input.pieces,
        laborCostInt
      }
    })
    return id
  })()

  const created = listTimeTickets(sqlite, role, input.orderId).find((t) => t.id === ticketId)
  if (!created) throw new Error('تعذر استرجاع التذكرة بعد الحفظ')
  return created
}

export function deleteTimeTicket(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  ticketId: number
): { deleted: boolean; orderId: number } {
  const row = sqlite
    .prepare(
      `SELECT id, production_order_id AS orderId, worker_name AS workerName, minutes_int AS minutes
       FROM production_time_tickets WHERE id = ?`
    )
    .get(ticketId) as { id: number; orderId: number; workerName: string; minutes: number } | undefined
  if (!row) throw new Error('التذكرة غير موجودة')

  sqlite.prepare(`DELETE FROM production_time_tickets WHERE id = ?`).run(ticketId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_TIME_TICKET',
    tableName: 'production_time_tickets',
    recordId: String(ticketId),
    oldValue: { orderId: row.orderId, workerName: row.workerName, minutes: row.minutes }
  })
  return { deleted: true, orderId: row.orderId }
}

/** الزمن المقدّر للأمر من عمليات وصفة المنتج (لو الأمر مربوط بوصفة في نسخة التكلفة). */
export function getEstimatedMinutes(sqlite: Database.Database, orderId: number): number {
  const snapshot = sqlite
    .prepare(
      `SELECT recipe_id AS recipeId FROM cost_snapshots WHERE ref_type = 'order' AND ref_id = ?`
    )
    .get(orderId) as { recipeId: number | null } | undefined
  if (!snapshot?.recipeId) return 0

  const order = getOrder(sqlite, orderId)
  const ops = sqlite
    .prepare(
      `SELECT minutes_per_piece_x1000 AS perPiece, minutes_per_order_x1000 AS perOrder
       FROM recipe_operations WHERE recipe_id = ?`
    )
    .all(snapshot.recipeId) as Array<{ perPiece: number; perOrder: number }>
  if (ops.length === 0) return 0

  const totalMinutes = ops.reduce(
    (sum, op) => sum + (op.perPiece * order.qty) / 1000 + op.perOrder / 1000,
    0
  )
  return Math.round(totalMinutes)
}

export function getTimeSummary(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): TimeSummaryDto {
  const showCost = canViewCostAndProfit(role)
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(minutes_int), 0) AS minutes, COALESCE(SUM(labor_cost_int), 0) AS cost
       FROM production_time_tickets WHERE production_order_id = ?`
    )
    .get(orderId) as { minutes: number; cost: number }

  const estimatedMinutes = getEstimatedMinutes(sqlite, orderId)
  const actualMinutes = row.minutes
  const pct =
    estimatedMinutes > 0 ? Math.round((actualMinutes * 10000) / estimatedMinutes) : 0

  return {
    estimatedMinutes,
    actualMinutes,
    actualVsEstimatedPctInt: pct,
    actualLaborCostInt: showCost ? row.cost : null
  }
}

export function getActualLaborCostInt(sqlite: Database.Database, orderId: number): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(labor_cost_int), 0) AS cost FROM production_time_tickets WHERE production_order_id = ?`
    )
    .get(orderId) as { cost: number }
  return row?.cost ?? 0
}
