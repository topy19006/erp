import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'

/** وردية مرتبطة بموظف: موظف واحد يقدر يكون له أكتر من وردية في اليوم. */
export interface HrEmployeeShiftDto {
  id: number
  employeeId: number
  employeeName: string
  shiftId: number
  shiftName: string
  startTime: string
  endTime: string
  graceMinutes: number
  lateDeductionPerMinInt: number
  earlyLeaveDeductionPerMinInt: number
  effectiveFrom: string
  effectiveTo: string
  weekdays: number[]
  notes: string
}

export interface ResolvedShift {
  shiftId: number
  name: string
  startTime: string
  endTime: string
  graceMinutes: number
  lateDeductionPerMinInt: number
  earlyLeaveDeductionPerMinInt: number
}

function parseMins(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? '').trim())
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

/** أيام الأسبوع بصيغة 0..6 والأحد = 0. فاضي = كل الأيام. */
export function parseWeekdays(raw: string): number[] {
  if (!raw || !raw.trim()) return []
  const out: number[] = []
  for (const part of raw.split(',')) {
    const n = Number(part.trim())
    if (Number.isInteger(n) && n >= 0 && n <= 6 && !out.includes(n)) out.push(n)
  }
  return out.sort((a, b) => a - b)
}

function weekdayOf(dateIso: string): number {
  const d = new Date(`${dateIso}T00:00:00`)
  return Number.isNaN(d.getTime()) ? -1 : d.getDay()
}

/** الوردية سارية على اليوم ده؟ بيحسب الفترة وأيام الأسبوع. */
export function isAssignmentActiveOn(
  assignment: { effectiveFrom: string; effectiveTo: string; weekdays: number[] },
  dateIso: string
): boolean {
  if (assignment.effectiveFrom && dateIso < assignment.effectiveFrom) return false
  if (assignment.effectiveTo && dateIso > assignment.effectiveTo) return false
  if (assignment.weekdays.length === 0) return true
  return assignment.weekdays.includes(weekdayOf(dateIso))
}

/**
 * دقائق الانصراف المبكر: الخروج قبل نهاية الوردية بعد استبعاد السماحية.
 * لو الوردية بتخلص بعد نص الليل، نهاية الوردية بتتحسب على اليوم اللي بعده.
 */
export function computeEarlyLeaveMinutes(
  checkOut: string,
  shiftEndTime: string,
  graceMinutes: number
): number {
  const outM = parseMins(checkOut)
  const endM = parseMins(shiftEndTime)
  if (outM === null || endM === null) return 0
  const outAbs = outM
  let endAbs = endM
  if (endAbs <= outAbs && endAbs < 12 * 60) endAbs += 24 * 60
  const diff = endAbs - outAbs - Math.max(0, graceMinutes)
  return diff > 0 ? diff : 0
}

const ASSIGNMENT_SELECT = `
  SELECT a.id, a.employee_id AS employeeId, e.full_name AS employeeName,
         a.shift_id AS shiftId, s.name AS shiftName,
         s.start_time AS startTime, s.end_time AS endTime, s.grace_minutes AS graceMinutes,
         s.late_deduction_per_min_int AS lateDeductionPerMinInt,
         s.early_leave_deduction_per_min_int AS earlyLeaveDeductionPerMinInt,
         a.effective_from AS effectiveFrom, a.effective_to AS effectiveTo,
         a.weekdays, a.notes
  FROM hr_employee_shifts a
  JOIN employees e ON e.id = a.employee_id
  JOIN hr_shifts s ON s.id = a.shift_id
`

export function listEmployeeShifts(sqlite: Database.Database, employeeId?: number): HrEmployeeShiftDto[] {
  const where = employeeId ? 'WHERE a.employee_id = ?' : ''
  const rows = sqlite
    .prepare(`${ASSIGNMENT_SELECT} ${where} ORDER BY a.employee_id ASC, s.start_time ASC, a.id ASC`)
    .all(...(employeeId ? [employeeId] : [])) as Array<Omit<HrEmployeeShiftDto, 'weekdays'> & { weekdays: string }>
  return rows.map((r) => ({ ...r, weekdays: parseWeekdays(r.weekdays) }))
}

