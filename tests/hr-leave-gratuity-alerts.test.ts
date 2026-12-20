import { describe, expect, it } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import {
  applyYearEndCarryover,
  getLeaveBalanceX100,
  listLeaveLedger,
  monthlyAccrualX100,
  recordLeaveUsage,
  runLeaveAccrual
} from '@main/modules/hr/leave'
import { computeGratuityInt, serviceYearsX100 } from '@main/modules/hr/gratuity'
import { previewGratuity, saveEndOfService } from '@main/modules/hr/gratuityService'
import { listHrAlerts } from '@main/modules/hr/hrAlerts'
import { formatMoney, toMoneyInt } from '@shared/money'

function setup(options?: { hireDate?: string; probationDays?: number; contractStart?: string }) {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite
  for (const m of STARTUP_MIGRATIONS) {
    if (m.sql) sqlite.exec(m.sql)
    if (m.apply) m.apply(sqlite)
  }
  const emp = sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int,
                              fixed_allowance_int, status, hire_date, probation_days,
                              contract_start, created_at)
       VALUES ('EMP-LV', 'عامل إجازات', 'sewing', 'monthly', ?, 50000, 'active', ?, ?, ?, ?)`
    )
    .run(
      toMoneyInt(6000),
      options?.hireDate ?? '2026-01-01',
      options?.probationDays ?? 0,
      options?.contractStart ?? '',
      new Date().toISOString()
    )
  return { sqlite, employeeId: Number(emp.lastInsertRowid) }
}

describe('استحقاق الإجازات', () => {
  it('٢١ يوم في السنة = ١٫٧٥ يوم كل شهر', () => {
    expect(monthlyAccrualX100(21)).toBe(175)
  })

  it('الرصيد بيتولد تلقائيًا شهر بشهر من تاريخ التعيين', () => {
    const { sqlite, employeeId } = setup()
    const first = runLeaveAccrual(sqlite, { throughMonth: '2026-03' })
    expect(first.inserted).toBe(3)
    expect(getLeaveBalanceX100(sqlite, employeeId)).toBe(525)
    const emp = sqlite
      .prepare(`SELECT annual_leave_balance AS bal FROM employees WHERE id = ?`)
      .get(employeeId) as { bal: number }
    expect(emp.bal).toBe(5)
  })

  it('التشغيل المتكرر مابيزودش الرصيد', () => {
    const { sqlite, employeeId } = setup()
    runLeaveAccrual(sqlite, { throughMonth: '2026-03' })
    const second = runLeaveAccrual(sqlite, { throughMonth: '2026-03' })
    expect(second.inserted).toBe(0)
    expect(getLeaveBalanceX100(sqlite, employeeId)).toBe(525)
  })

  it('الإجازة المعتمدة بتتخصم من الدفتر', () => {
    const { sqlite, employeeId } = setup()
    runLeaveAccrual(sqlite, { throughMonth: '2026-03' })
    recordLeaveUsage(sqlite, { employeeId, days: 2, fromDate: '2026-03-15', requestId: 9 })
    expect(getLeaveBalanceX100(sqlite, employeeId)).toBe(325)
    const ledger = listLeaveLedger(sqlite, employeeId)
    expect(ledger.some((l) => l.entryType === 'used' && l.daysX100 === -200)).toBe(true)
  })

  it('الترحيل بيقص الرصيد الزايد عن الحد المسجل', () => {
    const { sqlite, employeeId } = setup()
    runLeaveAccrual(sqlite, { throughMonth: '2026-03' })
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
         VALUES ('hr_leave_carryover_max_days', '2', 'يوم', 0, 365, 1)`
      )
      .run()
    const result = applyYearEndCarryover(sqlite, { year: 2027 })
    expect(result.trimmedX100).toBe(325)
    expect(getLeaveBalanceX100(sqlite, employeeId)).toBe(200)
  })
})

