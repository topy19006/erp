import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { listCashBoxes } from '@main/modules/accounting/accTreasury'
import {
  generatePayrollRun,
  listDailyAttendance,
  listEmployees,
  listPayrollRuns,
  saveDailyAttendanceBatch,
  saveEmployee
} from '@main/modules/hr/service'
import {
  cancelLoan,
  computeLateMinutes,
  createBonusPenalty,
  createLeaveRequest,
  createLoan,
  decideLeaveRequest,
  deleteBonusPenalty,
  disbursePayrollRun,
  getHrAnalytics,
  listBonusesPenalties,
  listLoans,
  listShifts,
  markAllActivePresent,
  reversePayrollRun,
  saveShift
} from '@main/modules/hr/hrV2'

function setupHrDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES
         ('admin', 'مدير', 1), ('accountant', 'محاسب', 1), ('operator', 'مشغل', 0)`
    )
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('hr_admin', 'hash', 'HR Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)
  return { ctx, userId }
}

describe('HR & Payroll V2 — Part A (Employees, Shifts, Loans, Leaves, Bonuses)', () => {
  it('supports extended employee profile, redacts salary & allowance for operator, and auto-computes late minutes from shift', () => {
    const { ctx, userId } = setupHrDb()
    const shift = saveShift(ctx.sqlite, userId, {
      name: 'وردية الخياطة',
      startTime: '08:00',
      endTime: '16:00',
      graceMinutes: 15,
      lateDeductionPerMinEgp: 1,
      isDefault: false
    })
    expect(listShifts(ctx.sqlite).length).toBeGreaterThanOrEqual(2)

    const emp = saveEmployee(ctx.sqlite, userId, 'admin', {
      code: 'EMP-101',
      fullName: 'أحمد محمود',
      department: 'sewing_own',
      payType: 'monthly',
      baseSalaryOrRate: 6000,
      phone: '01012345678',
      nationalId: '29001010101234',
      hireDate: '2026-01-01',
      status: 'active',
      shiftId: shift.id,
      fixedAllowance: 500,
      annualLeaveBalance: 21,
      notes: 'ماهر أوفر'
    })
    expect(emp.fixedAllowanceInt).toBe(5000000)

    const opView = listEmployees(ctx.sqlite, 'operator').find((e) => e.id === emp.id)!
    expect(opView.baseSalaryOrRateInt).toBeNull()
    expect(opView.fixedAllowanceInt).toBeNull()

    expect(computeLateMinutes('08:40', '08:00', 15)).toBe(25)

    const dt = `${new Date().getFullYear()}-05-10`
    saveDailyAttendanceBatch(ctx.sqlite, userId, 'admin', {
      workDate: dt,
      entries: [
        {
          employeeId: emp.id,
          status: 'late',
          checkIn: '08:40',
          checkOut: '16:00',
          lateMinutes: 0,
          overtimeHours: 1,
          deductionAmount: 0,
          notes: ''
        }
      ]
    })
    const att = listDailyAttendance(ctx.sqlite, 'admin', dt)
    expect(att[0]!.lateMinutes).toBe(25)

    const emp2 = saveEmployee(ctx.sqlite, userId, 'admin', {
      code: 'EMP-102',
      fullName: 'سارة علي',
      department: 'dtf',
      payType: 'monthly',
      baseSalaryOrRate: 5000,
      status: 'active'
    })
    const bulk = markAllActivePresent(ctx.sqlite, userId, dt)
    expect(bulk.insertedCount).toBe(1) // emp1 already has entry, emp2 inserted
    expect(listDailyAttendance(ctx.sqlite, 'admin', dt).find((a) => a.employeeId === emp2.id)?.status).toBe('present')
  })

  it('creates multi-installment loan with cash box posting, and reverses cleanly on cancellation', () => {
    const { ctx, userId } = setupHrDb()
    const emp = saveEmployee(ctx.sqlite, userId, 'admin', {
      code: 'EMP-201',
      fullName: 'محمد حسن',
      department: 'lc',
      payType: 'monthly',
      baseSalaryOrRate: 7000
    })
    const box = listCashBoxes(ctx.sqlite).find((b) => b.boxType === 'cash')!
    const yr = new Date().getFullYear()

    const loan = createLoan(ctx.sqlite, userId, 'admin', {
      employeeId: emp.id,
      amountEgp: 1000,
      installmentCount: 3,
      startMonth: `${yr}-04`,
      cashBoxId: box.id,
      entryDate: `${yr}-04-02`,
      notes: 'سلفة طارئة'
    })
    expect(loan.amountInt).toBe(10000000)
    expect(loan.journalEntryId).not.toBeNull()
    expect(listCashBoxes(ctx.sqlite).find((b) => b.id === box.id)!.balanceInt).toBe(-10000000)

    const insts = ctx.sqlite
      .prepare(`SELECT month, amount_int AS amountInt FROM hr_loan_installments WHERE loan_id = ? ORDER BY month ASC`)
      .all(loan.id) as Array<{ month: string; amountInt: number }>
    expect(insts).toHaveLength(3)
    expect(insts.reduce((s, r) => s + r.amountInt, 0)).toBe(10000000)

    cancelLoan(ctx.sqlite, userId, 'admin', loan.id, 'تراجع الموظف')
    expect(listLoans(ctx.sqlite, emp.id)[0]!.status).toBe('cancelled')
    expect(listCashBoxes(ctx.sqlite).find((b) => b.id === box.id)!.balanceInt).toBe(0)
  })

  it('tracks leave requests with annual balance deduction and manages monthly bonuses/penalties', () => {
    const { ctx, userId } = setupHrDb()
    const emp = saveEmployee(ctx.sqlite, userId, 'admin', {
      code: 'EMP-301',
      fullName: 'خالد إبراهيم',
      department: 'silk_screen',
      payType: 'monthly',
      baseSalaryOrRate: 5500,
      annualLeaveBalance: 5
    })

    const req = createLeaveRequest(ctx.sqlite, userId, {
      employeeId: emp.id,
      leaveType: 'annual',
      fromDate: '2026-06-01',
      toDate: '2026-06-03',
      daysCount: 3,
      reason: 'إجازة عائلية'
    })
    expect(req.status).toBe('pending')

    const approved = decideLeaveRequest(ctx.sqlite, userId, req.id, 'approved')
    expect(approved.status).toBe('approved')
    const updatedEmp = listEmployees(ctx.sqlite, 'admin').find((e) => e.id === emp.id)!
    expect(updatedEmp.annualLeaveBalance).toBe(2)

    const tooMany = createLeaveRequest(ctx.sqlite, userId, {
      employeeId: emp.id,
      leaveType: 'annual',
      fromDate: '2026-07-01',
      toDate: '2026-07-04',
      daysCount: 4
    })
    expect(() => decideLeaveRequest(ctx.sqlite, userId, tooMany.id, 'approved')).toThrow(/غير كافٍ/)

    const bp = createBonusPenalty(ctx.sqlite, userId, {
      employeeId: emp.id,
      month: '2026-06',
      entryType: 'bonus',
      amountEgp: 350,
      reason: 'حافز التزام'
    })
    expect(listBonusesPenalties(ctx.sqlite, '2026-06')).toHaveLength(1)
    deleteBonusPenalty(ctx.sqlite, userId, bp.id)
    expect(listBonusesPenalties(ctx.sqlite, '2026-06')).toHaveLength(0)
  })

  it('Part B: integrates allowances, bonuses, penalties, loan installments into payroll JE, supports reversal & disbursement, and redacts analytics', () => {
    const { ctx, userId } = setupHrDb()
    const yr = new Date().getFullYear()
    const month = `${yr}-07`
    const box = listCashBoxes(ctx.sqlite).find((b) => b.boxType === 'cash')!

    const emp = saveEmployee(ctx.sqlite, userId, 'admin', {
      code: 'EMP-401',
      fullName: 'محمود عادل',
      department: 'sewing_own',
      payType: 'monthly',
      baseSalaryOrRate: 6000,
      fixedAllowance: 500,
      status: 'active'
    })

    createBonusPenalty(ctx.sqlite, userId, {
      employeeId: emp.id,
      month,
      entryType: 'bonus',
      amountEgp: 300,
      reason: 'مكافأة إنتاج'
    })
    createBonusPenalty(ctx.sqlite, userId, {
      employeeId: emp.id,
      month,
      entryType: 'penalty',
      amountEgp: 100,
      reason: 'تأخير'
    })

    createLoan(ctx.sqlite, userId, 'admin', {
      employeeId: emp.id,
      amountEgp: 1000,
      installmentCount: 2,
      startMonth: month,
      cashBoxId: box.id,
      entryDate: `${month}-02`
    })

    // 6000 + 500 + 300 - 100 - 500 (loan) = 6200 EGP
    const runs = generatePayrollRun(ctx.sqlite, userId, 'admin', {
      month,
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    expect(runs).toHaveLength(1)
    expect(runs[0]!.allowanceAmountInt).toBe(5000000)
    expect(runs[0]!.bonusAmountInt).toBe(3000000)
    expect(runs[0]!.loanDeductionInt).toBe(5000000)
    expect(runs[0]!.netPayInt).toBe(62000000)
    expect(listLoans(ctx.sqlite, emp.id)[0]!.remainingInt).toBe(5000000)

    // Non-manager cannot reverse
    expect(() => reversePayrollRun(ctx.sqlite, userId, 'accountant', month, 'خطأ')).toThrow(/للمدير فقط/)

    // Reverse restores loan balance and allows regeneration
    reversePayrollRun(ctx.sqlite, userId, 'admin', month, 'مراجعة الأجور')
    expect(listPayrollRuns(ctx.sqlite, 'admin', month)).toHaveLength(0)
    expect(listLoans(ctx.sqlite, emp.id)[0]!.remainingInt).toBe(10000000)

    // Regenerate and disburse
    generatePayrollRun(ctx.sqlite, userId, 'admin', {
      month,
      overtimeHoursByEmployee: {},
      deductionsByEmployee: {}
    })
    const disb = disbursePayrollRun(ctx.sqlite, userId, 'admin', {
      month,
      cashBoxId: box.id,
      entryDate: `${month}-29`
    })
    expect(disb.disbursedCount).toBe(1)
    expect(disb.totalDisbursedInt).toBe(62000000)
    // Cash box: -1000 (loan) - 6200 (payroll) = -7200 EGP
    expect(listCashBoxes(ctx.sqlite).find((b) => b.id === box.id)!.balanceInt).toBe(-72000000)

    // Cannot reverse disbursed payroll
    expect(() => reversePayrollRun(ctx.sqlite, userId, 'admin', month, 'محاولة')).toThrow(/تم صرفه/)

    // Analytics + role redaction
    const adminA = getHrAnalytics(ctx.sqlite, 'admin', month)
    expect(adminA.totalPayrollEgp).toBe(6200)
    expect(adminA.activeLoansRemainingEgp).toBe(500)

    const opA = getHrAnalytics(ctx.sqlite, 'operator', month)
    expect(opA.totalPayrollEgp).toBeNull()
    expect(opA.activeLoansRemainingEgp).toBeNull()
    expect(opA.payrollByDepartment[0]!.netPayEgp).toBeNull()
  })
})
