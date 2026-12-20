import type Database from 'better-sqlite3'
import type { Department, UserRole } from '@shared/constants'
import { fromMoneyInt, fromQtyInt, toMoneyInt, toQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import type { ProductionLogDto, ProductionLogInput } from '@shared/contracts'

/**
 * تسجيل إنتاج من لوحة الإنتاج: عدد القطع اللي خلصت على أمر معين.
 * السجل بيتكتب في production_logs، ونفس الجدول هو مصدر أجر القطعة في الموارد البشرية
 * وتقرير الإنتاجية، فالتسجيل من اللوحة بيغذي الاتنين.
 */

const DEPARTMENT_SET = new Set<Department>([
  'silk_screen',
  'dtf',
  'lc',
  'sewing_own',
  'sewing_cmt'
])

function mapRow(row: {
  id: number
  orderId: number
  orderNumber: string | null
  workerName: string
  department: string
  piecesCompleted: number
  hoursWorkedInt: number
  pieceRateInt: number
  workDate: string
}): ProductionLogDto {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.orderNumber,
    workerName: row.workerName,
    department: row.department,
    piecesCompleted: row.piecesCompleted,
    hoursWorked: fromQtyInt(row.hoursWorkedInt).toNumber(),
    pieceRate: fromMoneyInt(row.pieceRateInt).toNumber(),
    workDate: row.workDate
  }
}

export function listProductionLogs(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): ProductionLogDto[] {
  void role
  const rows = sqlite
    .prepare(
      `SELECT pl.id, pl.order_id AS orderId, po.order_number AS orderNumber,
              pl.worker_name AS workerName, pl.department,
              pl.pieces_completed AS piecesCompleted, pl.hours_worked_int AS hoursWorkedInt,
              pl.piece_rate_int AS pieceRateInt, pl.work_date AS workDate
       FROM production_logs pl
       LEFT JOIN production_orders po ON po.id = pl.order_id
       WHERE pl.order_id = ?
       ORDER BY pl.work_date DESC, pl.id DESC
       LIMIT 200`
    )
    .all(orderId) as Array<{
    id: number
    orderId: number
    orderNumber: string | null
    workerName: string
    department: string
    piecesCompleted: number
    hoursWorkedInt: number
    pieceRateInt: number
    workDate: string
  }>
  return rows.map(mapRow)
}

export function addProductionLog(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: ProductionLogInput
): ProductionLogDto {
  const order = sqlite
    .prepare(
      `SELECT id, order_number AS orderNumber, department, status, qty
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(input.orderId) as
    | { id: number; orderNumber: string; department: string; status: string; qty: number }
    | undefined
  if (!order) throw new Error('أمر الإنتاج غير موجود')
  if (order.status === 'cancelled') throw new Error('مينفعش تسجل إنتاج على أمر ملغي')
  if (order.status === 'delivered') throw new Error('الأمر اتسلم خلاص — مفيش إنتاج جديد يتسجل عليه')

  const workerName = input.workerName.trim()
  if (workerName.length < 2) throw new Error('اسم العامل مطلوب')

  const department = (input.department ?? order.department) as Department
  if (!DEPARTMENT_SET.has(department)) throw new Error('قسم غير معروف')

  const pieces = Math.trunc(input.piecesCompleted)
  if (!Number.isFinite(pieces) || pieces <= 0) throw new Error('عدد القطع لازم يكون أكبر من صفر')

  const hours = Number(input.hoursWorked ?? 0)
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
    throw new Error('عدد الساعات لازم يكون بين صفر و٢٤')
  }

  const pieceRate = Number(input.pieceRate ?? 0)
  if (!Number.isFinite(pieceRate) || pieceRate < 0) throw new Error('سعر القطعة غير صالح')

  const workDate = (input.workDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw new Error('تاريخ العمل غير صالح')

  const totalProduced = sqlite
    .prepare(`SELECT COALESCE(SUM(pieces_completed), 0) AS total FROM production_logs WHERE order_id = ?`)
    .get(order.id) as { total: number }
  if (order.qty > 0 && totalProduced.total + pieces > order.qty) {
    throw new Error(
      `الكمية أكبر من المتبقي في الأمر: المطلوب ${order.qty} والمتبقي ${Math.max(0, order.qty - totalProduced.total)}`
    )
  }

  const tx = sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO production_logs
           (order_id, worker_name, department, pieces_completed, hours_worked_int, piece_rate_int, work_date)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(order.id, workerName, department, pieces, toQtyInt(hours), toMoneyInt(pieceRate), workDate)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LOG_PRODUCTION_OUTPUT',
      tableName: 'production_logs',
      recordId: String(info.lastInsertRowid),
      newValue: { orderId: order.id, orderNumber: order.orderNumber, pieces, department, workDate }
    })

    return Number(info.lastInsertRowid)
  })

  const logId = tx()
  const saved = sqlite
    .prepare(
      `SELECT pl.id, pl.order_id AS orderId, po.order_number AS orderNumber,
              pl.worker_name AS workerName, pl.department,
              pl.pieces_completed AS piecesCompleted, pl.hours_worked_int AS hoursWorkedInt,
              pl.piece_rate_int AS pieceRateInt, pl.work_date AS workDate
       FROM production_logs pl
       LEFT JOIN production_orders po ON po.id = pl.order_id
       WHERE pl.id = ?`
    )
    .get(logId) as {
    id: number
    orderId: number
    orderNumber: string | null
    workerName: string
    department: string
    piecesCompleted: number
    hoursWorkedInt: number
    pieceRateInt: number
    workDate: string
  }
  void role
  return mapRow(saved)
}
