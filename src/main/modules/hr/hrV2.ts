import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import {
  getMappedAccountCode,
  postHardenedJournalEntry,
  reverseJournalEntryHardened
} from '@main/modules/accounting/accCore'
import { writeAuditLog } from '@main/services/audit'
import { resolveShiftsForDate } from './shifts'
import {
  ensureOpeningBalance,
  recordLeaveUsage,
  syncEmployeeLeaveBalance
} from './leave'

export interface HrShiftDto {
  id: number
  name: string
  startTime: string
  endTime: string
  graceMinutes: number
  lateDeductionPerMinInt: number
  earlyLeaveDeductionPerMinInt: number
  isDefault: boolean
}

export interface HrLoanDto {
  id: number
  employeeId: number
  employeeName: string
  amountInt: number
  installmentCount: number
  installmentAmountInt: number
  remainingInt: number
  startMonth: string
  status: 'active' | 'settled' | 'cancelled'
  cashBoxId: number | null
  journalEntryId: number | null
  notes: string
  createdAt: string
}

export interface HrLeaveRequestDto {
  id: number
  employeeId: number
  employeeName: string
  leaveType: 'annual' | 'sick' | 'unpaid' | 'emergency'
  fromDate: string
  toDate: string
  daysCount: number
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  approvedBy: number | null
  createdAt: string
}

export interface HrBonusPenaltyDto {
  id: number
  employeeId: number
  employeeName: string
  month: string
  entryType: 'bonus' | 'penalty'
  amountInt: number
  reason: string
  createdAt: string
}

function addMonths(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-')
  const totalMonths = Number(yStr) * 12 + (Number(mStr) - 1) + offset
  const y = Math.floor(totalMonths / 12)
  const m = (totalMonths % 12) + 1
  return `${y}-${String(m).padStart(2, '0')}`
}

/**
 * Computes late minutes given HH:MM check-in, shift start HH:MM, and grace minutes.
 */
export function computeLateMinutes(
  checkIn: string,
  shiftStartTime: string,
  graceMinutes: number
): number {
  const parseMins = (hhmm: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
    if (!m) return null
    return Number(m[1]) * 60 + Number(m[2])
  }
  const inM = parseMins(checkIn)
  const startM = parseMins(shiftStartTime)
  if (inM === null || startM === null) return 0
  const diff = inM - startM - Math.max(0, graceMinutes)
  return diff > 0 ? diff : 0
}

export function listShifts(sqlite: Database.Database): HrShiftDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, name, start_time AS startTime, end_time AS endTime,
              grace_minutes AS graceMinutes,
              late_deduction_per_min_int AS lateDeductionPerMinInt,
              early_leave_deduction_per_min_int AS earlyLeaveDeductionPerMinInt,
              is_default AS isDefault
       FROM hr_shifts ORDER BY is_default DESC, id ASC`
    )
    .all() as Array<Omit<HrShiftDto, 'isDefault'> & { isDefault: number }>
  return rows.map((r) => ({ ...r, isDefault: Boolean(r.isDefault) }))
}

export function saveShift(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    name: string
    startTime: string
    endTime: string
    graceMinutes: number
    lateDeductionPerMinEgp: number
    earlyLeaveDeductionPerMinEgp?: number
    isDefault?: boolean
  }
): HrShiftDto {
  const dedInt = toMoneyInt(Math.max(0, input.lateDeductionPerMinEgp))
  const earlyDedInt = toMoneyInt(Math.max(0, input.earlyLeaveDeductionPerMinEgp ?? 0))
  let id = input.id
  sqlite.transaction(() => {
    if (input.isDefault) {
      sqlite.prepare(`UPDATE hr_shifts SET is_default = 0`).run()
    }
    if (id) {
      sqlite
        .prepare(
          `UPDATE hr_shifts
           SET name = ?, start_time = ?, end_time = ?, grace_minutes = ?,
               late_deduction_per_min_int = ?, early_leave_deduction_per_min_int = ?,
               is_default = ?
           WHERE id = ?`
        )
        .run(
          input.name.trim(),
          input.startTime,
          input.endTime,
          Math.max(0, input.graceMinutes),
          dedInt,
          earlyDedInt,
          input.isDefault ? 1 : 0,
          id
        )
    } else {
      const res = sqlite
        .prepare(
          `INSERT INTO hr_shifts (name, start_time, end_time, grace_minutes,
                                 late_deduction_per_min_int, early_leave_deduction_per_min_int, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.name.trim(),
          input.startTime,
          input.endTime,
          Math.max(0, input.graceMinutes),
          dedInt,
          earlyDedInt,
          input.isDefault ? 1 : 0
        )
      id = Number(res.lastInsertRowid)
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'UPDATE_SHIFT' : 'CREATE_SHIFT',
      tableName: 'hr_shifts',
      recordId: String(id),
      newValue: input
    })
  })()
  return listShifts(sqlite).find((s) => s.id === id)!
}

