import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type Department, type UserRole } from '@shared/constants'
import type {
  AttendanceStatus,
  EmployeeDto,
  HrAdjustmentDto,
  HrDailyAttendanceDto,
  HrMonthlyAttendanceSummaryDto,
  PayrollRunDto,
  PayType
} from '@shared/contracts'
import { MONEY_SCALE, fromMoneyInt, fromQtyInt, toMoneyInt } from '@shared/money'
import { getMappedAccountCode, postHardenedJournalEntry } from '@main/modules/accounting/accCore'
import { writeAuditLog } from '@main/services/audit'
import { computeLateMinutes } from './hrV2'
import {
  computeEarlyLeaveMinutes,
  pickShiftForCheckIn,
  resolveShiftsForDate
} from './shifts'
import { computeOvertimeAmountInt, loadHolidayDates, loadOvertimeFactors } from './overtime'
import { setLeaveBalance } from './leave'
import { computeStatutory, loadStatutorySettings } from './statutory'

export interface PayrollCalcInput {
  payType: PayType
  baseSalaryOrRateInt: number
  pieceworkEarnedInt: number
  hoursWorkedInt: number
  overtimeHours: number
  hourlyRateEgp: number
  overtimeMultiplier: number
  deductionsEgp: number
}

/**
 * Pure payroll calculation using Decimal (ROUND_HALF_UP).
 * - monthly: baseSalaryOrRateInt is monthly salary
 * - hourly: baseSalaryOrRateInt is hourly rate * hoursWorked
 * - piecework: pieceworkEarnedInt from production_logs
 * - overtime: overtimeHours * hourlyRateEgp * overtimeMultiplier
 */
export type AbsenceBasis = '26' | '30' | 'month' | 'work'

/**
 * أساس خصم الغياب:
 * - 26: ٢٦ يومًا (الجمعة عطلة أسبوعية في الورش المصرية)
 * - 30: ٣٠ يومًا (الافتراضي القديم)
 * - month: عدد أيام الشهر نفسه
 * - work: أيام العمل الفعلية في الشهر (بدون الجُمَع)
 */
export function resolveAbsenceBasisDays(basis: AbsenceBasis, month: string): number {
  const parts = month.split('-')
  const y = Number(parts[0])
  const m = Number(parts[1])
  const year = Number.isFinite(y) && y > 1900 ? y : new Date().getFullYear()
  const monthIdx = Number.isFinite(m) && m >= 1 && m <= 12 ? m - 1 : new Date().getMonth()
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate()

  if (basis === '26') return 26
  if (basis === 'month') return daysInMonth
  if (basis === 'work') {
    let work = 0
    for (let d = 1; d <= daysInMonth; d++) {
      // 5 = الجمعة
      if (new Date(year, monthIdx, d).getDay() !== 5) work++
    }
    return work > 0 ? work : daysInMonth
  }
  return 30
}

export function normalizeAbsenceBasis(raw: string | null | undefined): AbsenceBasis {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === '26' || v === '30' || v === 'month' || v === 'work') return v as AbsenceBasis
  return '30'
}

/**
 * خصم الغياب = أقل من (أيام الغياب، أيام الأساس) × أجر اليوم، ومش بيتجاوز الراتب الشهري.
 * الغياب فوق أيام الأساس مش بيخصم تاني — اليوم اللي بره الأساس أصلًا مش مدفوع.
 */
export function computeAbsenceDeduction(input: {
  basis: AbsenceBasis
  month: string
  salaryInt: number
  absentDays: number
}): { basisDays: number; dayRateInt: number; deductionInt: number; cappedAbsentDays: number } {
  const basisDays = resolveAbsenceBasisDays(input.basis, input.month)
  const cappedAbsentDays = Math.max(0, Math.min(input.absentDays, basisDays))
  if (basisDays <= 0 || cappedAbsentDays <= 0 || input.salaryInt <= 0) {
    return { basisDays, dayRateInt: 0, deductionInt: 0, cappedAbsentDays }
  }
  const dayRate = fromMoneyInt(input.salaryInt).div(basisDays)
  const deduction = Decimal.min(fromMoneyInt(input.salaryInt), dayRate.times(cappedAbsentDays))
  const toInt = (d: Decimal) =>
    d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
  return {
    basisDays,
    dayRateInt: toInt(dayRate),
    deductionInt: toInt(deduction),
    cappedAbsentDays
  }
}

export function calculatePayrollLine(input: PayrollCalcInput): {
  baseAmountInt: number
  pieceworkAmountInt: number
  overtimeAmountInt: number
  deductionsInt: number
  netPayInt: number
} {
  let base = new Decimal(0)
  let piecework = new Decimal(0)

  if (input.payType === 'monthly') {
    base = fromMoneyInt(input.baseSalaryOrRateInt)
  } else if (input.payType === 'hourly') {
    base = fromMoneyInt(input.baseSalaryOrRateInt).times(fromQtyInt(input.hoursWorkedInt))
  } else {
    piecework = fromMoneyInt(input.pieceworkEarnedInt)
  }

  const overtime = new Decimal(input.overtimeHours)
    .times(input.hourlyRateEgp)
    .times(input.overtimeMultiplier)
  const deductions = new Decimal(input.deductionsEgp)
  const net = Decimal.max(0, base.plus(piecework).plus(overtime).minus(deductions))

  const toInt = (d: Decimal) =>
    d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

  return {
    baseAmountInt: toInt(base),
    pieceworkAmountInt: toInt(piecework),
    overtimeAmountInt: toInt(overtime),
    deductionsInt: toInt(deductions),
    netPayInt: toInt(net)
  }
}

