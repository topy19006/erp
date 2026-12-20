import { describe, expect, it } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  computeEarlyLeaveMinutes,
  isAssignmentActiveOn,
  listEmployeeShifts,
  pickShiftForCheckIn,
  resolveShiftsForDate,
  saveEmployeeShift
} from '@main/modules/hr/shifts'
import { saveShift } from '@main/modules/hr/hrV2'
import { listDailyAttendance, saveDailyAttendanceBatch } from '@main/modules/hr/service'
import { toMoneyInt } from '@shared/money'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const nowIso = new Date().toISOString()
  const emp = ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int,
                              fixed_allowance_int, status, hire_date, created_at)
       VALUES ('EMP-SHIFT', 'عامل ورديات', 'sewing', 'monthly', ?, 0, 'active', '2026-01-01', ?)`
    )
    .run(toMoneyInt(4000), nowIso)
  const employeeId = Number(emp.lastInsertRowid)
  const morning = saveShift(ctx.sqlite, 1, {
    name: 'صباحي',
    startTime: '08:00',
    endTime: '16:00',
    graceMinutes: 15,
    lateDeductionPerMinEgp: 0.5,
    earlyLeaveDeductionPerMinEgp: 1
  })
  const evening = saveShift(ctx.sqlite, 1, {
    name: 'مسائي',
    startTime: '16:00',
    endTime: '23:00',
    graceMinutes: 10,
    lateDeductionPerMinEgp: 0.5,
    earlyLeaveDeductionPerMinEgp: 1
  })
  return { sqlite: ctx.sqlite, employeeId, morning, evening }
}

describe('ربط الموظف بالورديات', () => {
  it('الموظف يقدر يكون له أكتر من وردية في نفس اليوم', () => {
    const { sqlite, employeeId, morning, evening } = setup()
    saveEmployeeShift(sqlite, 1, { employeeId, shiftId: morning.id, effectiveFrom: '2026-01-01' })
    saveEmployeeShift(sqlite, 1, { employeeId, shiftId: evening.id, effectiveFrom: '2026-01-01' })

    const shifts = resolveShiftsForDate(sqlite, employeeId, '2026-03-10')
    expect(shifts).toHaveLength(2)
    expect(shifts[0]!.startTime).toBe('08:00')
    expect(shifts[1]!.startTime).toBe('16:00')
    expect(listEmployeeShifts(sqlite, employeeId)).toHaveLength(2)
  })

  it('الربط بيحترم فترة السريان وأيام الأسبوع', () => {
    const { sqlite, employeeId, morning } = setup()
    // الأحد والاثنين فقط (0 و1)
    saveEmployeeShift(sqlite, 1, {
      employeeId,
      shiftId: morning.id,
      effectiveFrom: '2026-03-01',
      effectiveTo: '2026-03-31',
      weekdays: [0, 1]
    })
    // 2026-03-08 يوم أحد
    expect(resolveShiftsForDate(sqlite, employeeId, '2026-03-08')).toHaveLength(1)
    // 2026-03-10 يوم ثلاثاء
    expect(resolveShiftsForDate(sqlite, employeeId, '2026-03-10')).toHaveLength(0)
    // بره الفترة
    expect(resolveShiftsForDate(sqlite, employeeId, '2026-04-05')).toHaveLength(0)
    expect(isAssignmentActiveOn({ effectiveFrom: '2026-03-01', effectiveTo: '', weekdays: [] }, '2026-05-01')).toBe(true)
  })

  it('بدون ربط بنرجع لوردية الموظف القديمة', () => {
    const { sqlite, employeeId, morning } = setup()
    sqlite.prepare(`UPDATE employees SET shift_id = ? WHERE id = ?`).run(morning.id, employeeId)
    const shifts = resolveShiftsForDate(sqlite, employeeId, '2026-03-10')
    expect(shifts).toHaveLength(1)
    expect(shifts[0]!.shiftId).toBe(morning.id)
  })

  it('اختيار الوردية من وقت الحضور', () => {
    const { sqlite, employeeId, morning, evening } = setup()
    saveEmployeeShift(sqlite, 1, { employeeId, shiftId: morning.id })
    saveEmployeeShift(sqlite, 1, { employeeId, shiftId: evening.id })
    const shifts = resolveShiftsForDate(sqlite, employeeId, '2026-03-10')
    expect(pickShiftForCheckIn(shifts, '07:55')?.shiftId).toBe(morning.id)
    expect(pickShiftForCheckIn(shifts, '16:05')?.shiftId).toBe(evening.id)
  })
})

describe('الانصراف المبكر', () => {
  it('بيتحسب من نهاية الوردية بعد استبعاد السماحية', () => {
    expect(computeEarlyLeaveMinutes('15:00', '16:00', 15)).toBe(45)
    expect(computeEarlyLeaveMinutes('15:50', '16:00', 15)).toBe(0)
    expect(computeEarlyLeaveMinutes('16:00', '16:00', 15)).toBe(0)
    expect(computeEarlyLeaveMinutes('', '16:00', 15)).toBe(0)
  })

  it('وردية بتخلص بعد نص الليل بتتحسب صح', () => {
    expect(computeEarlyLeaveMinutes('22:00', '01:00', 0)).toBe(180)
  })

  it('حفظ الحضور بيطلع التأخير والانصراف المبكر من الوردية المرتبطة', () => {
    const { sqlite, employeeId, morning } = setup()
    saveEmployeeShift(sqlite, 1, { employeeId, shiftId: morning.id, effectiveFrom: '2026-01-01' })
    saveDailyAttendanceBatch(sqlite, 1, 'admin', {
      workDate: '2026-03-10',
      entries: [
        {
          employeeId,
          status: 'late',
          checkIn: '08:30',
          checkOut: '15:00',
          lateMinutes: 0,
          overtimeHours: 0,
          deductionAmount: 0,
          notes: ''
        }
      ]
    })
    const row = listDailyAttendance(sqlite, 'admin', '2026-03-10').find((r) => r.employeeId === employeeId)!
    expect(row.lateMinutes).toBe(15)
    expect(row.earlyLeaveMinutes).toBe(45)
    expect(row.shiftId).toBe(morning.id)
  })
})