export function listLoans(sqlite: Database.Database, employeeId?: number): HrLoanDto[] {
  const where = employeeId ? `WHERE l.employee_id = ?` : ''
  const params = employeeId ? [employeeId] : []
  return sqlite
    .prepare(
      `SELECT l.id, l.employee_id AS employeeId, e.full_name AS employeeName,
              l.amount_int AS amountInt, l.installment_count AS installmentCount,
              l.installment_amount_int AS installmentAmountInt,
              l.remaining_int AS remainingInt, l.start_month AS startMonth,
              l.status, l.cash_box_id AS cashBoxId, l.journal_entry_id AS journalEntryId,
              l.notes, l.created_at AS createdAt
       FROM hr_loans l
       JOIN employees e ON e.id = l.employee_id
       ${where}
       ORDER BY l.id DESC`
    )
    .all(...params) as HrLoanDto[]
}

export function createLoan(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    employeeId: number
    amountEgp: number
    installmentCount: number
    startMonth: string
    cashBoxId?: number | null
    entryDate?: string
    notes?: string
  }
): HrLoanDto {
  const totalInt = toMoneyInt(input.amountEgp)
  if (totalInt <= 0) throw new Error('مبلغ السلفة يجب أن يكون أكبر من صفر')
  const count = Math.max(1, Math.floor(input.installmentCount))
  const baseInstInt = Math.floor(totalInt / count)
  const remainderInt = totalInt - baseInstInt * count
  const nowIso = new Date().toISOString()
  const entryDate = input.entryDate ?? nowIso.slice(0, 10)

  let loanId = 0
  sqlite.transaction(() => {
    const emp = sqlite
      .prepare(`SELECT id, full_name AS fullName, department FROM employees WHERE id = ? AND deleted_at IS NULL`)
      .get(input.employeeId) as { id: number; fullName: string; department: string } | undefined
    if (!emp) throw new Error('الموظف غير موجود')

    let journalEntryId: number | null = null
    if (input.cashBoxId) {
      const box = sqlite
        .prepare(`SELECT id, name, account_code AS accountCode FROM acc_cash_boxes WHERE id = ? AND is_active = 1`)
        .get(input.cashBoxId) as { id: number; name: string; accountCode: string } | undefined
      if (!box) throw new Error('الخزينة أو البنك غير موجود')

      const advAcc = getMappedAccountCode(sqlite, 'employee_advances')
      const je = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate,
        description: `صرف سلفة للموظف: ${emp.fullName}`,
        referenceType: 'hr_loan',
        referenceId: `${input.employeeId}-${input.startMonth}`,
        lines: [
          { accountCode: advAcc, debitInt: totalInt, creditInt: 0, department: emp.department },
          { accountCode: box.accountCode, debitInt: 0, creditInt: totalInt }
        ]
      })
      journalEntryId = je.entryId
      sqlite
        .prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int - ? WHERE id = ?`)
        .run(totalInt, box.id)
    }

    const res = sqlite
      .prepare(
        `INSERT INTO hr_loans (
           employee_id, amount_int, installment_count, installment_amount_int,
           remaining_int, start_month, status, cash_box_id, journal_entry_id, notes, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
      )
      .run(
        input.employeeId,
        totalInt,
        count,
        baseInstInt,
        totalInt,
        input.startMonth,
        input.cashBoxId ?? null,
        journalEntryId,
        input.notes ?? '',
        nowIso
      )
    loanId = Number(res.lastInsertRowid)

    const insInst = sqlite.prepare(
      `INSERT INTO hr_loan_installments (loan_id, employee_id, month, amount_int, status)
       VALUES (?, ?, ?, ?, 'pending')`
    )
    for (let i = 0; i < count; i++) {
      const amt = i === count - 1 ? baseInstInt + remainderInt : baseInstInt
      insInst.run(loanId, input.employeeId, addMonths(input.startMonth, i), amt)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_HR_LOAN',
      tableName: 'hr_loans',
      recordId: String(loanId),
      newValue: { ...input, totalInt, journalEntryId }
    })
  })()

  return listLoans(sqlite).find((l) => l.id === loanId)!
}