describe('مكافأة نهاية الخدمة', () => {
  it('مدة الخدمة بالشهور الكاملة', () => {
    expect(serviceYearsX100('2019-03-01', '2026-03-01')).toBe(700)
    expect(serviceYearsX100('2026-03-01', '2026-02-01')).toBe(0)
  })

  it('الشرائح بتتحسب على أجر اليوم', () => {
    const result = computeGratuityInt({
      wageInt: toMoneyInt(6000),
      serviceYearsX100: 700,
      tiers: [
        { upToYears: 5, daysPerYear: 15 },
        { upToYears: null, daysPerYear: 30 }
      ],
      monthDays: 30
    })
    // ٥ سنين × ١٥ يوم + سنتين × ٣٠ يوم = ١٣٥ يوم × ٢٠٠ ج.م
    expect(formatMoney(result.amountInt)).toBe('27000.00')
    expect(result.breakdown).toHaveLength(2)
  })

  it('من غير شرائح مفيش حساب', () => {
    const result = computeGratuityInt({
      wageInt: toMoneyInt(6000),
      serviceYearsX100: 700,
      tiers: [],
      monthDays: 30
    })
    expect(result.amountInt).toBe(0)
  })

  it('المعاينة بتستخدم شرائح الإعدادات وتسجل محضر', () => {
    const { sqlite, employeeId } = setup({ hireDate: '2019-03-01' })
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
         VALUES ('hr_gratuity_tiers_json', ?, '', NULL, NULL, 1)`
      )
      .run(JSON.stringify([{ upToYears: 5, daysPerYear: 15 }, { upToYears: null, daysPerYear: 30 }]))

    const preview = previewGratuity(sqlite, { employeeId, lastWorkDate: '2026-03-01' })
    expect(preview.configured).toBe(true)
    expect(formatMoney(preview.amountInt)).toBe('27000.00')

    const saved = saveEndOfService(sqlite, 1, { employeeId, lastWorkDate: '2026-03-01' })
    expect(saved.recordId).toBeGreaterThan(0)
    const row = sqlite
      .prepare(`SELECT amount_int AS amountInt FROM hr_end_of_service WHERE id = ?`)
      .get(saved.recordId) as { amountInt: number }
    expect(row.amountInt).toBe(preview.amountInt)
  })
})

describe('تنبيهات الموارد البشرية', () => {
  it('بتطلع لمدة التجربة والإقامة والرصيد السالب والغياب والمسير', () => {
    const { sqlite, employeeId } = setup({ probationDays: 60, contractStart: '2025-11-15' })
    sqlite
      .prepare(
        `UPDATE employees SET residency_expiry = ?, annual_leave_balance = -2 WHERE id = ?`
      )
      .run('2026-01-20', employeeId)

    const nowIso = new Date().toISOString()
    const insDaily = sqlite.prepare(
      `INSERT INTO hr_daily_attendance (employee_id, work_date, status, check_in, check_out,
        late_minutes, overtime_hours, deduction_amount_int, notes, created_at)
       VALUES (?, ?, 'absent', '', '', 0, 0, 0, '', ?)`
    )
    insDaily.run(employeeId, '2026-01-05', nowIso)
    insDaily.run(employeeId, '2026-01-06', nowIso)
    insDaily.run(employeeId, '2026-01-07', nowIso)

    const alerts = listHrAlerts(sqlite, '2026-01-10')
    const types = alerts.map((a) => a.type)
    expect(types).toContain('probation_ending')
    expect(types).toContain('residency_expiry')
    expect(types).toContain('negative_leave')
    expect(types).toContain('repeated_absence')
    expect(types).toContain('payroll_not_posted')
  })

  it('مفيش تنبيه غياب لما العدد أقل من الحد', () => {
    const { sqlite, employeeId } = setup()
    const nowIso = new Date().toISOString()
    sqlite
      .prepare(
        `INSERT INTO hr_daily_attendance (employee_id, work_date, status, check_in, check_out,
          late_minutes, overtime_hours, deduction_amount_int, notes, created_at)
         VALUES (?, '2026-01-05', 'absent', '', '', 0, 0, 0, '', ?)`
      )
      .run(employeeId, nowIso)
    const alerts = listHrAlerts(sqlite, '2026-01-10')
    expect(alerts.some((a) => a.type === 'repeated_absence')).toBe(false)
  })
})