export function listEmployees(sqlite: Database.Database, role: UserRole): EmployeeDto[] {
  const showSalary = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT id, code, full_name AS fullName, department, pay_type AS payType,
              base_salary_or_rate_int AS baseSalaryOrRateInt,
              phone, national_id AS nationalId, hire_date AS hireDate,
              status, shift_id AS shiftId, fixed_allowance_int AS fixedAllowanceInt,
              annual_leave_balance AS annualLeaveBalance, notes,
              job_title AS jobTitle, contract_number AS contractNumber,
              contract_type AS contractType, contract_start AS contractStart,
              contract_end AS contractEnd, probation_days AS probationDays,
              residency_expiry AS residencyExpiry, insurance_expiry AS insuranceExpiry,
              leave_accrual_start AS leaveAccrualStart,
              created_at AS createdAt
       FROM employees
       WHERE deleted_at IS NULL
       ORDER BY id DESC`
    )
    .all() as Array<{
    id: number
    code: string
    fullName: string
    department: Department
    payType: PayType
    baseSalaryOrRateInt: number
    phone: string
    nationalId: string
    hireDate: string
    status: 'active' | 'on_leave' | 'terminated'
    shiftId: number | null
    fixedAllowanceInt: number
    annualLeaveBalance: number
    notes: string
    jobTitle: string
    contractNumber: string
    contractType: 'permanent' | 'fixed' | 'temporary'
    contractStart: string
    contractEnd: string
    probationDays: number
    residencyExpiry: string
    insuranceExpiry: string
    leaveAccrualStart: string
    createdAt: string
  }>

  return rows.map((r) => ({
    ...r,
    baseSalaryOrRateInt: showSalary ? r.baseSalaryOrRateInt : null,
    fixedAllowanceInt: showSalary ? r.fixedAllowanceInt : null
  }))
}

export function saveEmployee(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    id?: number
    code: string
    fullName: string
    department: Department
    payType: PayType
    baseSalaryOrRate: number
    phone?: string
    nationalId?: string
    hireDate?: string
    status?: 'active' | 'on_leave' | 'terminated'
    shiftId?: number | null
    fixedAllowance?: number
    annualLeaveBalance?: number
    notes?: string
    jobTitle?: string
    contractNumber?: string
    contractType?: 'permanent' | 'fixed' | 'temporary'
    contractStart?: string
    contractEnd?: string
    probationDays?: number
    residencyExpiry?: string
    insuranceExpiry?: string
    leaveAccrualStart?: string
  }
): EmployeeDto {
  const showSalary = canViewCostAndProfit(role)
  const rateInt = toMoneyInt(input.baseSalaryOrRate)
  const allowanceInt = toMoneyInt(input.fixedAllowance ?? 0)
  const phone = input.phone ?? ''
  const nationalId = input.nationalId ?? ''
  const hireDate = input.hireDate ?? ''
  const status = input.status ?? 'active'
  const shiftId = input.shiftId ?? null
  const annualLeaveBalance = input.annualLeaveBalance ?? 21
  const notes = input.notes ?? ''
  const jobTitle = input.jobTitle ?? ''
  const contractNumber = input.contractNumber ?? ''
  const contractType = input.contractType ?? 'permanent'
  const contractStart = input.contractStart ?? ''
  const contractEnd = input.contractEnd ?? ''
  const probationDays = Math.max(0, Math.round(input.probationDays ?? 0))
  const residencyExpiry = input.residencyExpiry ?? ''
  const insuranceExpiry = input.insuranceExpiry ?? ''
  const leaveAccrualStart = input.leaveAccrualStart ?? ''
  const nowIso = new Date().toISOString()

  if (input.id) {
    sqlite
      .prepare(
        `UPDATE employees
         SET code = ?, full_name = ?, department = ?, pay_type = ?, base_salary_or_rate_int = ?,
             phone = ?, national_id = ?, hire_date = ?, status = ?, shift_id = ?,
             fixed_allowance_int = ?, notes = ?, job_title = ?, contract_number = ?,
             contract_type = ?, contract_start = ?, contract_end = ?, probation_days = ?,
             residency_expiry = ?, insurance_expiry = ?, leave_accrual_start = ?
         WHERE id = ?`
      )
      .run(
        input.code,
        input.fullName,
        input.department,
        input.payType,
        rateInt,
        phone,
        nationalId,
        hireDate,
        status,
        shiftId,
        allowanceInt,
        notes,
        jobTitle,
        contractNumber,
        contractType,
        contractStart,
        contractEnd,
        probationDays,
        residencyExpiry,
        insuranceExpiry,
        leaveAccrualStart,
        input.id
      )
    setLeaveBalance(sqlite, {
      employeeId: input.id,
      targetDaysX100: annualLeaveBalance * 100,
      entryDate: nowIso.slice(0, 10),
      notes: 'تعديل رصيد الإجازات من شاشة الموظف'
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE_EMPLOYEE',
      tableName: 'employees',
      recordId: String(input.id),
      newValue: input
    })
    return listEmployees(sqlite, role).find((e) => e.id === input.id)!
  }

  const info = sqlite
    .prepare(
      `INSERT INTO employees (
         code, full_name, department, pay_type, base_salary_or_rate_int,
         phone, national_id, hire_date, status, shift_id,
         fixed_allowance_int, annual_leave_balance, notes,
         job_title, contract_number, contract_type, contract_start, contract_end,
         probation_days, residency_expiry, insurance_expiry, leave_accrual_start, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.code,
      input.fullName,
      input.department,
      input.payType,
      rateInt,
      phone,
      nationalId,
      hireDate,
      status,
      shiftId,
      allowanceInt,
      annualLeaveBalance,
      notes,
      jobTitle,
      contractNumber,
      contractType,
      contractStart,
      contractEnd,
      probationDays,
      residencyExpiry,
      insuranceExpiry,
      leaveAccrualStart,
      nowIso
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_EMPLOYEE',
    tableName: 'employees',
    recordId: String(id),
    newValue: input
  })

  return {
    id,
    code: input.code,
    fullName: input.fullName,
    department: input.department,
    payType: input.payType,
    baseSalaryOrRateInt: showSalary ? rateInt : null,
    phone,
    nationalId,
    hireDate,
    status,
    shiftId,
    fixedAllowanceInt: showSalary ? allowanceInt : null,
    annualLeaveBalance,
    notes,
    jobTitle,
    contractNumber,
    contractType,
    contractStart,
    contractEnd,
    probationDays,
    residencyExpiry,
    insuranceExpiry,
    leaveAccrualStart,
    createdAt: nowIso
  }
}