export function cancelLoan(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  loanId: number,
  reason: string
): void {
  sqlite.transaction(() => {
    const loan = sqlite
      .prepare(`SELECT * FROM hr_loans WHERE id = ?`)
      .get(loanId) as
      | {
          id: number
          amount_int: number
          status: string
          cash_box_id: number | null
          journal_entry_id: number | null
        }
      | undefined
    if (!loan) throw new Error('السلفة غير موجودة')
    if (loan.status === 'cancelled') throw new Error('السلفة ملغاة بالفعل')

    const deducted = sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM hr_loan_installments WHERE loan_id = ? AND status = 'deducted'`)
      .get(loanId) as { cnt: number }
    if (deducted.cnt > 0) {
      throw new Error('لا يمكن إلغاء سلفة تم خصم أقساط منها في مسير الرواتب')
    }

    if (loan.journal_entry_id) {
      reverseJournalEntryHardened(
        sqlite,
        actorUserId,
        actorRole,
        loan.journal_entry_id,
        new Date().toISOString().slice(0, 10),
        reason || 'إلغاء سلفة موظف'
      )
      if (loan.cash_box_id) {
        sqlite
          .prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int + ? WHERE id = ?`)
          .run(loan.amount_int, loan.cash_box_id)
      }
    }

    sqlite.prepare(`UPDATE hr_loans SET status = 'cancelled', remaining_int = 0 WHERE id = ?`).run(loanId)
    sqlite
      .prepare(`UPDATE hr_loan_installments SET status = 'cancelled' WHERE loan_id = ?`)
      .run(loanId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CANCEL_HR_LOAN',
      tableName: 'hr_loans',
      recordId: String(loanId),
      newValue: { reason }
    })
  })()
}

export function listLeaveRequests(sqlite: Database.Database, employeeId?: number): HrLeaveRequestDto[] {
  const where = employeeId ? `WHERE lr.employee_id = ?` : ''
  const params = employeeId ? [employeeId] : []
  return sqlite
    .prepare(
      `SELECT lr.id, lr.employee_id AS employeeId, e.full_name AS employeeName,
              lr.leave_type AS leaveType, lr.from_date AS fromDate, lr.to_date AS toDate,
              lr.days_count AS daysCount, lr.reason, lr.status,
              lr.approved_by AS approvedBy, lr.created_at AS createdAt
       FROM hr_leave_requests lr
       JOIN employees e ON e.id = lr.employee_id
       ${where}
       ORDER BY lr.id DESC`
    )
    .all(...params) as HrLeaveRequestDto[]
}

