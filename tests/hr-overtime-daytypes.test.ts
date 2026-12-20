import { describe, expect, it } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import {
  computeOvertimeAmountInt,
  factorForDayType,
  loadOvertimeFactors,
  parseWeekendDays,
  resolveDayType
} from '@main/modules/hr/overtime'
import { saveHoliday } from '@main/modules/hr/holidays'
import { saveEmployeeShift } from '@main/modules/hr/shifts'
import { saveShift } from '@main/modules/hr/hrV2'
import { generatePayrollRun, listPayrollRuns } from '@main/modules/hr/service'
import { formatMoney, toMoneyInt } from '@shared/money'

const factors = {
  weekday: 1.5,
  weekend: 2,
  holiday: 3,
  weekendDays: [5],
  configured: true
}

describe('معامل الإضافي حسب نوع اليوم', () => {
  it('الجمعة عطلة أسبوعية والعطلة الرسمية بتغلب', () => {
    // 2026-03-13 يوم جمعة
    expect(resolveDayType('2026-03-13', [5], new Set())).toBe('weekend')
    expect(resolveDayType('2026-03-12', [5], new Set())).toBe('weekday')
    expect(resolveDayType('2026-03-13', [5], new Set(['2026-03-13']))).toBe('holiday')
  })

  it('أيام العطلة الأسبوعية بتيجي من الإعدادات', () => {
    expect(parseWeekendDays('5')).toEqual([5])
    expect(parseWeekendDays('5,6')).toEqual([5, 6])
    expect(parseWeekendDays('')).toEqual([])
    expect(parseWeekendDays('9, x')).toEqual([])
  })

  it('كل يوم بيتضرب في معامل نوعه', () => {
    const result = computeOvertimeAmountInt(
      [
        { workDate: '2026-03-12', hours: 2 },
        { workDate: '2026-03-13', hours: 2 },
        { workDate: '2026-03-14', hours: 1 }
      ],
      factors,
      new Set(['2026-03-14']),
      50
    )
    // 2×50×1.5 = 150 + 2×50×2 = 200 + 1×50×3 = 150 = 500
    expect(formatMoney(result.amountInt)).toBe('500.00')
    expect(result.hours).toBe(5)
    expect(result.byDayType).toEqual({ weekday: 2, weekend: 2, holiday: 1 })
  })

  it('من غير معاملات مدخلة بنرجع للمعامل القديم', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    ctx.sqlite
      .prepare(`INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example) VALUES ('overtime_multiplier','1.75','',1,3,1)`)
      .run()
    const loaded = loadOvertimeFactors(ctx.sqlite)
    expect(loaded.configured).toBe(false)
    expect(loaded.weekday).toBe(1.75)
    expect(factorForDayType('holiday', loaded)).toBe(1.75)
  })
})

describe('المسير بيستخدم المعاملات والانصراف المبكر', () => {
  function setup() {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    const sqlite = ctx.sqlite
    for (const m of STARTUP_MIGRATIONS) {
      if (m.sql) sqlite.exec(m.sql)
      if (m.apply) m.apply(sqlite)
    }
    const insSetting = sqlite.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example) VALUES (?, ?, '', NULL, NULL, 1)`
    )
    insSetting.run('hourly_rate_egp', '50')
    insSetting.run('hr_overtime_multiplier_weekday', '1.5')
    insSetting.run('hr_overtime_multiplier_weekend', '2')
    insSetting.run('hr_overtime_multiplier_holiday', '3')
    insSetting.run('hr_weekend_days', '5')

    const emp = sqlite
      .prepare(
        `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int,
                                fixed_allowance_int, status, hire_date, created_at)
         VALUES ('EMP-OT', 'عامل إضافي', 'sewing', 'monthly', ?, 0, 'active', '2026-01-01', ?)`
      )
      .run(toMoneyInt(5000), new Date().toISOString())
    const employeeId = Number(emp.lastInsertRowid)
    const shift = saveShift(sqlite, 1, {
      name: 'صباحي',
      startTime: '08:00',
      endTime: '16:00',
      graceMinutes: 15,
      lateDeductionPerMinEgp: 0,
      earlyLeaveDeductionPerMinEgp: 1
    })
    saveEmployeeShift(sqlite, 1, { employeeId, shiftId: shift.id, effectiveFrom: '2026-01-01' })
    saveHoliday(sqlite, 1, { holidayDate: '2026-03-14', name: 'عيد' })

    const insDaily = sqlite.prepare(
      `INSERT INTO hr_daily_attendance
         (employee_id, work_date, status, check_in, check_out, late_minutes,
          early_leave_minutes, shift_id, overtime_hours, deduction_amount_int, notes, created_at)
       VALUES (?, ?, 'present', ?, ?, 0, ?, ?, ?, 0, '', ?)`
    )
    const nowIso = new Date().toISOString()
    insDaily.run(employeeId, '2026-03-12', '08:00', '16:00', 0, shift.id, 2, nowIso)
    insDaily.run(employeeId, '2026-03-13', '08:00', '16:00', 0, shift.id, 2, nowIso)
    insDaily.run(employeeId, '2026-03-14', '08:00', '16:00', 0, shift.id, 1, nowIso)
    // يوم خروج مبكر ٤٥ دقيقة
    insDaily.run(employeeId, '2026-03-15', '08:00', '15:00', 45, shift.id, 0, nowIso)
    return { sqlite, employeeId }
  }

  it('الإضافي بيتحسب بمعامل كل يوم، والانصراف المبكر بيتخصم', () => {
    const { sqlite, employeeId } = setup()
    generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-03',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    const run = listPayrollRuns(sqlite, 'admin', '2026-03').find((r) => r.employeeId === employeeId)!
    expect(formatMoney(run.overtimeAmountInt!)).toBe('500.00')
    expect(run.overtimeHoursX100).toBe(500)
    expect(formatMoney(run.earlyLeaveDeductionInt!)).toBe('45.00')
    expect(formatMoney(run.netPayInt!)).toBe('5455.00')
  })
})