export function softDeleteEmployee(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): void {
  const nowIso = new Date().toISOString()
  sqlite.prepare(`UPDATE employees SET deleted_at = ? WHERE id = ?`).run(nowIso, id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'SOFT_DELETE_EMPLOYEE',
    tableName: 'employees',
    recordId: String(id),
    newValue: { deletedAt: nowIso }
  })
}

export function listPayrollRuns(
  sqlite: Database.Database,
  role: UserRole,
  month?: string
): PayrollRunDto[] {
  const showSalary = canViewCostAndProfit(role)
  const filter = month ? `WHERE pr.month = ? AND pr.status != 'reversed'` : `WHERE pr.status != 'reversed'`
  const params = month ? [month] : []

  const rows = sqlite
    .prepare(
      `SELECT pr.id, pr.month, pr.employee_id AS employeeId, e.full_name AS employeeName,
              e.department,
              pr.base_amount_int AS baseAmountInt, pr.piecework_amount_int AS pieceworkAmountInt,
              pr.overtime_amount_int AS overtimeAmountInt,
              pr.allowance_amount_int AS allowanceAmountInt,
              pr.bonus_amount_int AS bonusAmountInt,
              pr.loan_deduction_int AS loanDeductionInt,
              pr.deductions_int AS deductionsInt,
<<<<<<< ours
              pr.employee_insurance_int AS employeeInsuranceInt,
              pr.employer_insurance_int AS employerInsuranceInt,
              pr.income_tax_int AS incomeTaxInt,
=======
              pr.early_leave_deduction_int AS earlyLeaveDeductionInt,
              pr.overtime_hours_x100 AS overtimeHoursX100,
>>>>>>> theirs
              pr.net_pay_int AS netPayInt,
              pr.disbursed_amount_int AS disbursedAmountInt,
              pr.disbursed_at AS disbursedAt,
              pr.disbursement_box_id AS disbursementBoxId,
              pr.journal_entry_id AS journalEntryId,
              pr.status,
              pr.created_at AS createdAt
       FROM payroll_runs pr
       INNER JOIN employees e ON e.id = pr.employee_id
       ${filter}
       ORDER BY pr.id DESC`
    )
    .all(...params) as Array<{
    id: number
    month: string
    employeeId: number
    employeeName: string
    department: string
    baseAmountInt: number
    pieceworkAmountInt: number
    overtimeAmountInt: number
    allowanceAmountInt: number
    bonusAmountInt: number
    loanDeductionInt: number
    deductionsInt: number
<<<<<<< ours
    employeeInsuranceInt: number
    employerInsuranceInt: number
    incomeTaxInt: number
=======
    earlyLeaveDeductionInt: number
    overtimeHoursX100: number
>>>>>>> theirs
    netPayInt: number
    disbursedAmountInt: number
    disbursedAt: string | null
    disbursementBoxId: number | null
    journalEntryId: number | null
    status: 'posted' | 'disbursed' | 'reversed'
    createdAt: string
  }>

  return rows.map((r) => ({
    id: r.id,
    month: r.month,
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    department: r.department,
    baseAmountInt: showSalary ? r.baseAmountInt : null,
    pieceworkAmountInt: showSalary ? r.pieceworkAmountInt : null,
    overtimeAmountInt: showSalary ? r.overtimeAmountInt : null,
    allowanceAmountInt: showSalary ? r.allowanceAmountInt : null,
    bonusAmountInt: showSalary ? r.bonusAmountInt : null,
    loanDeductionInt: showSalary ? r.loanDeductionInt : null,
    deductionsInt: showSalary ? r.deductionsInt : null,
<<<<<<< ours
    employeeInsuranceInt: showSalary ? (r.employeeInsuranceInt ?? 0) : null,
    employerInsuranceInt: showSalary ? (r.employerInsuranceInt ?? 0) : null,
    incomeTaxInt: showSalary ? (r.incomeTaxInt ?? 0) : null,
=======
    earlyLeaveDeductionInt: showSalary ? r.earlyLeaveDeductionInt : null,
    overtimeHoursX100: r.overtimeHoursX100,
>>>>>>> theirs
    netPayInt: showSalary ? r.netPayInt : null,
    disbursedAmountInt: showSalary ? r.disbursedAmountInt : null,
    disbursedAt: r.disbursedAt,
    disbursementBoxId: r.disbursementBoxId,
    journalEntryId: r.journalEntryId,
    status: r.status,
    createdAt: r.createdAt
  }))
}

