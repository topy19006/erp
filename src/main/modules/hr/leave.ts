import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'

/** كل الرصيد مخزّن بمقياس المئة يوم عشان الكسور تفضل دقيقة. */
export const LEAVE_DAYS_SCALE = 100

export interface LeaveSettings {
  /** أيام الإجازة السنوية في السنة — من الإعدادات، والمرجع قانون العمل ١٢ لسنة ٢٠٠٣ مادة ٤٧. */
  annualDays: number
  /** أقصى رصيد بيترحّل للسنة الجديدة. null = مفيش حد أقصى. */
  carryoverMaxX100: number | null
}

export interface LeaveLedgerDto {
  id: number
  employeeId: number
  employeeName: string
  entryType: 'accrual' | 'used' | 'adjustment' | 'carryover_expiry' | 'opening'
  entryDate: string
  year: number
  month: number
  daysX100: number
  ref: string
  notes: string
  createdAt: string
}

export function loadLeaveSettings(sqlite: Database.Database): LeaveSettings {
  const read = (key: string): string => {
    const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined
    return row?.value ?? ''
  }
  const annual = Number(read('hr_annual_leave_days'))
  const carry = read('hr_leave_carryover_max_days').trim()
  const carryNum = Number(carry)
  return {
    annualDays: Number.isFinite(annual) && annual > 0 ? annual : 21,
    carryoverMaxX100:
      carry !== '' && Number.isFinite(carryNum) && carryNum >= 0
        ? Math.round(carryNum * LEAVE_DAYS_SCALE)
        : null
  }
}

/** استحقاق الشهر = أيام السنة ÷ ١٢، بمقياس المئة يوم. */
export function monthlyAccrualX100(annualDays: number): number {
  return Math.round((annualDays * LEAVE_DAYS_SCALE) / 12)
}

export function addMonths(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-')
  const total = Number(yStr) * 12 + (Number(mStr) - 1) + offset
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  return `${y}-${String(m).padStart(2, '0')}`
}

/** أول شهر استحقاق: بداية الاستحقاق لو متسجلة، وإلا تاريخ التعيين. */
export function accrualStartMonth(hireDate: string, accrualStart: string): string {
  const source = accrualStart.trim() || hireDate.trim()
  return /^\d{4}-\d{2}/.test(source) ? source.slice(0, 7) : ''
}

export function listLeaveLedger(sqlite: Database.Database, employeeId?: number): LeaveLedgerDto[] {
  const where = employeeId ? 'WHERE l.employee_id = ?' : ''
  return sqlite
    .prepare(
      `SELECT l.id, l.employee_id AS employeeId, e.full_name AS employeeName,
              l.entry_type AS entryType, l.entry_date AS entryDate, l.year, l.month,
              l.days_x100 AS daysX100, l.ref, l.notes, l.created_at AS createdAt
       FROM hr_leave_ledger l
       JOIN employees e ON e.id = l.employee_id
       ${where}
       ORDER BY l.id DESC`
    )
    .all(...(employeeId ? [employeeId] : [])) as LeaveLedgerDto[]
}

export function getLeaveBalanceX100(sqlite: Database.Database, employeeId: number): number {
  const row = sqlite
    .prepare(`SELECT COALESCE(SUM(days_x100), 0) AS bal FROM hr_leave_ledger WHERE employee_id = ?`)
    .get(employeeId) as { bal: number }
  return row.bal
}

/** رصيد الموظف باليوم الصحيح = مجموع الدفتر مقرّب لأقرب يوم كامل. */
export function syncEmployeeLeaveBalance(sqlite: Database.Database, employeeId: number): number {
  const x100 = getLeaveBalanceX100(sqlite, employeeId)
  const whole = Math.floor(x100 / LEAVE_DAYS_SCALE)
  sqlite.prepare(`UPDATE employees SET annual_leave_balance = ? WHERE id = ?`).run(whole, employeeId)
  return whole
}

