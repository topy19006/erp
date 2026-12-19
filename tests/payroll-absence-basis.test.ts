import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  computeAbsenceDeduction,
  generatePayrollRun,
  normalizeAbsenceBasis,
  resolveAbsenceBasisDays
} from '@main/modules/hr/service'
import { formatMoney, toMoneyInt } from '@shared/money'

describe('أساس خصم الغياب', () => {
  it('بيحسب أيام الأساس الأربعة صح', () => {
    expect(resolveAbsenceBasisDays('26', '2026-02')).toBe(26)
    expect(resolveAbsenceBasisDays('30', '2026-02')).toBe(30)
    expect(resolveAbsenceBasisDays('month', '2026-02')).toBe(28)
    expect(resolveAbsenceBasisDays('month', '2026-01')).toBe(31)
    // فبراير 2026 فيه ٤ جُمَع (6 و13 و20 و27)
    expect(resolveAbsenceBasisDays('work', '2026-02')).toBe(24)
  })

  it('بيتعامل مع قيمة إعداد غير معروفة بـ٣٠ يوم', () => {
    expect(normalizeAbsenceBasis('work')).toBe('work')
    expect(normalizeAbsenceBasis(' 26 ')).toBe('26')
    expect(normalizeAbsenceBasis('anything')).toBe('30')
    expect(normalizeAbsenceBasis(null)).toBe('30')
  })

  it('الخصم = أجر اليوم × أيام الغياب على أساس ٢٦ يومًا', () => {
    const r = computeAbsenceDeduction({
      basis: '26',
      month: '2026-02',
      salaryInt: toMoneyInt(6000),
      absentDays: 2
    })
    expect(r.basisDays).toBe(26)
    expect(formatMoney(r.deductionInt)).toBe('461.54')
  })

  it('نفس الغياب على أساس ٣٠ يومًا بيدي خصمًا أقل', () => {
    const r30 = computeAbsenceDeduction({
      basis: '30',
      month: '2026-02',
      salaryInt: toMoneyInt(6000),
      absentDays: 2
    })
    expect(formatMoney(r30.deductionInt)).toBe('400.00')
  })

  it('الغياب فوق أيام الأساس مش بيخصم أكتر من الراتب', () => {
    const r = computeAbsenceDeduction({
      basis: '26',
      month: '2026-02',
      salaryInt: toMoneyInt(6000),
      absentDays: 40
    })
    expect(r.cappedAbsentDays).toBe(26)
    expect(formatMoney(r.deductionInt)).toBe('6000.00')
  })

  it('غير الشهري مفيش عليه خصم غياب', () => {
    const r = computeAbsenceDeduction({
      basis: '26',
      month: '2026-02',
      salaryInt: 0,
      absentDays: 5
    })
    expect(r.deductionInt).toBe(0)
  })
})

describe('ترحيل المديونية في مسيّر الرواتب', () => {
  function setup(): {
    sqlite: ReturnType<typeof openDatabase>['sqlite']
    employeeId: number
  } {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    const nowIso = new Date().toISOString()
    const res = ctx.sqlite
      .prepare(
        `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int,
                                fixed_allowance_int, status, created_at)
         VALUES ('EMP-DEBT', 'عامل مديونية', 'sewing', 'monthly', ?, 0, 'active', ?)`
      )
      .run(toMoneyInt(1000), nowIso)
    return { sqlite: ctx.sqlite, employeeId: Number(res.lastInsertRowid) }
  }

  it('صافي سالب بيتحوّل صفر والباقي يترحّل على الشهر الجاي ويتسدد', () => {
    const { sqlite, employeeId } = setup()

    // الشهر الأول: خصم ٥٠٠ جنيه على راتب ١٠٠٠ → الصافي ٥٠٠، مفيش مديونية
    const jan = generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-01',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: { [String(employeeId)]: 500 }
    })
    const janRun = jan.find((r) => r.employeeId === employeeId)!
    expect(formatMoney(janRun.netPayInt!)).toBe('500.00')

    // الشهر الثاني: خصم ١٥٠٠ على راتب ١٠٠٠ → الصافي صفر و٥٠٠ مديونية مرحّلة
    const feb = generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-02',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: { [String(employeeId)]: 1500 }
    })
    const febRun = feb.find((r) => r.employeeId === employeeId)!
    expect(formatMoney(febRun.netPayInt!)).toBe('0.00')
    const debt = sqlite
      .prepare(`SELECT amount_int AS amountInt, status FROM hr_payroll_debts WHERE employee_id = ?`)
      .all(employeeId) as Array<{ amountInt: number; status: string }>
    expect(debt).toHaveLength(1)
    expect(formatMoney(debt[0]!.amountInt)).toBe('500.00')
    expect(debt[0]!.status).toBe('pending')

    // الشهر الثالث: بدون خصومات → المديونية تتخصم ويتسدد الباقي ٥٠٠
    const mar = generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-03',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    const marRun = mar.find((r) => r.employeeId === employeeId)!
    expect(formatMoney(marRun.netPayInt!)).toBe('500.00')
    const settled = sqlite
      .prepare(
        `SELECT status, settled_in_month AS settledInMonth FROM hr_payroll_debts WHERE employee_id = ?`
      )
      .all(employeeId) as Array<{ status: string; settledInMonth: string | null }>
    expect(settled[0]!.status).toBe('settled')
    expect(settled[0]!.settledInMonth).toBe('2026-03')

    sqlite.close()
  })

  it('غياب على أساس ٢٦ يومًا بيخصم أكتر من أساس ٣٠ في نفس الراتب', () => {
    const { sqlite, employeeId } = setup()
    sqlite
      .prepare(
        `INSERT INTO hr_attendance_advances (employee_id, month, absent_days, advance_amount_int, notes, created_at)
         VALUES (?, '2026-04', 4, 0, '', ?)`
      )
      .run(employeeId, new Date().toISOString())

    sqlite.prepare(`UPDATE app_settings SET value = '30' WHERE key = 'payroll_absence_basis'`).run()
    const apr30 = generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-04',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    const run30 = apr30.find((r) => r.employeeId === employeeId)!
    expect(formatMoney(run30.deductionsInt!)).toBe('133.33')
    expect(formatMoney(run30.netPayInt!)).toBe('866.67')

    sqlite.prepare(`UPDATE app_settings SET value = '26' WHERE key = 'payroll_absence_basis'`).run()
    sqlite.prepare(`DELETE FROM payroll_runs WHERE month = '2026-04'`).run()
    const apr26 = generatePayrollRun(sqlite, 1, 'admin', {
      month: '2026-04',
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    const run26 = apr26.find((r) => r.employeeId === employeeId)!
    expect(formatMoney(run26.deductionsInt!)).toBe('153.85')
    expect(formatMoney(run26.netPayInt!)).toBe('846.15')

    sqlite.close()
  })
})