export function generatePayrollRun(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    month: string
    overtimeHoursByEmployee: Record<string, number>
    deductionsByEmployee: Record<string, number>
  }
): PayrollRunDto[] {
  const getSettingNum = (key: string, fallback: number): number => {
    const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined
    const n = row ? Number(row.value) : fallback
    return Number.isFinite(n) ? n : fallback
  }

  const hourlyRateEgp = getSettingNum('hourly_rate_egp', 45)
  const statutorySettings = loadStatutorySettings(sqlite)
  let totalEmployeeInsuranceInt = 0
  let totalEmployerInsuranceInt = 0
  let totalIncomeTaxInt = 0
  const absenceBasisRaw = (
    sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'payroll_absence_basis'`).get() as
      | { value: string }
      | undefined
  )?.value
  const absenceBasis = normalizeAbsenceBasis(absenceBasisRaw)
  const overtimeFactors = loadOvertimeFactors(sqlite)
  const holidayDates = loadHolidayDates(sqlite, `${input.month}-01`, `${input.month}-31`)
  const nowIso = new Date().toISOString()

  sqlite.transaction(() => {
    const existing = sqlite
      .prepare(`SELECT COUNT(*) AS count FROM payroll_runs WHERE month = ? AND status != 'reversed'`)
      .get(input.month) as { count: number }
    if (existing.count > 0) {
      throw new Error('تم اعتماد مسيّر رواتب لهذه الفترة بالفعل؛ لا يمكن ترحيله مرتين')
    }

    const emps = sqlite
      .prepare(
        `SELECT e.id, e.full_name AS fullName, e.department, e.pay_type AS payType,
                e.base_salary_or_rate_int AS baseSalaryOrRateInt,
                e.fixed_allowance_int AS fixedAllowanceInt,
                COALESCE(s.late_deduction_per_min_int, def.late_deduction_per_min_int, 0) AS lateDedPerMinInt
         FROM employees e
         LEFT JOIN hr_shifts s ON s.id = e.shift_id
         LEFT JOIN hr_shifts def ON def.is_default = 1
         WHERE e.deleted_at IS NULL AND e.status != 'terminated'`
      )
      .all() as Array<{
      id: number
      fullName: string
      department: string
      payType: PayType
      baseSalaryOrRateInt: number
      fixedAllowanceInt: number
      lateDedPerMinInt: number
    }>

    const insertRun = sqlite.prepare(
      `INSERT INTO payroll_runs (
        month, employee_id, base_amount_int, piecework_amount_int,
        overtime_amount_int, allowance_amount_int, bonus_amount_int,
        loan_deduction_int, deductions_int, net_pay_int,
        employee_insurance_int, employer_insurance_int, income_tax_int,
        insurance_base_int, taxable_annual_int,
        early_leave_deduction_int, overtime_hours_x100, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?)`
    )

    let totalNetPayInt = 0
    let totalLoanDedInt = 0
    const deptWagesMap = new Map<string, number>()
    const insertedRunIds: number[] = []

    for (const emp of emps) {
      const prod = sqlite
        .prepare(
          `SELECT COALESCE(SUM(pieces_completed * piece_rate_int), 0) AS pieceworkEarnedInt,
                  COALESCE(SUM(hours_worked_int), 0) AS hoursWorkedInt
           FROM production_logs
           WHERE worker_name = ? AND substr(work_date, 1, 7) = ?`
        )
        .get(emp.fullName, input.month) as {
        pieceworkEarnedInt: number
        hoursWorkedInt: number
      }

      const sewProd = sqlite
        .prepare(
          `SELECT COALESCE(SUM(wage_int), 0) AS sewWageInt,
                  COALESCE(SUM(minutes_worked), 0) AS sewMinutes
           FROM sewing_operation_logs
           WHERE employee_id = ? AND substr(work_date, 1, 7) = ?`
        )
        .get(emp.id, input.month) as {
        sewWageInt: number
        sewMinutes: number
      }

      // حل 17: أجر القطعة بيتجمع من إنتاج الخياطة + سجلات مراحل السلك سكرين.
      const silkProd = sqlite
        .prepare(
          `SELECT COALESCE(SUM(good_qty * piece_rate_int), 0) AS silkWageInt,
                  COALESCE(SUM(setup_minutes + print_minutes + cure_minutes + finishing_minutes), 0) AS silkMinutes
           FROM silk_stage_logs
           WHERE employee_id = ? AND substr(work_date, 1, 7) = ?`
        )
        .get(emp.id, input.month) as {
        silkWageInt: number
        silkMinutes: number
      }

      const combinedPieceworkEarnedInt =
        prod.pieceworkEarnedInt +
        (emp.payType === 'piecework' ? sewProd.sewWageInt + silkProd.silkWageInt : 0)
      const combinedHoursWorkedInt =
        prod.hoursWorkedInt + Math.round(((sewProd.sewMinutes + silkProd.silkMinutes) * 1000) / 60)

      const adj = sqlite
        .prepare(
          `SELECT absent_days AS absentDays, advance_amount_int AS advanceAmountInt
           FROM hr_attendance_advances
           WHERE employee_id = ? AND month = ?`
        )
        .get(emp.id, input.month) as { absentDays: number; advanceAmountInt: number } | undefined

      const dailyAgg = sqlite
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN d.status = 'absent' THEN 1 ELSE 0 END), 0) AS dailyAbsentDays,
                  COALESCE(SUM(d.overtime_hours), 0) AS dailyOvertimeHours,
                  COALESCE(SUM(d.deduction_amount_int), 0) AS dailyDeductionsInt,
                  COALESCE(SUM(d.late_minutes), 0) AS dailyLateMinutes,
                  COALESCE(SUM(d.early_leave_minutes *
                    COALESCE(sh.early_leave_deduction_per_min_int,
                             def.early_leave_deduction_per_min_int, 0)), 0) AS dailyEarlyLeaveDeductionInt
           FROM hr_daily_attendance d
           LEFT JOIN hr_shifts sh ON sh.id = d.shift_id
           LEFT JOIN hr_shifts def ON def.is_default = 1
           WHERE d.employee_id = ? AND substr(d.work_date, 1, 7) = ?`
        )
        .get(emp.id, input.month) as {
        dailyAbsentDays: number
        dailyOvertimeHours: number
        dailyDeductionsInt: number
        dailyLateMinutes: number
        dailyEarlyLeaveDeductionInt: number
      }

      const unpaidLeaveRow = sqlite
        .prepare(
          `SELECT COALESCE(SUM(days_count), 0) AS unpaidDays
           FROM hr_leave_requests
           WHERE employee_id = ? AND leave_type = 'unpaid' AND status = 'approved'
             AND substr(from_date, 1, 7) = ?`
        )
        .get(emp.id, input.month) as { unpaidDays: number }

      const bpRows = sqlite
        .prepare(
          `SELECT entry_type AS entryType, COALESCE(SUM(amount_int), 0) AS totalInt
           FROM hr_bonuses_penalties
           WHERE employee_id = ? AND month = ?
           GROUP BY entry_type`
        )
        .all(emp.id, input.month) as Array<{ entryType: string; totalInt: number }>
      const bonusInt = bpRows.find((r) => r.entryType === 'bonus')?.totalInt ?? 0
      const penaltyInt = bpRows.find((r) => r.entryType === 'penalty')?.totalInt ?? 0

      const effectiveAbsentDays =
        ((adj?.absentDays ?? 0) > 0 ? adj!.absentDays : dailyAgg.dailyAbsentDays) +
        (unpaidLeaveRow.unpaidDays ?? 0)
      const absence = computeAbsenceDeduction({
        basis: absenceBasis,
        month: input.month,
        salaryInt: emp.payType === 'monthly' ? emp.baseSalaryOrRateInt : 0,
        absentDays: effectiveAbsentDays
      })
      const absentDeductionEgp = fromMoneyInt(absence.deductionInt).toNumber()
      const advanceEgp = adj?.advanceAmountInt ? fromMoneyInt(adj.advanceAmountInt).toNumber() : 0
      const dailyDeductionEgp = fromMoneyInt(dailyAgg.dailyDeductionsInt).toNumber()
      const lateDedEgp = fromMoneyInt(dailyAgg.dailyLateMinutes * emp.lateDedPerMinInt).toNumber()
      const penaltyEgp = fromMoneyInt(penaltyInt).toNumber()

      // مديونية مرحّلة من شهور سابقة: بتتخصم الأول قبل أي خصم جديد
      const carriedRows = sqlite
        .prepare(
          `SELECT id, amount_int AS amountInt FROM hr_payroll_debts
           WHERE employee_id = ? AND status = 'pending' ORDER BY id ASC`
        )
        .all(emp.id) as Array<{ id: number; amountInt: number }>

      const earlyLeaveDeductionInt = dailyAgg.dailyEarlyLeaveDeductionInt
      const deductionsOtherEgp =
        (input.deductionsByEmployee[String(emp.id)] ?? 0) +
        absentDeductionEgp +
        advanceEgp +
        dailyDeductionEgp +
        lateDedEgp +
        penaltyEgp +
        fromMoneyInt(earlyLeaveDeductionInt).toNumber()
      // الإضافي: كل يوم بمعامله حسب نوعه (عادي / عطلة أسبوعية / عطلة رسمية)
      const dailyOtRows = sqlite
        .prepare(
          `SELECT work_date AS workDate, overtime_hours AS hours
           FROM hr_daily_attendance
           WHERE employee_id = ? AND substr(work_date, 1, 7) = ? AND overtime_hours > 0`
        )
        .all(emp.id, input.month) as Array<{ workDate: string; hours: number }>
      const dailyOvertime = computeOvertimeAmountInt(
        dailyOtRows,
        overtimeFactors,
        holidayDates,
        hourlyRateEgp
      )
      const manualOvertimeHours = input.overtimeHoursByEmployee[String(emp.id)] ?? 0
      const manualOvertimeInt =
        manualOvertimeHours > 0
          ? new Decimal(manualOvertimeHours)
              .times(hourlyRateEgp)
              .times(overtimeFactors.weekday)
              .times(MONEY_SCALE)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber()
          : 0
      const overtimeAmountInt = dailyOvertime.amountInt + manualOvertimeInt
      const totalOvertimeHours = manualOvertimeHours + dailyOvertime.hours

      const calc = calculatePayrollLine({
        payType: emp.payType,
        baseSalaryOrRateInt: emp.baseSalaryOrRateInt,
        pieceworkEarnedInt: combinedPieceworkEarnedInt,
        hoursWorkedInt: combinedHoursWorkedInt,
        overtimeHours: 0,
        hourlyRateEgp,
        overtimeMultiplier: 0,
        deductionsEgp: deductionsOtherEgp
      })

      const allowanceInt = emp.fixedAllowanceInt ?? 0
      const grossPlusExtrasInt =
        calc.baseAmountInt + calc.pieceworkAmountInt + overtimeAmountInt + allowanceInt + bonusInt

      // المديونية المرحّلة بتتسدد بالأولوية من المتاح بعد خصومات الشهر؛ اللي ميتسددش يفضل مرحّل
      const availableForCarryInt = Math.max(0, grossPlusExtrasInt - calc.deductionsInt)
      let settledCarryInt = 0
      const settle = sqlite.prepare(
        `UPDATE hr_payroll_debts SET status = 'settled', settled_in_month = ? WHERE id = ?`
      )
      for (const row of carriedRows) {
        if (settledCarryInt + row.amountInt > availableForCarryInt) break
        settledCarryInt += row.amountInt
        settle.run(input.month, row.id)
      }

      // لو خصومات الشهر لوحدها أكبر من المستحق، الصافي صفر والباقي يترحّل مديونية على الشهر الجاي
      const shortfallInt = Math.max(0, calc.deductionsInt - grossPlusExtrasInt)
      const actualDeductionsInt = calc.deductionsInt + settledCarryInt
      const preLoanNetInt = Math.max(0, grossPlusExtrasInt - actualDeductionsInt)

      // التأمينات وضريبة المرتبات: بتتحسب بس لو المستخدم دخّل الإعدادات (مفيش نسب افتراضية)
      const statutory = computeStatutory(grossPlusExtrasInt, statutorySettings)
      const afterStatutoryInt = Math.max(
        0,
        preLoanNetInt - statutory.employeeInsuranceInt - statutory.incomeTaxInt
      )

      if (shortfallInt > 0) {
        sqlite
          .prepare(
            `INSERT INTO hr_payroll_debts (employee_id, origin_month, amount_int, status, created_at)
             VALUES (?, ?, ?, 'pending', ?)`
          )
          .run(emp.id, input.month, shortfallInt, nowIso)
      }

      const pendingInsts = sqlite
        .prepare(
          `SELECT id, loan_id AS loanId, amount_int AS amountInt
           FROM hr_loan_installments
           WHERE employee_id = ? AND month = ? AND status = 'pending'
           ORDER BY id ASC`
        )
        .all(emp.id, input.month) as Array<{ id: number; loanId: number; amountInt: number }>

      let loanDeductionInt = 0
      const matchedInsts: Array<{ id: number; loanId: number; amountInt: number }> = []
      for (const inst of pendingInsts) {
        if (loanDeductionInt + inst.amountInt <= afterStatutoryInt) {
          loanDeductionInt += inst.amountInt
          matchedInsts.push(inst)
        }
      }
      const netPayInt = afterStatutoryInt - loanDeductionInt

      const runRes = insertRun.run(
        input.month,
        emp.id,
        calc.baseAmountInt,
        calc.pieceworkAmountInt,
        overtimeAmountInt,
        allowanceInt,
        bonusInt,
        loanDeductionInt,
        actualDeductionsInt,
        netPayInt,
        statutory.employeeInsuranceInt,
        statutory.employerInsuranceInt,
        statutory.incomeTaxInt,
        statutory.insuranceBaseInt,
        statutory.taxableAnnualInt,
        earlyLeaveDeductionInt,
        Math.round(totalOvertimeHours * 100),
        nowIso
      )
      const runId = Number(runRes.lastInsertRowid)
      insertedRunIds.push(runId)

      for (const inst of matchedInsts) {
        sqlite
          .prepare(`UPDATE hr_loan_installments SET status = 'deducted', payroll_run_id = ? WHERE id = ?`)
          .run(runId, inst.id)
        sqlite
          .prepare(
            `UPDATE hr_loans
             SET remaining_int = MAX(0, remaining_int - ?),
                 status = CASE WHEN remaining_int - ? <= 0 THEN 'settled' ELSE status END
             WHERE id = ?`
          )
          .run(inst.amountInt, inst.amountInt, inst.loanId)
      }

      totalEmployeeInsuranceInt += statutory.employeeInsuranceInt
      totalEmployerInsuranceInt += statutory.employerInsuranceInt
      totalIncomeTaxInt += statutory.incomeTaxInt

      const deptGrossInt =
        netPayInt +
        loanDeductionInt +
        statutory.employeeInsuranceInt +
        statutory.incomeTaxInt +
        statutory.employerInsuranceInt
      if (deptGrossInt > 0) {
        deptWagesMap.set(emp.department, (deptWagesMap.get(emp.department) ?? 0) + deptGrossInt)
      }
      totalNetPayInt += netPayInt
      totalLoanDedInt += loanDeductionInt
    }

    sqlite
      .prepare(`UPDATE sewing_operation_logs SET payroll_locked = 1 WHERE substr(work_date, 1, 7) = ?`)
      .run(input.month)

    const statutoryLiabilitiesInt = totalEmployeeInsuranceInt + totalIncomeTaxInt + totalEmployerInsuranceInt
    const totalDebitInt = totalNetPayInt + totalLoanDedInt + statutoryLiabilitiesInt
    if (totalDebitInt > 0) {
      const wagesExpAcc = getMappedAccountCode(sqlite, 'wages_expense')
      const wagesPayAcc = getMappedAccountCode(sqlite, 'wages_payable')
      const advAcc = getMappedAccountCode(sqlite, 'employee_advances')

      const jeLines: Array<{ accountCode: string; debitInt: number; creditInt: number; department?: string | null }> = []
      for (const [dept, amt] of deptWagesMap.entries()) {
        jeLines.push({ accountCode: wagesExpAcc, debitInt: amt, creditInt: 0, department: dept })
      }
      if (totalLoanDedInt > 0) {
        jeLines.push({ accountCode: advAcc, debitInt: 0, creditInt: totalLoanDedInt })
      }
      // التأمينات وضريبة المرتبات بتفضل مستحقة على نفس حساب الرواتب المستحقة لحد ما تتورّد للجهة
      const payableCreditInt = totalNetPayInt + statutoryLiabilitiesInt
      if (payableCreditInt > 0) {
        jeLines.push({ accountCode: wagesPayAcc, debitInt: 0, creditInt: payableCreditInt })
      }

      const je = postHardenedJournalEntry(sqlite, actorUserId, role, {
        journalType: 'system',
        entryDate: `${input.month}-28`,
        description: `استحقاق رواتب وأجور شهر ${input.month}`,
        referenceType: 'payroll',
        referenceId: input.month,
        lines: jeLines
      })

      const updJe = sqlite.prepare(`UPDATE payroll_runs SET journal_entry_id = ? WHERE id = ?`)
      for (const runId of insertedRunIds) {
        updJe.run(je.entryId, runId)
      }
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'GENERATE_PAYROLL',
      tableName: 'payroll_runs',
      recordId: input.month,
      newValue: {
        month: input.month,
        count: emps.length,
        totalNetPayInt,
        totalLoanDedInt,
        totalEmployeeInsuranceInt,
        totalEmployerInsuranceInt,
        totalIncomeTaxInt
      }
    })
  })()

  return listPayrollRuns(sqlite, role, input.month)
}