export function createLeaveRequest(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    employeeId: number
    leaveType: 'annual' | 'sick' | 'unpaid' | 'emergency'
    fromDate: string
    toDate: string
    daysCount: number
    reason?: string
  }
): HrLeaveRequestDto {
  if (input.daysCount <= 0) throw new Error('عدد أيام الإجازة يجب أن يكون أكبر من صفر')
  const nowIso = new Date().toISOString()
  const res = sqlite
    .prepare(
      `INSERT INTO hr_leave_requests (employee_id, leave_type, from_date, to_date, days_count, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .run(
      input.employeeId,
      input.leaveType,
      input.fromDate,
      input.toDate,
      Math.floor(input.daysCount),
      input.reason ?? '',
      nowIso
    )
  const id = Number(res.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_LEAVE_REQUEST',
    tableName: 'hr_leave_requests',
    recordId: String(id),
    newValue: input
  })
  return listLeaveRequests(sqlite).find((r) => r.id === id)!
}

export function decideLeaveRequest(
  sqlite: Database.Database,
  actorUserId: number,
  requestId: number,
  decision: 'approved' | 'rejected'
): HrLeaveRequestDto {
  sqlite.transaction(() => {
    const req = sqlite
      .prepare(`SELECT * FROM hr_leave_requests WHERE id = ?`)
      .get(requestId) as
      | {
          id: number
          employee_id: number
          leave_type: string
          days_count: number
          status: string
          from_date: string
        }
      | undefined
    if (!req) throw new Error('طلب الإجازة غير موجود')
    if (req.status !== 'pending') throw new Error('تم البت في طلب الإجازة مسبقاً')

    if (decision === 'approved' && req.leave_type === 'annual') {
      const emp = sqlite
        .prepare(`SELECT id FROM employees WHERE id = ?`)
        .get(req.employee_id) as { id: number } | undefined
      if (!emp) throw new Error('الموظف غير موجود')
      const balanceX100 = ensureOpeningBalance(sqlite, req.employee_id)
      const requiredX100 = req.days_count * 100
      if (balanceX100 < requiredX100) {
        throw new Error(`رصيد الإجازات السنوية غير كافٍ — المتاح ${Math.floor(balanceX100 / 100)} يوم`)
      }
      recordLeaveUsage(sqlite, {
        employeeId: req.employee_id,
        days: req.days_count,
        fromDate: req.from_date,
        requestId
      })
      syncEmployeeLeaveBalance(sqlite, req.employee_id)
    }

    sqlite
      .prepare(`UPDATE hr_leave_requests SET status = ?, approved_by = ? WHERE id = ?`)
      .run(decision, actorUserId, requestId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: `LEAVE_${decision.toUpperCase()}`,
      tableName: 'hr_leave_requests',
      recordId: String(requestId),
      newValue: { decision }
    })
  })()

  return listLeaveRequests(sqlite).find((r) => r.id === requestId)!
}

export function listBonusesPenalties(
  sqlite: Database.Database,
  month?: string
): HrBonusPenaltyDto[] {
  const where = month ? `WHERE bp.month = ?` : ''
  const params = month ? [month] : []
  return sqlite
    .prepare(
      `SELECT bp.id, bp.employee_id AS employeeId, e.full_name AS employeeName,
              bp.month, bp.entry_type AS entryType, bp.amount_int AS amountInt,
              bp.reason, bp.created_at AS createdAt
       FROM hr_bonuses_penalties bp
       JOIN employees e ON e.id = bp.employee_id
       ${where}
       ORDER BY bp.id DESC`
    )
    .all(...params) as HrBonusPenaltyDto[]
}

export function createBonusPenalty(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    employeeId: number
    month: string
    entryType: 'bonus' | 'penalty'
    amountEgp: number
    reason: string
  }
): HrBonusPenaltyDto {
  const amtInt = toMoneyInt(input.amountEgp)
  if (amtInt <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر')
  const nowIso = new Date().toISOString()
  const res = sqlite
    .prepare(
      `INSERT INTO hr_bonuses_penalties (employee_id, month, entry_type, amount_int, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(input.employeeId, input.month, input.entryType, amtInt, input.reason.trim(), nowIso)
  const id = Number(res.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: `CREATE_${input.entryType.toUpperCase()}`,
    tableName: 'hr_bonuses_penalties',
    recordId: String(id),
    newValue: input
  })
  return listBonusesPenalties(sqlite).find((r) => r.id === id)!
}

export function deleteBonusPenalty(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): void {
  sqlite.prepare(`DELETE FROM hr_bonuses_penalties WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_BONUS_PENALTY',
    tableName: 'hr_bonuses_penalties',
    recordId: String(id)
  })
}

export function markAllActivePresent(
  sqlite: Database.Database,
  actorUserId: number,
  workDate: string
): { insertedCount: number } {
  const nowIso = new Date().toISOString()
  let insertedCount = 0
  sqlite.transaction(() => {
    const activeEmps = sqlite
      .prepare(
        `SELECT id FROM employees WHERE deleted_at IS NULL AND status = 'active'`
      )
      .all() as Array<{ id: number }>

    const existsStmt = sqlite.prepare(
      `SELECT id FROM hr_daily_attendance WHERE employee_id = ? AND work_date = ?`
    )
    const insStmt = sqlite.prepare(
      `INSERT INTO hr_daily_attendance (
         employee_id, work_date, status, check_in, check_out,
         late_minutes, early_leave_minutes, shift_id, overtime_hours,
         deduction_amount_int, notes, created_at
       ) VALUES (?, ?, 'present', ?, ?, 0, 0, ?, 0, 0, 'تحضير جماعي', ?)`
    )

    for (const emp of activeEmps) {
      if (!existsStmt.get(emp.id, workDate)) {
        const shifts = resolveShiftsForDate(sqlite, emp.id, workDate)
        const shift = shifts[0] ?? null
        insStmt.run(
          emp.id,
          workDate,
          shift?.startTime ?? '08:00',
          shift?.endTime ?? '16:00',
          shift?.shiftId ?? null,
          nowIso
        )
        insertedCount++
      }
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'BULK_MARK_PRESENT',
      tableName: 'hr_daily_attendance',
      recordId: workDate,
      newValue: { workDate, insertedCount }
    })
  })()

  return { insertedCount }
}

export function disbursePayrollRun(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    month: string
    cashBoxId: number
    entryDate: string
    employeeIds?: number[]
  }
): { disbursedCount: number; totalDisbursedInt: number } {
  const nowIso = new Date().toISOString()
  let disbursedCount = 0
  let totalDisbursedInt = 0

  sqlite.transaction(() => {
    const box = sqlite
      .prepare(`SELECT id, name, account_code AS accountCode FROM acc_cash_boxes WHERE id = ? AND is_active = 1`)
      .get(input.cashBoxId) as { id: number; name: string; accountCode: string } | undefined
    if (!box) throw new Error('الخزينة أو البنك غير موجود')

    const runs = sqlite
      .prepare(
        `SELECT id, employee_id AS employeeId, net_pay_int AS netPayInt, disbursed_amount_int AS disbursedAmountInt
         FROM payroll_runs
         WHERE month = ? AND status = 'posted'`
      )
      .all(input.month) as Array<{
      id: number
      employeeId: number
      netPayInt: number
      disbursedAmountInt: number
    }>

    const filtered = input.employeeIds?.length
      ? runs.filter((r) => input.employeeIds!.includes(r.employeeId))
      : runs

    const toPay = filtered.filter((r) => r.netPayInt - r.disbursedAmountInt > 0)
    if (toPay.length === 0) {
      throw new Error('لا توجد رواتب مستحقة للصرف في هذه الفترة')
    }

    totalDisbursedInt = toPay.reduce((s, r) => s + (r.netPayInt - r.disbursedAmountInt), 0)
    const wagesPayAcc = getMappedAccountCode(sqlite, 'wages_payable')

    postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'system',
      entryDate: input.entryDate,
      description: `صرف رواتب شهر ${input.month} من ${box.name}`,
      referenceType: 'payroll_disbursement',
      referenceId: `${input.month}-${box.id}`,
      lines: [
        { accountCode: wagesPayAcc, debitInt: totalDisbursedInt, creditInt: 0 },
        { accountCode: box.accountCode, debitInt: 0, creditInt: totalDisbursedInt }
      ]
    })

    sqlite
      .prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int - ? WHERE id = ?`)
      .run(totalDisbursedInt, box.id)

    const upd = sqlite.prepare(
      `UPDATE payroll_runs
       SET disbursed_amount_int = net_pay_int,
           disbursed_at = ?,
           disbursement_box_id = ?,
           status = 'disbursed'
       WHERE id = ?`
    )
    for (const r of toPay) {
      upd.run(nowIso, box.id, r.id)
      disbursedCount++
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'DISBURSE_PAYROLL',
      tableName: 'payroll_runs',
      recordId: input.month,
      newValue: { month: input.month, cashBoxId: box.id, disbursedCount, totalDisbursedInt }
    })
  })()

  return { disbursedCount, totalDisbursedInt }
}

