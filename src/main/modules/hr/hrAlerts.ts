import type Database from 'better-sqlite3'

export type HrAlertType =
  | 'probation_ending'
  | 'residency_expiry'
  | 'insurance_expiry'
  | 'negative_leave'
  | 'repeated_absence'
  | 'payroll_not_posted'

export interface HrAlertDto {
  id: string
  type: HrAlertType
  severity: 'danger' | 'warning' | 'info'
  title: string
  subtitle: string
  employeeId: number | null
  days: number | null
}

function readNumber(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const raw = (row?.value ?? '').trim()
  if (raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function diffDays(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00`).getTime()
  const b = new Date(`${toIso}T00:00:00`).getTime()
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return Math.round((b - a) / 86400000)
}

/**
 * تنبيهات الموارد البشرية: مدة التجربة، انتهاء الإقامة أو التأمين، رصيد إجازات سالب،
 * غياب متكرر، ومسير رواتب لسه ما اترحّلش.
 * الحدود كلها من الإعدادات — لو الإعداد فاضي أو صفر التنبيه بيتوقف.
 */
export function listHrAlerts(sqlite: Database.Database, todayIso: string): HrAlertDto[] {
  const alerts: HrAlertDto[] = []
  const probationLead = readNumber(sqlite, 'hr_probation_alert_days', 14)
  const docLead = readNumber(sqlite, 'hr_doc_expiry_alert_days', 30)
  const absenceThreshold = readNumber(sqlite, 'hr_absence_alert_days', 3)
  const payrollDay = readNumber(sqlite, 'hr_payroll_alert_day', 5)

  const emps = sqlite
    .prepare(
      `SELECT id, code, full_name AS fullName, hire_date AS hireDate, status,
              contract_start AS contractStart, probation_days AS probationDays,
              residency_expiry AS residencyExpiry, insurance_expiry AS insuranceExpiry,
              annual_leave_balance AS leaveBalance
       FROM employees
       WHERE deleted_at IS NULL AND status != 'terminated'`
    )
    .all() as Array<{
    id: number
    code: string
    fullName: string
    hireDate: string
    status: string
    contractStart: string
    probationDays: number
    residencyExpiry: string
    insuranceExpiry: string
    leaveBalance: number
  }>

  for (const emp of emps) {
    if (emp.probationDays > 0 && probationLead > 0) {
      const start = emp.contractStart || emp.hireDate
      if (start) {
        const endDate = new Date(`${start}T00:00:00`)
        if (!Number.isNaN(endDate.getTime())) {
          endDate.setDate(endDate.getDate() + emp.probationDays)
          const endIso = endDate.toISOString().slice(0, 10)
          const remaining = diffDays(todayIso, endIso)
          if (remaining >= 0 && remaining <= probationLead) {
            alerts.push({
              id: `probation-${emp.id}`,
              type: 'probation_ending',
              severity: remaining <= 3 ? 'danger' : 'warning',
              title: emp.fullName,
              subtitle: `مدة التجربة بتنتهي بعد ${remaining} يوم`,
              employeeId: emp.id,
              days: remaining
            })
          }
        }
      }
    }

    if (docLead > 0) {
      const docs: Array<[string, string, HrAlertType]> = [
        [emp.residencyExpiry, 'انتهاء الإقامة', 'residency_expiry'],
        [emp.insuranceExpiry, 'انتهاء التأمين', 'insurance_expiry']
      ]
      for (const [dateIso, label, type] of docs) {
        if (!dateIso) continue
        const remaining = diffDays(todayIso, dateIso)
        if (remaining <= docLead) {
          alerts.push({
            id: `${type}-${emp.id}`,
            type,
            severity: remaining < 0 ? 'danger' : remaining <= 7 ? 'danger' : 'warning',
            title: emp.fullName,
            subtitle: remaining < 0 ? `${label} انتهى من ${Math.abs(remaining)} يوم` : `${label} بينتهي بعد ${remaining} يوم`,
            employeeId: emp.id,
            days: remaining
          })
        }
      }
    }

    if (emp.leaveBalance < 0) {
      alerts.push({
        id: `leave-${emp.id}`,
        type: 'negative_leave',
        severity: 'warning',
        title: emp.fullName,
        subtitle: `رصيد الإجازات سالب: ${emp.leaveBalance} يوم`,
        employeeId: emp.id,
        days: emp.leaveBalance
      })
    }
  }

  if (absenceThreshold > 0) {
    const month = todayIso.slice(0, 7)
    const rows = sqlite
      .prepare(
        `SELECT d.employee_id AS employeeId, e.full_name AS fullName,
                COALESCE(SUM(CASE WHEN d.status = 'absent' THEN 1 ELSE 0 END), 0) AS absentDays
         FROM hr_daily_attendance d
         JOIN employees e ON e.id = d.employee_id
         WHERE substr(d.work_date, 1, 7) = ? AND e.deleted_at IS NULL
         GROUP BY d.employee_id
         HAVING absentDays >= ?`
      )
      .all(month, absenceThreshold) as Array<{ employeeId: number; fullName: string; absentDays: number }>
    for (const row of rows) {
      alerts.push({
        id: `absence-${row.employeeId}-${month}`,
        type: 'repeated_absence',
        severity: 'warning',
        title: row.fullName,
        subtitle: `غياب متكرر: ${row.absentDays} يوم في الشهر`,
        employeeId: row.employeeId,
        days: row.absentDays
      })
    }
  }

  if (payrollDay > 0) {
    const dayOfMonth = Number(todayIso.slice(8, 10))
    if (dayOfMonth >= payrollDay) {
      const prevMonthDate = new Date(`${todayIso.slice(0, 7)}-01T00:00:00`)
      prevMonthDate.setMonth(prevMonthDate.getMonth() - 1)
      const prevMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`
      const posted = sqlite
        .prepare(
          `SELECT COUNT(*) AS cnt FROM payroll_runs WHERE month = ? AND status != 'reversed'`
        )
        .get(prevMonth) as { cnt: number }
      if (posted.cnt === 0) {
        alerts.push({
          id: `payroll-${prevMonth}`,
          type: 'payroll_not_posted',
          severity: 'danger',
          title: 'مسير الرواتب',
          subtitle: `مسير شهر ${prevMonth} لسه ما اترحّلش`,
          employeeId: null,
          days: null
        })
      }
    }
  }

  const order: Record<HrAlertDto['severity'], number> = { danger: 0, warning: 1, info: 2 }
  return alerts.sort((a, b) => order[a.severity] - order[b.severity])
}
