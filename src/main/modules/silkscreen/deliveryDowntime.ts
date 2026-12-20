import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import type {
  SilkDeliveryNoteDto,
  SilkDeliverySummaryDto,
  SilkDowntimeSummaryDto,
  SilkMachineStopDto,
  SilkStopReason
} from '@shared/silkOpsContracts'

/** رقم إذن التسليم: SDN-YYYY-NNNN متسلسل في السنة. */
function nextDeliveryNumber(sqlite: Database.Database, year: number): string {
  const prefix = `SDN-${year}-`
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(delivery_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM silk_delivery_notes WHERE delivery_number LIKE ?`
    )
    .get(`${prefix}%`) as { nextSeq: number }
  return `${prefix}${String(row.nextSeq).padStart(4, '0')}`
}

function orderRow(
  sqlite: Database.Database,
  orderId: number
): { id: number; orderNumber: string; status: string; qty: number } {
  const row = sqlite
    .prepare(
      `SELECT id, order_number AS orderNumber, status, qty
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(orderId) as { id: number; orderNumber: string; status: string; qty: number } | undefined
  if (!row) throw new Error('أمر التشغيل غير موجود')
  return row
}

function deliveredTotal(sqlite: Database.Database, orderId: number): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(delivered_qty), 0) AS total FROM silk_delivery_notes WHERE production_order_id = ?`
    )
    .get(orderId) as { total: number }
  return row.total
}

export function getSilkDeliverySummary(
  sqlite: Database.Database,
  orderId: number
): SilkDeliverySummaryDto {
  const order = orderRow(sqlite, orderId)
  const notes = sqlite
    .prepare(
      `SELECT id, delivery_number AS deliveryNumber, delivered_date AS deliveredDate,
              delivered_qty AS deliveredQty, receiver_name AS receiverName, notes,
              created_at AS createdAt
       FROM silk_delivery_notes
       WHERE production_order_id = ?
       ORDER BY delivered_date ASC, id ASC`
    )
    .all(orderId) as SilkDeliveryNoteDto[]

  const delivered = notes.reduce((acc, n) => acc + n.deliveredQty, 0)
  const remaining = Math.max(0, order.qty - delivered)
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.status,
    orderedQty: order.qty,
    deliveredQty: delivered,
    remainingQty: remaining,
    deliveredPctInt: order.qty > 0 ? Math.round((delivered * 10000) / order.qty) : 0,
    notes
  }
}

/**
 * تسجيل تسليم (كلي أو جزئي). الحالة بتبقى «مسلّم» لما إجمالي المسلّم يغطي كمية الأمر،
 * وإلا الأمر بيفضل شغال والباقي ظاهر — مش بنعلّم «مسلّم» على تسليم ناقص.
 */
export function createSilkDeliveryNote(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    orderId: number
    deliveredDate: string
    deliveredQty: number
    receiverName?: string
    notes?: string
  }
): SilkDeliverySummaryDto & { deliveryNumber: string } {
  const order = orderRow(sqlite, input.orderId)
  if (input.deliveredQty <= 0) throw new Error('كمية التسليم لازم تكون أكبر من صفر')
  const already = deliveredTotal(sqlite, order.id)
  const remaining = order.qty - already
  if (remaining <= 0) throw new Error('الأمر ده اتسلّم بالكامل — مفيش باقي للتسليم')
  if (input.deliveredQty > remaining) {
    throw new Error(`الكمية أكبر من الباقي: الباقي ${remaining} قطعة بس`)
  }

  const now = new Date().toISOString()
  const deliveryNumber = nextDeliveryNumber(sqlite, Number(input.deliveredDate.slice(0, 4)))

  const tx = sqlite.transaction(() => {
    sqlite
      .prepare(
        `INSERT INTO silk_delivery_notes
         (delivery_number, production_order_id, delivered_date, delivered_qty, receiver_name, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        deliveryNumber,
        order.id,
        input.deliveredDate,
        input.deliveredQty,
        input.receiverName ?? '',
        input.notes ?? '',
        now
      )

    const total = already + input.deliveredQty
    if (total >= order.qty && order.status !== 'delivered') {
      sqlite.prepare(`UPDATE production_orders SET status = 'delivered' WHERE id = ?`).run(order.id)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'silk_delivery_note',
      tableName: 'silk_delivery_notes',
      recordId: String(order.id),
      newValue: `${deliveryNumber}: ${input.deliveredQty} من ${order.qty}`
    })
  })
  tx()

  return { ...getSilkDeliverySummary(sqlite, order.id), deliveryNumber }
}

function mapStop(row: {
  id: number
  orderId: number | null
  orderNumber: string | null
  machineName: string
  reason: string
  startedAt: string
  endedAt: string | null
  minutes: number
  note: string
}): SilkMachineStopDto {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.orderNumber ?? '',
    machineName: row.machineName,
    reason: row.reason as SilkStopReason,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    minutes: row.minutes,
    note: row.note,
    running: row.endedAt === null
  }
}