export function reversePayrollRun(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  month: string,
  reason: string
): void {
  if (!['admin', 'manager'].includes(actorRole)) {
    throw new Error('عكس مسيّر الرواتب متاح للمدير فقط')
  }
  if (!reason.trim()) {
    throw new Error('يجب إدخال سبب عكس مسيّر الرواتب')
  }

  sqlite.transaction(() => {
    const runs = sqlite
      .prepare(
        `SELECT id, status, journal_entry_id AS journalEntryId
         FROM payroll_runs
         WHERE month = ? AND status != 'reversed'`
      )
      .all(month) as Array<{ id: number; status: string; journalEntryId: number | null }>

    if (runs.length === 0) throw new Error('لا يوجد مسيّر رواتب مرحّل لهذا الشهر')
    if (runs.some((r) => r.status === 'disbursed')) {
      throw new Error('لا يمكن عكس مسيّر رواتب تم صرفه بالفعل')
    }

    const jeIds = Array.from(new Set(runs.map((r) => r.journalEntryId).filter((x): x is number => x !== null)))
    const entryDate = `${month}-28`
    for (const jeId of jeIds) {
      reverseJournalEntryHardened(sqlite, actorUserId, actorRole, jeId, entryDate, reason)
    }

    // Restore loan installments & loan remaining balance
    const deductedInsts = sqlite
      .prepare(
        `SELECT id, loan_id AS loanId, amount_int AS amountInt
         FROM hr_loan_installments
         WHERE month = ? AND status = 'deducted'`
      )
      .all(month) as Array<{ id: number; loanId: number; amountInt: number }>

    for (const inst of deductedInsts) {
      sqlite
        .prepare(`UPDATE hr_loan_installments SET status = 'pending', payroll_run_id = NULL WHERE id = ?`)
        .run(inst.id)
      sqlite
        .prepare(
          `UPDATE hr_loans
           SET remaining_int = remaining_int + ?,
               status = 'active'
           WHERE id = ?`
        )
        .run(inst.amountInt, inst.loanId)
    }

    // Unlock sewing operation logs
    sqlite
      .prepare(`UPDATE sewing_operation_logs SET payroll_locked = 0 WHERE substr(work_date, 1, 7) = ?`)
      .run(month)

    sqlite
      .prepare(`UPDATE payroll_runs SET status = 'reversed' WHERE month = ? AND status != 'reversed'`)
      .run(month)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'REVERSE_PAYROLL',
      tableName: 'payroll_runs',
      recordId: month,
      newValue: { month, reason, reversedCount: runs.length }
    })
  })()
}