export function listHrAdjustments(
  sqlite: Database.Database,
  role: UserRole,
  month: string
): HrAdjustmentDto[] {
  const showSalary = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT e.id AS employeeId, e.full_name AS employeeName,
              COALESCE(a.absent_days, 0) AS absentDays,
              COALESCE(a.advance_amount_int, 0) AS advanceAmountInt,
              COALESCE(a.notes, '') AS notes
       FROM employees e
       LEFT JOIN hr_attendance_advances a ON a.employee_id = e.id AND a.month = ?
       WHERE e.deleted_at IS NULL
       ORDER BY e.full_name ASC`
    )
    .all(month) as Array<{
    employeeId: number
    employeeName: string
    absentDays: number
    advanceAmountInt: number
    notes: string
  }>

  return rows.map((r) => ({
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    month,
    absentDays: r.absentDays,
    advanceAmountInt: showSalary ? r.advanceAmountInt : null,
    notes: r.notes
  }))
}

export function saveHrAdjustment(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    employeeId: number
    month: string
    absentDays: number
    advanceAmount: number
    notes: string
  }
): HrAdjustmentDto {
  const advanceInt = toMoneyInt(input.advanceAmount)
  const nowIso = new Date().toISOString()

  sqlite
    .prepare(
      `INSERT INTO hr_attendance_advances (employee_id, month, absent_days, advance_amount_int, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, month) DO UPDATE SET
         absent_days = excluded.absent_days,
         advance_amount_int = excluded.advance_amount_int,
         notes = excluded.notes`
    )
    .run(input.employeeId, input.month, input.absentDays, advanceInt, input.notes, nowIso)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'SAVE_HR_ADJUSTMENT',
    tableName: 'hr_attendance_advances',
    recordId: `${input.employeeId}:${input.month}`,
    newValue: input
  })

  return listHrAdjustments(sqlite, role, input.month).find((x) => x.employeeId === input.employeeId)!
}

export function listDailyAttendance(
  sqlite: Database.Database,
  role: UserRole,
  workDate: string
): HrDailyAttendanceDto[] {
  const showSalary = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT e.id AS employeeId, e.code AS employeeCode, e.full_name AS employeeName,
              e.department,
              COALESCE(d.status, 'present') AS status,
              COALESCE(d.check_in, '') AS checkIn,
              COALESCE(d.check_out, '') AS checkOut,
              COALESCE(d.late_minutes, 0) AS lateMinutes,
              COALESCE(d.early_leave_minutes, 0) AS earlyLeaveMinutes,
              d.shift_id AS shiftId,
              COALESCE(d.overtime_hours, 0) AS overtimeHours,
              COALESCE(d.deduction_amount_int, 0) AS deductionAmountInt,
              COALESCE(d.notes, '') AS notes
       FROM employees e
       LEFT JOIN hr_daily_attendance d ON d.employee_id = e.id AND d.work_date = ?
       WHERE e.deleted_at IS NULL
       ORDER BY e.full_name ASC`
    )
    .all(workDate) as Array<{
    employeeId: number
    employeeCode: string
    employeeName: string
    department: Department
    status: AttendanceStatus
    checkIn: string
    checkOut: string
    lateMinutes: number
    earlyLeaveMinutes: number
    shiftId: number | null
    overtimeHours: number
    deductionAmountInt: number
    notes: string
  }>

  return rows.map((r) => ({
    ...r,
    workDate,
    deductionAmountInt: showSalary ? r.deductionAmountInt : null
  }))
}