const STOP_SELECT = `
  SELECT s.id, s.production_order_id AS orderId, po.order_number AS orderNumber,
         s.machine_name AS machineName, s.reason, s.started_at AS startedAt,
         s.ended_at AS endedAt, s.minutes, s.note
  FROM silk_machine_stops s
  LEFT JOIN production_orders po ON po.id = s.production_order_id`

export function listSilkMachineStops(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
): SilkMachineStopDto[] {
  const rows = sqlite
    .prepare(
      `${STOP_SELECT}
       WHERE substr(s.started_at, 1, 10) BETWEEN ? AND ?
       ORDER BY s.started_at DESC, s.id DESC`
    )
    .all(fromDate, toDate) as Array<Parameters<typeof mapStop>[0]>
  return rows.map(mapStop)
}

/** بدء توقف: بيسجل وقت البداية والسبب، ويفضل مفتوح لحد ما يتقفل. */
export function startSilkMachineStop(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    orderId?: number | null
    machineName?: string
    reason: SilkStopReason
    startedAt: string
    note?: string
  }
): SilkMachineStopDto {
  if (input.orderId) orderRow(sqlite, input.orderId)
  const now = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO silk_machine_stops
       (production_order_id, machine_name, reason, started_at, ended_at, minutes, note, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?)`
    )
    .run(
      input.orderId ?? null,
      input.machineName ?? '',
      input.reason,
      input.startedAt,
      input.note ?? '',
      actorUserId,
      now
    )
  const id = Number(info.lastInsertRowid)
  const row = sqlite
    .prepare(`${STOP_SELECT} WHERE s.id = ?`)
    .get(id) as Parameters<typeof mapStop>[0]
  return mapStop(row)
}

/** إغلاق التوقف: بيحسب الدقايق من وقت البداية لوقت النهاية. */
export function endSilkMachineStop(
  sqlite: Database.Database,
  actorUserId: number,
  input: { stopId: number; endedAt: string; note?: string }
): SilkMachineStopDto {
  const existing = sqlite
    .prepare(`SELECT started_at AS startedAt, ended_at AS endedAt, note FROM silk_machine_stops WHERE id = ?`)
    .get(input.stopId) as { startedAt: string; endedAt: string | null; note: string } | undefined
  if (!existing) throw new Error('سجل التوقف غير موجود')
  if (existing.endedAt) throw new Error('التوقف ده اتقفل خلاص')

  const start = new Date(existing.startedAt).getTime()
  const end = new Date(input.endedAt).getTime()
  if (Number.isNaN(start) || Number.isNaN(end)) throw new Error('وقت غير صالح')
  if (end < start) throw new Error('وقت النهاية قبل وقت البداية')
  const minutes = Math.round((end - start) / 60000)

  const note = input.note?.trim() ? input.note : existing.note
  sqlite
    .prepare(`UPDATE silk_machine_stops SET ended_at = ?, minutes = ?, note = ? WHERE id = ?`)
    .run(input.endedAt, minutes, note, input.stopId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'silk_machine_stop_end',
    tableName: 'silk_machine_stops',
    recordId: String(input.stopId),
    newValue: `${minutes} دقيقة`
  })

  const row = sqlite
    .prepare(`${STOP_SELECT} WHERE s.id = ?`)
    .get(input.stopId) as Parameters<typeof mapStop>[0]
  return mapStop(row)
}

export function getSilkDowntimeSummary(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
): SilkDowntimeSummaryDto {
  const rows = sqlite
    .prepare(
      `SELECT reason, COALESCE(SUM(minutes), 0) AS minutes, COUNT(*) AS stops
       FROM silk_machine_stops
       WHERE substr(started_at, 1, 10) BETWEEN ? AND ?
       GROUP BY reason
       ORDER BY minutes DESC`
    )
    .all(fromDate, toDate) as Array<{ reason: string; minutes: number; stops: number }>

  const running = sqlite
    .prepare(
      `SELECT COUNT(*) AS c FROM silk_machine_stops
       WHERE ended_at IS NULL AND substr(started_at, 1, 10) BETWEEN ? AND ?`
    )
    .get(fromDate, toDate) as { c: number }

  return {
    fromDate,
    toDate,
    totalMinutes: rows.reduce((acc, r) => acc + r.minutes, 0),
    runningCount: running.c,
    byReason: rows.map((r) => ({
      reason: r.reason as SilkStopReason,
      minutes: r.minutes,
      stops: r.stops
    }))
  }
}

/** أجر القطعة للسلك سكرين لموظف في شهر: مجموع (القطع السليمة × أجر القطعة) من سجلات المراحل. */
export function getSilkPieceWageInt(
  sqlite: Database.Database,
  employeeId: number,
  month: string
): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(good_qty * piece_rate_int), 0) AS wageInt
       FROM silk_stage_logs
       WHERE employee_id = ? AND substr(work_date, 1, 7) = ?`
    )
    .get(employeeId, month) as { wageInt: number }
  return row.wageInt
}