export function getHrAnalytics(
  sqlite: Database.Database,
  role: UserRole,
  month: string
) {
  const showCost = canViewCostAndProfit(role)

  const empStats = sqlite
    .prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM employees WHERE deleted_at IS NULL
       GROUP BY status`
    )
    .all() as Array<{ status: string; cnt: number }>

  const totalEmployees = empStats.reduce((s, r) => s + r.cnt, 0)
  const activeEmployees = empStats.find((r) => r.status === 'active')?.cnt ?? 0

  const payrollByDeptRows = sqlite
    .prepare(
      `SELECT e.department, COALESCE(SUM(pr.net_pay_int), 0) AS netPayInt, COUNT(pr.id) AS empCount
       FROM payroll_runs pr
       JOIN employees e ON e.id = pr.employee_id
       WHERE pr.month = ? AND pr.status != 'reversed'
       GROUP BY e.department`
    )
    .all(month) as Array<{ department: string; netPayInt: number; empCount: number }>

  const payrollByDepartment = payrollByDeptRows.map((r) => ({
    department: r.department,
    empCount: r.empCount,
    netPayEgp: showCost ? fromMoneyInt(r.netPayInt).toNumber() : null
  }))

  const totalPayrollEgp = showCost
    ? payrollByDeptRows.reduce((s, r) => s + fromMoneyInt(r.netPayInt).toNumber(), 0)
    : null

  const attRows = sqlite
    .prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM hr_daily_attendance
       WHERE substr(work_date, 1, 7) = ?
       GROUP BY status`
    )
    .all(month) as Array<{ status: string; cnt: number }>

  const activeLoansRow = sqlite
    .prepare(`SELECT COALESCE(SUM(remaining_int), 0) AS remInt, COUNT(*) AS cnt FROM hr_loans WHERE status = 'active'`)
    .get() as { remInt: number; cnt: number }

  const pendingLeavesRow = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM hr_leave_requests WHERE status = 'pending'`)
    .get() as { cnt: number }

  return {
    month,
    totalEmployees,
    activeEmployees,
    totalPayrollEgp,
    payrollByDepartment,
    attendanceByStatus: attRows,
    activeLoansCount: activeLoansRow.cnt,
    activeLoansRemainingEgp: showCost ? fromMoneyInt(activeLoansRow.remInt).toNumber() : null,
    pendingLeavesCount: pendingLeavesRow.cnt
  }
}