export function saveDailyAttendanceBatch(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    workDate: string
    entries: Array<{
      employeeId: number
      status: AttendanceStatus
      checkIn: string
      checkOut: string
      lateMinutes: number
      overtimeHours: number
      deductionAmount: number
      notes: string
    }>
  }
): HrDailyAttendanceDto[] {
  const nowIso = new Date().toISOString()
  const upsert = sqlite.prepare(
    `INSERT INTO hr_daily_attendance (
      employee_id, work_date, status, check_in, check_out,
      late_minutes, early_leave_minutes, shift_id, overtime_hours,
      deduction_amount_int, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, work_date) DO UPDATE SET
      status = excluded.status,
      check_in = excluded.check_in,
      check_out = excluded.check_out,
      late_minutes = excluded.late_minutes,
      early_leave_minutes = excluded.early_leave_minutes,
      shift_id = excluded.shift_id,
      overtime_hours = excluded.overtime_hours,
      deduction_amount_int = excluded.deduction_amount_int,
      notes = excluded.notes`
  )

  sqlite.transaction(() => {
    for (const entry of input.entries) {
      // التأخير والانصراف المبكر بيتحسبوا من الوردية المرتبطة بالموظف في اليوم ده
      const shifts = resolveShiftsForDate(sqlite, entry.employeeId, input.workDate)
      const shift = entry.checkIn
        ? pickShiftForCheckIn(shifts, entry.checkIn)
        : (shifts[0] ?? null)
      let lateMins = entry.lateMinutes
      if (entry.checkIn && lateMins === 0 && (entry.status === 'present' || entry.status === 'late')) {
        if (shift) lateMins = computeLateMinutes(entry.checkIn, shift.startTime, shift.graceMinutes)
      }
      const earlyLeaveMins =
        entry.checkOut && shift
          ? computeEarlyLeaveMinutes(entry.checkOut, shift.endTime, shift.graceMinutes)
          : 0
      upsert.run(
        entry.employeeId,
        input.workDate,
        entry.status,
        entry.checkIn,
        entry.checkOut,
        lateMins,
        earlyLeaveMins,
        shift?.shiftId ?? null,
        entry.overtimeHours,
        toMoneyInt(entry.deductionAmount),
        entry.notes,
        nowIso
      )
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'SAVE_DAILY_ATTENDANCE',
      tableName: 'hr_daily_attendance',
      recordId: input.workDate,
      newValue: { workDate: input.workDate, count: input.entries.length }
    })
  })()

  return listDailyAttendance(sqlite, role, input.workDate)
}