export function addLeaveEntry(
  sqlite: Database.Database,
  input: {
    employeeId: number
    entryType: LeaveLedgerDto['entryType']
    entryDate: string
    year: number
    month: number
    daysX100: number
    ref?: string
    notes?: string
  }
): boolean {
  const res = sqlite
    .prepare(
      `INSERT OR IGNORE INTO hr_leave_ledger
         (employee_id, entry_type, entry_date, year, month, days_x100, ref, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.employeeId,
      input.entryType,
      input.entryDate,
      input.year,
      input.month,
      input.daysX100,
      input.ref ?? '',
      input.notes ?? '',
      new Date().toISOString()
    )
  if (res.changes > 0) syncEmployeeLeaveBalance(sqlite, input.employeeId)
  return res.changes > 0
}

/**
 * توليد استحقاق الإجازات لكل الشهور اللي عدّت لحد الشهر المطلوب.
 * كل شهر بيتسجل مرة واحدة بس، فالتشغيل المتكرر مابيزودش الرصيد.
 */
export function runLeaveAccrual(
  sqlite: Database.Database,
  input: { throughMonth: string; actorUserId?: number }
): { inserted: number; employees: number; accruedX100: number } {
  const settings = loadLeaveSettings(sqlite)
  const perMonthX100 = monthlyAccrualX100(settings.annualDays)
  const emps = sqlite
    .prepare(
      `SELECT id, hire_date AS hireDate, leave_accrual_start AS accrualStart
       FROM employees
       WHERE deleted_at IS NULL AND status != 'terminated'`
    )
    .all() as Array<{ id: number; hireDate: string; accrualStart: string }>

  let inserted = 0
  let accruedX100 = 0
  const touched = new Set<number>()

  sqlite.transaction(() => {
    for (const emp of emps) {
      const startMonth = accrualStartMonth(emp.hireDate, emp.accrualStart)
      if (!startMonth) continue
      let month = startMonth
      let guard = 0
      while (month <= input.throughMonth && guard < 600) {
        const [yStr, mStr] = month.split('-')
        const year = Number(yStr)
        const monthNo = Number(mStr)
        const added = addLeaveEntry(sqlite, {
          employeeId: emp.id,
          entryType: 'accrual',
          entryDate: `${month}-01`,
          year,
          month: monthNo,
          daysX100: perMonthX100,
          ref: `accrual:${month}`,
          notes: 'استحقاق شهري'
        })
        if (added) {
          inserted++
          accruedX100 += perMonthX100
          touched.add(emp.id)
        }
        month = addMonths(month, 1)
        guard++
      }
    }

    for (const id of touched) syncEmployeeLeaveBalance(sqlite, id)

    if (input.actorUserId) {
      writeAuditLog(sqlite, {
        userId: input.actorUserId,
        action: 'HR_LEAVE_ACCRUAL',
        tableName: 'hr_leave_ledger',
        recordId: input.throughMonth,
        newValue: { throughMonth: input.throughMonth, inserted, accruedX100 }
      })
    }
  })()

  return { inserted, employees: touched.size, accruedX100 }
}

/**
 * ترحيل الرصيد لبداية سنة جديدة: الرصيد اللي فوق الحد الأقصى بيتشال كسطر انتهاء صلاحية.
 * لو مفيش حد أقصى متسجل، مفيش حاجة بتتشال — الرصيد بيترحّل كله.
 */
export function applyYearEndCarryover(
  sqlite: Database.Database,
  input: { year: number; actorUserId?: number }
): { trimmedX100: number; employees: number } {
  const settings = loadLeaveSettings(sqlite)
  if (settings.carryoverMaxX100 === null) return { trimmedX100: 0, employees: 0 }

  const emps = sqlite
    .prepare(`SELECT id FROM employees WHERE deleted_at IS NULL AND status != 'terminated'`)
    .all() as Array<{ id: number }>

  let trimmedX100 = 0
  let employees = 0
  sqlite.transaction(() => {
    for (const emp of emps) {
      const balance = getLeaveBalanceX100(sqlite, emp.id)
      if (balance <= settings.carryoverMaxX100!) continue
      const excess = balance - settings.carryoverMaxX100!
      const added = addLeaveEntry(sqlite, {
        employeeId: emp.id,
        entryType: 'carryover_expiry',
        entryDate: `${input.year}-01-01`,
        year: input.year,
        month: 1,
        daysX100: -excess,
        ref: `carryover:${input.year}`,
        notes: 'تصفية الرصيد الزايد عن حد الترحيل'
      })
      if (added) {
        trimmedX100 += excess
        employees++
      }
    }
    if (input.actorUserId) {
      writeAuditLog(sqlite, {
        userId: input.actorUserId,
        action: 'HR_LEAVE_CARRYOVER',
        tableName: 'hr_leave_ledger',
        recordId: String(input.year),
        newValue: { year: input.year, trimmedX100, employees }
      })
    }
  })()
  return { trimmedX100, employees }
}

/** خصم إجازة معتمدة من الدفتر بدل ما يتعدل الرصيد على طول. */
export function recordLeaveUsage(
  sqlite: Database.Database,
  input: { employeeId: number; days: number; fromDate: string; requestId: number }
): void {
  const [yStr, mStr] = input.fromDate.split('-')
  addLeaveEntry(sqlite, {
    employeeId: input.employeeId,
    entryType: 'used',
    entryDate: input.fromDate,
    year: Number(yStr) || new Date().getFullYear(),
    month: Number(mStr) || new Date().getMonth() + 1,
    daysX100: -Math.round(input.days * LEAVE_DAYS_SCALE),
    ref: `leave:${input.requestId}`,
    notes: 'إجازة سنوية معتمدة'
  })
}

/**
 * رصيد افتتاحي: أول ما الدفتر يتلمس لموظف عنده رصيد متسجل من قبل، بنسجّل الرصيد
 * ده كسطر افتتاحي عشان الدفتر يبقى هو المصدر الوحيد من غير ما نلغي الرصيد القديم.
 */
export function ensureOpeningBalance(sqlite: Database.Database, employeeId: number): number {
  const row = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM hr_leave_ledger WHERE employee_id = ?`)
    .get(employeeId) as { cnt: number }
  if (row.cnt === 0) {
    const emp = sqlite
      .prepare(`SELECT annual_leave_balance AS bal FROM employees WHERE id = ?`)
      .get(employeeId) as { bal: number } | undefined
    if (emp && emp.bal > 0) {
      addLeaveEntry(sqlite, {
        employeeId,
        entryType: 'opening',
        entryDate: new Date().toISOString().slice(0, 10),
        year: new Date().getFullYear(),
        month: new Date().getMonth() + 1,
        daysX100: Math.round(emp.bal * LEAVE_DAYS_SCALE),
        ref: 'opening',
        notes: 'رصيد افتتاحي'
      })
    }
  }
  return getLeaveBalanceX100(sqlite, employeeId)
}

/** تعديل رصيد يدوي من شاشة الموظف، بيتسجل في الدفتر عشان يفضل متتبَّع. */
export function setLeaveBalance(
  sqlite: Database.Database,
  input: { employeeId: number; targetDaysX100: number; entryDate: string; notes?: string }
): void {
  const current = ensureOpeningBalance(sqlite, input.employeeId)
  const delta = input.targetDaysX100 - current
  if (delta === 0) return
  const [yStr, mStr] = input.entryDate.split('-')
  addLeaveEntry(sqlite, {
    employeeId: input.employeeId,
    entryType: 'adjustment',
    entryDate: input.entryDate,
    year: Number(yStr) || new Date().getFullYear(),
    month: Number(mStr) || new Date().getMonth() + 1,
    daysX100: delta,
    ref: `adjust:${input.entryDate}`,
    notes: input.notes ?? 'تعديل يدوي'
  })
}
