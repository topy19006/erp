import type Database from 'better-sqlite3'
import type { AttendanceStatus } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'
import { computeLateMinutes } from '../hrV2'
import { computeEarlyLeaveMinutes, pickShiftForCheckIn, resolveShiftsForDate } from '../shifts'

export type ProposalConflict = 'manual' | 'leave' | 'no_shift' | 'payroll_locked' | 'applied'

export interface ProposedDay {
  employeeId: number
  employeeName: string
  workDate: string
  deviceIn: string
  deviceOut: string
  manualStatus: AttendanceStatus | null
  manualIn: string
  manualOut: string
  conflicts: ProposalConflict[]
}

function readSetting(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value?.trim() ? row.value.trim() : fallback
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * يوم العمل اللي البصمة بتنتمي ليه. الورديات الليلية بتخلي البصمة بعد نص الليل
 * تتحسب على اليوم اللي قبله لحد الحد الفاصل اللي في الإعدادات.
 */
export function workDateForPunch(punchAt: string, cutoff: string): string {
  const date = punchAt.slice(0, 10)
  const time = punchAt.slice(11, 16)
  if (!/^\d{2}:\d{2}$/.test(cutoff)) return date
  if (time < cutoff) {
    const d = new Date(`${date}T00:00:00`)
    if (Number.isNaN(d.getTime())) return date
    d.setDate(d.getDate() - 1)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  return date
}

/** تقريب وقت البصمة لأقرب عدد دقائق من الإعدادات. */
export function roundPunchTime(punchAt: string, roundMinutes: number): string {
  if (!roundMinutes || roundMinutes <= 0) return punchAt
  const base = new Date(punchAt)
  if (Number.isNaN(base.getTime())) return punchAt
  const step = roundMinutes * 60000
  const rounded = new Date(Math.round(base.getTime() / step) * step)
  return `${rounded.getFullYear()}-${pad(rounded.getMonth() + 1)}-${pad(rounded.getDate())}T${pad(
    rounded.getHours()
  )}:${pad(rounded.getMinutes())}:00`
}

interface DayAggregate {
  employeeId: number
  workDate: string
  firstAt: string
  lastAt: string
}

function aggregatePunches(
  sqlite: Database.Database,
  month: string,
  employeeId?: number
): DayAggregate[] {
  const cutoff = readSetting(sqlite, 'hr_attendance_day_cutoff', '04:00')
  const roundMinutes = Number(readSetting(sqlite, 'hr_attendance_round_minutes', '0'))
  const rows = sqlite
    .prepare(
      `SELECT p.employee_id AS employeeId, p.punch_at AS punchAt
       FROM hr_punches p
       JOIN employees e ON e.id = p.employee_id
       WHERE p.employee_id IS NOT NULL AND e.deleted_at IS NULL
         ${employeeId ? 'AND p.employee_id = ?' : ''}
         AND p.punch_at >= ? AND p.punch_at <= ?
       ORDER BY p.punch_at ASC`
    )
    .all(
      ...(employeeId ? [employeeId] : []),
      `${month}-01T00:00:00`,
      `${month}-31T23:59:59`
    ) as Array<{ employeeId: number; punchAt: string }>

  const map = new Map<string, DayAggregate>()
  for (const row of rows) {
    const rounded = roundPunchTime(row.punchAt, Number.isFinite(roundMinutes) ? roundMinutes : 0)
    const workDate = workDateForPunch(rounded, cutoff)
    if (!workDate.startsWith(month)) continue
    const key = `${row.employeeId}:${workDate}`
    const current = map.get(key)
    if (!current) {
      map.set(key, { employeeId: row.employeeId, workDate, firstAt: rounded, lastAt: rounded })
    } else {
      if (rounded < current.firstAt) current.firstAt = rounded
      if (rounded > current.lastAt) current.lastAt = rounded
    }
  }
  return [...map.values()].sort((a, b) => a.workDate.localeCompare(b.workDate))
}

function hhmm(punchAt: string): string {
  return punchAt.slice(11, 16)
}

/** مقارنة بصمات الشهر مع الحضور اليدوي، من غير أي تعديل تلقائي. */
export function proposeAttendance(
  sqlite: Database.Database,
  input: { month: string; employeeId?: number }
): ProposedDay[] {
  const aggregates = aggregatePunches(sqlite, input.month, input.employeeId)
  if (aggregates.length === 0) return []

  const payrollLocked = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM payroll_runs WHERE month = ? AND status != 'reversed'`)
    .get(input.month) as { cnt: number }

  const result: ProposedDay[] = []
  for (const agg of aggregates) {
    const emp = sqlite
      .prepare(`SELECT full_name AS fullName FROM employees WHERE id = ?`)
      .get(agg.employeeId) as { fullName: string } | undefined
    const manual = sqlite
      .prepare(
        `SELECT status, check_in AS checkIn, check_out AS checkOut, applied_from_device AS appliedFromDevice
         FROM hr_daily_attendance WHERE employee_id = ? AND work_date = ?`
      )
      .get(agg.employeeId, agg.workDate) as
      | { status: AttendanceStatus; checkIn: string; checkOut: string; appliedFromDevice: number }
      | undefined

    const conflicts: ProposalConflict[] = []
    if (manual && !manual.appliedFromDevice) conflicts.push('manual')
    if (manual?.appliedFromDevice) conflicts.push('applied')
    if (payrollLocked.cnt > 0) conflicts.push('payroll_locked')
    const leave = sqlite
      .prepare(
        `SELECT id FROM hr_leave_requests
         WHERE employee_id = ? AND status = 'approved'
           AND from_date <= ? AND to_date >= ?
         LIMIT 1`
      )
      .get(agg.employeeId, agg.workDate, agg.workDate) as { id: number } | undefined
    if (leave) conflicts.push('leave')
    if (resolveShiftsForDate(sqlite, agg.employeeId, agg.workDate).length === 0) {
      conflicts.push('no_shift')
    }

    result.push({
      employeeId: agg.employeeId,
      employeeName: emp?.fullName ?? '',
      workDate: agg.workDate,
      deviceIn: hhmm(agg.firstAt),
      deviceOut: hhmm(agg.lastAt),
      manualStatus: manual?.status ?? null,
      manualIn: manual?.checkIn ?? '',
      manualOut: manual?.checkOut ?? '',
      conflicts
    })
  }
  return result
}

/**
 * تطبيق بصمات يوم واحد على سجل الحضور.
 * بيرفض التطبيق لو الشهر مرحّل رواتبه، أو اليوم فيه إجازة معتمدة، أو مفيش وردية،
 * أو فيه تسجيل يدوي والمستخدم ماطلبش استبداله.
 */
export function applyDeviceAttendance(
  sqlite: Database.Database,
  actorUserId: number,
  input: { employeeId: number; workDate: string; overwriteManual?: boolean }
): { lateMinutes: number; earlyLeaveMinutes: number } {
  const month = input.workDate.slice(0, 7)
  const payrollLocked = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM payroll_runs WHERE month = ? AND status != 'reversed'`)
    .get(month) as { cnt: number }
  if (payrollLocked.cnt > 0) {
    throw new Error('مسير رواتب الشهر ده مرحّل، مش هنعدّل حضوره تلقائيًا')
  }

  const leave = sqlite
    .prepare(
      `SELECT id FROM hr_leave_requests
       WHERE employee_id = ? AND status = 'approved' AND from_date <= ? AND to_date >= ?
       LIMIT 1`
    )
    .get(input.employeeId, input.workDate, input.workDate) as { id: number } | undefined
  if (leave) throw new Error('اليوم ده فيه إجازة معتمدة، راجعه بدل التطبيق المباشر')

  const shifts = resolveShiftsForDate(sqlite, input.employeeId, input.workDate)
  if (shifts.length === 0) throw new Error('مفيش وردية مرتبطة بالموظف في اليوم ده')

  const existing = sqlite
    .prepare(
      `SELECT id, check_in AS checkIn, check_out AS checkOut, applied_from_device AS appliedFromDevice
       FROM hr_daily_attendance WHERE employee_id = ? AND work_date = ?`
    )
    .get(input.employeeId, input.workDate) as
    | { id: number; checkIn: string; checkOut: string; appliedFromDevice: number }
    | undefined
  if (existing && !existing.appliedFromDevice && !input.overwriteManual) {
    throw new Error('فيه تسجيل يدوي لنفس اليوم، أكد الاستبدال الأول')
  }

  const cutoff = readSetting(sqlite, 'hr_attendance_day_cutoff', '04:00')
  const roundMinutes = Number(readSetting(sqlite, 'hr_attendance_round_minutes', '0'))
  const punches = sqlite
    .prepare(
      `SELECT punch_at AS punchAt FROM hr_punches
       WHERE employee_id = ? AND punch_at >= ? AND punch_at <= ?
       ORDER BY punch_at ASC`
    )
    .all(input.employeeId, `${input.workDate}T00:00:00`, `${input.workDate}T23:59:59`) as Array<{
    punchAt: string
  }>

  // البصمات اللي بعد الحد الفاصل بتنتمي لليوم ده كمان
  const nextDay = new Date(`${input.workDate}T00:00:00`)
  nextDay.setDate(nextDay.getDate() + 1)
  const nextDate = `${nextDay.getFullYear()}-${pad(nextDay.getMonth() + 1)}-${pad(nextDay.getDate())}`
  const earlyNext = sqlite
    .prepare(
      `SELECT punch_at AS punchAt FROM hr_punches
       WHERE employee_id = ? AND punch_at >= ? AND punch_at <= ?
       ORDER BY punch_at ASC`
    )
    .all(input.employeeId, `${nextDate}T00:00:00`, `${nextDate}T23:59:59`) as Array<{ punchAt: string }>

  const all = [...punches, ...earlyNext.filter((p) => workDateForPunch(p.punchAt, cutoff) === input.workDate)]
    .map((p) => roundPunchTime(p.punchAt, Number.isFinite(roundMinutes) ? roundMinutes : 0))
    .sort()
  if (all.length === 0) throw new Error('مفيش بصمات لليوم ده')

  const firstAt = all[0]!
  const lastAt = all[all.length - 1]!
  const checkIn = hhmm(firstAt)
  const checkOut = all.length > 1 ? hhmm(lastAt) : ''
  const shift = pickShiftForCheckIn(shifts, checkIn) ?? shifts[0]!
  const lateMinutes = computeLateMinutes(checkIn, shift.startTime, shift.graceMinutes)
  const earlyLeaveMinutes = checkOut
    ? computeEarlyLeaveMinutes(checkOut, shift.endTime, shift.graceMinutes)
    : 0
  const status: AttendanceStatus = lateMinutes > 0 ? 'late' : 'present'
  const nowIso = new Date().toISOString()

  sqlite.transaction(() => {
    sqlite
      .prepare(
        `INSERT INTO hr_daily_attendance
           (employee_id, work_date, status, check_in, check_out, late_minutes, early_leave_minutes,
            shift_id, overtime_hours, deduction_amount_int, notes, created_at, applied_from_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'من جهاز البصمة', ?, 1)
         ON CONFLICT(employee_id, work_date) DO UPDATE SET
           status = excluded.status,
           check_in = excluded.check_in,
           check_out = excluded.check_out,
           late_minutes = excluded.late_minutes,
           early_leave_minutes = excluded.early_leave_minutes,
           shift_id = excluded.shift_id,
           notes = excluded.notes,
           applied_from_device = 1`
      )
      .run(
        input.employeeId,
        input.workDate,
        status,
        checkIn,
        checkOut,
        lateMinutes,
        earlyLeaveMinutes,
        shift.shiftId,
        nowIso
      )

    sqlite
      .prepare(
        `UPDATE hr_punches SET applied_attendance_id = (
           SELECT id FROM hr_daily_attendance WHERE employee_id = ? AND work_date = ?
         )
         WHERE employee_id = ? AND punch_at >= ? AND punch_at <= ?`
      )
      .run(
        input.employeeId,
        input.workDate,
        input.employeeId,
        `${input.workDate}T00:00:00`,
        `${input.workDate}T23:59:59`
      )

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'APPLY_DEVICE_ATTENDANCE',
      tableName: 'hr_daily_attendance',
      recordId: `${input.employeeId}:${input.workDate}`,
      newValue: { checkIn, checkOut, lateMinutes, earlyLeaveMinutes }
    })
  })()

  return { lateMinutes, earlyLeaveMinutes }
}

/** تطبيق كل الأيام اللي مفيش عليها تعارض. بيرجع اللي اتطبق واللي اتفوّت. */
export function applyProposal(
  sqlite: Database.Database,
  actorUserId: number,
  input: { month: string; employeeId?: number }
): { applied: number; skipped: number; errors: string[] } {
  const rows = proposeAttendance(sqlite, input)
  let applied = 0
  let skipped = 0
  const errors: string[] = []
  for (const row of rows) {
    if (row.conflicts.some((c) => c !== 'applied')) {
      skipped++
      continue
    }
    try {
      applyDeviceAttendance(sqlite, actorUserId, {
        employeeId: row.employeeId,
        workDate: row.workDate
      })
      applied++
    } catch (err) {
      skipped++
      errors.push(`${row.employeeName} ${row.workDate}: ${err instanceof Error ? err.message : ''}`)
    }
  }
  return { applied, skipped, errors }
}