export function getMonthlyAttendanceSummary(
  sqlite: Database.Database,
  role: UserRole,
  month: string
): HrMonthlyAttendanceSummaryDto[] {
  const showSalary = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT e.id AS employeeId, e.code AS employeeCode, e.full_name AS employeeName, e.department,
              COALESCE(SUM(CASE WHEN d.status = 'present' THEN 1 ELSE 0 END), 0) AS presentDays,
              COALESCE(SUM(CASE WHEN d.status = 'late' THEN 1 ELSE 0 END), 0) AS lateDays,
              COALESCE(SUM(CASE WHEN d.status = 'absent' THEN 1 ELSE 0 END), 0) AS absentDays,
              COALESCE(SUM(CASE WHEN d.status = 'leave' THEN 1 ELSE 0 END), 0) AS leaveDays,
              COALESCE(SUM(d.late_minutes), 0) AS totalLateMinutes,
              COALESCE(SUM(d.early_leave_minutes), 0) AS totalEarlyLeaveMinutes,
              COALESCE(SUM(d.overtime_hours), 0) AS totalOvertimeHours,
              COALESCE(SUM(d.deduction_amount_int), 0) AS dailyDeductionsInt,
              COALESCE(a.absent_days, 0) AS manualAbsentDays,
              COALESCE(a.advance_amount_int, 0) AS advanceAmountInt
       FROM employees e
       LEFT JOIN hr_daily_attendance d
         ON d.employee_id = e.id AND substr(d.work_date, 1, 7) = ?
       LEFT JOIN hr_attendance_advances a
         ON a.employee_id = e.id AND a.month = ?
       WHERE e.deleted_at IS NULL
       GROUP BY e.id
       ORDER BY e.full_name ASC`
    )
    .all(month, month) as Array<{
    employeeId: number
    employeeCode: string
    employeeName: string
    department: Department
    presentDays: number
    lateDays: number
    absentDays: number
    leaveDays: number
    totalLateMinutes: number
    totalEarlyLeaveMinutes: number
    totalOvertimeHours: number
    dailyDeductionsInt: number
    manualAbsentDays: number
    advanceAmountInt: number
  }>

  return rows.map((r) => ({
    employeeId: r.employeeId,
    employeeCode: r.employeeCode,
    employeeName: r.employeeName,
    department: r.department,
    presentDays: r.presentDays,
    lateDays: r.lateDays,
    absentDays: r.absentDays > 0 ? r.absentDays : r.manualAbsentDays,
    leaveDays: r.leaveDays,
    totalLateMinutes: r.totalLateMinutes,
    totalEarlyLeaveMinutes: r.totalEarlyLeaveMinutes,
    totalOvertimeHours: r.totalOvertimeHours,
    totalDeductionsInt: showSalary ? r.dailyDeductionsInt : null,
    advanceAmountInt: showSalary ? r.advanceAmountInt : null
  }))
}

export interface AttendanceMatrixExportData {
  month: string
  daysInMonth: number
  summary: HrMonthlyAttendanceSummaryDto[]
  dailyLogs: Array<{
    workDate: string
    employeeId: number
    employeeCode: string
    employeeName: string
    department: Department
    status: AttendanceStatus
    checkIn: string
    checkOut: string
    lateMinutes: number
    overtimeHours: number
    deductionAmountInt: number | null
    notes: string
  }>
}

export function getMonthlyAttendanceMatrixData(
  sqlite: Database.Database,
  role: UserRole,
  month: string
): AttendanceMatrixExportData {
  const showSalary = canViewCostAndProfit(role)
  const [yStr, mStr] = month.split('-')
  const daysInMonth = new Date(Number(yStr), Number(mStr), 0).getDate()
  const summary = getMonthlyAttendanceSummary(sqlite, role, month)

  const dailyLogs = sqlite
    .prepare(
      `SELECT d.work_date AS workDate, d.employee_id AS employeeId,
              e.code AS employeeCode, e.full_name AS employeeName, e.department,
              d.status, d.check_in AS checkIn, d.check_out AS checkOut,
              d.late_minutes AS lateMinutes, d.overtime_hours AS overtimeHours,
              d.deduction_amount_int AS deductionAmountInt, d.notes
       FROM hr_daily_attendance d
       JOIN employees e ON e.id = d.employee_id
       WHERE substr(d.work_date, 1, 7) = ? AND e.deleted_at IS NULL
       ORDER BY d.work_date ASC, e.full_name ASC`
    )
    .all(month) as Array<{
    workDate: string
    employeeId: number
    employeeCode: string
    employeeName: string
    department: Department
    status: AttendanceStatus
    checkIn: string
    checkOut: string
    lateMinutes: number
    overtimeHours: number
    deductionAmountInt: number
    notes: string
  }>

  return {
    month,
    daysInMonth,
    summary,
    dailyLogs: dailyLogs.map((l) => ({
      ...l,
      deductionAmountInt: showSalary ? l.deductionAmountInt : null
    }))
  }
}

export interface PaySlipData {
  month: string
  employeeCode: string
  employeeName: string
  department: Department
  payType: PayType
  baseAmountInt: number | null
  pieceworkAmountInt: number | null
  overtimeAmountInt: number | null
  earlyLeaveDeductionInt: number | null
  overtimeHours: number
  deductionsInt: number | null
  netPayInt: number | null
  employeeInsuranceInt: number | null
  employerInsuranceInt: number | null
  incomeTaxInt: number | null
  insuranceBaseInt: number | null
  advanceAmountInt: number | null
  presentDays: number
  lateDays: number
  absentDays: number
  totalLateMinutes: number
  totalOvertimeHours: number
}

export function getPaySlipData(
  sqlite: Database.Database,
  role: UserRole,
  month: string,
  employeeId: number
): PaySlipData {
  const showSalary = canViewCostAndProfit(role)
  const run = sqlite
    .prepare(
      `SELECT pr.*, e.code AS employeeCode, e.full_name AS employeeName,
              e.department, e.pay_type AS payType
       FROM payroll_runs pr
       JOIN employees e ON e.id = pr.employee_id
       WHERE pr.month = ? AND pr.employee_id = ? AND pr.status != 'reversed'
       ORDER BY pr.id DESC
       LIMIT 1`
    )
    .get(month, employeeId) as
    | {
        base_amount_int: number
        piecework_amount_int: number
        overtime_amount_int: number
        early_leave_deduction_int: number
        overtime_hours_x100: number
        deductions_int: number
        net_pay_int: number
        employee_insurance_int: number
        employer_insurance_int: number
        income_tax_int: number
        insurance_base_int: number
        employeeCode: string
        employeeName: string
        department: Department
        payType: PayType
      }
    | undefined

  if (!run) {
    throw new Error('لم يتم العثور على مسير راتب لهذا الموظف في الشهر المحدد')
  }

  const summary = getMonthlyAttendanceSummary(sqlite, role, month).find(
    (s) => s.employeeId === employeeId
  )

  return {
    month,
    employeeCode: run.employeeCode,
    employeeName: run.employeeName,
    department: run.department,
    payType: run.payType,
    baseAmountInt: showSalary ? run.base_amount_int : null,
    pieceworkAmountInt: showSalary ? run.piecework_amount_int : null,
    overtimeAmountInt: showSalary ? run.overtime_amount_int : null,
    earlyLeaveDeductionInt: showSalary ? run.early_leave_deduction_int : null,
    overtimeHours: run.overtime_hours_x100 / 100,
    deductionsInt: showSalary ? run.deductions_int : null,
    netPayInt: showSalary ? run.net_pay_int : null,
    employeeInsuranceInt: showSalary ? (run.employee_insurance_int ?? 0) : null,
    employerInsuranceInt: showSalary ? (run.employer_insurance_int ?? 0) : null,
    incomeTaxInt: showSalary ? (run.income_tax_int ?? 0) : null,
    insuranceBaseInt: showSalary ? (run.insurance_base_int ?? 0) : null,
    advanceAmountInt: summary?.advanceAmountInt ?? null,
    presentDays: summary?.presentDays ?? 0,
    lateDays: summary?.lateDays ?? 0,
    absentDays: summary?.absentDays ?? 0,
    totalLateMinutes: summary?.totalLateMinutes ?? 0,
    totalOvertimeHours: summary?.totalOvertimeHours ?? 0
  }
}