export function saveEmployeeShift(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    employeeId: number
    shiftId: number
    effectiveFrom?: string
    effectiveTo?: string
    weekdays?: number[]
    notes?: string
  }
): HrEmployeeShiftDto {
  const weekdays = (input.weekdays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  const weekdaysRaw = weekdays.join(',')
  const from = input.effectiveFrom ?? ''
  const to = input.effectiveTo ?? ''
  if (from && to && to < from) throw new Error('تاريخ نهاية الربط قبل تاريخ بدايته')
  const nowIso = new Date().toISOString()

  let id = input.id ?? 0
  sqlite.transaction(() => {
    const emp = sqlite
      .prepare(`SELECT id FROM employees WHERE id = ? AND deleted_at IS NULL`)
      .get(input.employeeId) as { id: number } | undefined
    if (!emp) throw new Error('الموظف غير موجود')
    const shift = sqlite.prepare(`SELECT id FROM hr_shifts WHERE id = ?`).get(input.shiftId) as
      | { id: number }
      | undefined
    if (!shift) throw new Error('الوردية غير موجودة')

    if (input.id) {
      sqlite
        .prepare(
          `UPDATE hr_employee_shifts
           SET employee_id = ?, shift_id = ?, effective_from = ?, effective_to = ?, weekdays = ?, notes = ?
           WHERE id = ?`
        )
        .run(input.employeeId, input.shiftId, from, to, weekdaysRaw, input.notes ?? '', input.id)
      id = input.id
    } else {
      const res = sqlite
        .prepare(
          `INSERT INTO hr_employee_shifts
             (employee_id, shift_id, effective_from, effective_to, weekdays, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(input.employeeId, input.shiftId, from, to, weekdaysRaw, input.notes ?? '', nowIso)
      id = Number(res.lastInsertRowid)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'UPDATE_EMPLOYEE_SHIFT' : 'CREATE_EMPLOYEE_SHIFT',
      tableName: 'hr_employee_shifts',
      recordId: String(id),
      newValue: { ...input, weekdays }
    })
  })()

  return listEmployeeShifts(sqlite).find((a) => a.id === id)!
}

export function deleteEmployeeShift(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): void {
  sqlite.prepare(`DELETE FROM hr_employee_shifts WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_EMPLOYEE_SHIFT',
    tableName: 'hr_employee_shifts',
    recordId: String(id)
  })
}

/**
 * الورديات السارية للموظف على تاريخ معين، مرتبة بوقت البداية.
 * لو مفيش ربط، بنرجع لوردية الموظف القديمة shift_id، وبعدها للوردية الافتراضية.
 */
export function resolveShiftsForDate(
  sqlite: Database.Database,
  employeeId: number,
  dateIso: string
): ResolvedShift[] {
  const allAssignments = listEmployeeShifts(sqlite, employeeId)
  const assignments = allAssignments.filter((a) => isAssignmentActiveOn(a, dateIso))
  if (allAssignments.length > 0) {
    return assignments
      .map((a) => ({
        shiftId: a.shiftId,
        name: a.shiftName,
        startTime: a.startTime,
        endTime: a.endTime,
        graceMinutes: a.graceMinutes,
        lateDeductionPerMinInt: a.lateDeductionPerMinInt,
        earlyLeaveDeductionPerMinInt: a.earlyLeaveDeductionPerMinInt
      }))
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
  }

  const fallback = sqlite
    .prepare(
      `SELECT COALESCE(s.id, def.id) AS shiftId, COALESCE(s.name, def.name) AS name,
              COALESCE(s.start_time, def.start_time, '08:00') AS startTime,
              COALESCE(s.end_time, def.end_time, '16:00') AS endTime,
              COALESCE(s.grace_minutes, def.grace_minutes, 15) AS graceMinutes,
              COALESCE(s.late_deduction_per_min_int, def.late_deduction_per_min_int, 0) AS lateDeductionPerMinInt,
              COALESCE(s.early_leave_deduction_per_min_int, def.early_leave_deduction_per_min_int, 0) AS earlyLeaveDeductionPerMinInt
       FROM employees e
       LEFT JOIN hr_shifts s ON s.id = e.shift_id
       LEFT JOIN hr_shifts def ON def.is_default = 1
       WHERE e.id = ?
       LIMIT 1`
    )
    .get(employeeId) as
    | (ResolvedShift & { shiftId: number | null; name: string | null })
    | undefined

  if (!fallback) return []
  return [
    {
      shiftId: fallback.shiftId ?? 0,
      name: fallback.name ?? '',
      startTime: fallback.startTime,
      endTime: fallback.endTime,
      graceMinutes: fallback.graceMinutes,
      lateDeductionPerMinInt: fallback.lateDeductionPerMinInt,
      earlyLeaveDeductionPerMinInt: fallback.earlyLeaveDeductionPerMinInt
    }
  ]
}

/**
 * الوردية اللي الحضور بتاعه بيفتحها: أول وردية بدأت قبل وقت الحضور أو في نفس دقيقته،
 * وإلا أول وردية في اليوم.
 */
export function pickShiftForCheckIn(shifts: ResolvedShift[], checkIn: string): ResolvedShift | null {
  if (shifts.length === 0) return null
  const inM = parseMins(checkIn)
  if (inM === null) return shifts[0] ?? null
  let picked: ResolvedShift | null = null
  for (const s of shifts) {
    const startM = parseMins(s.startTime)
    if (startM === null) continue
    if (startM <= inM) picked = s
  }
  return picked ?? shifts[0] ?? null
}
