import type Database from 'better-sqlite3'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import {
  computeGratuityInt,
  loadGratuitySettings,
  serviceYearsX100,
  type GratuityBreakdownLine
} from './gratuity'

export interface GratuityPreview {
  employeeId: number
  employeeName: string
  hireDate: string
  lastWorkDate: string
  serviceYearsX100: number
  serviceYears: number
  wageInt: number
  amountInt: number
  days: number
  breakdown: GratuityBreakdownLine[]
  configured: boolean
  wageBasis: 'base' | 'base_allowance'
}

function loadEmployee(
  sqlite: Database.Database,
  employeeId: number
): { id: number; fullName: string; hireDate: string; baseInt: number; allowanceInt: number } {
  const row = sqlite
    .prepare(
      `SELECT id, full_name AS fullName, hire_date AS hireDate,
              base_salary_or_rate_int AS baseInt, fixed_allowance_int AS allowanceInt
       FROM employees WHERE id = ? AND deleted_at IS NULL`
    )
    .get(employeeId) as
    | { id: number; fullName: string; hireDate: string; baseInt: number; allowanceInt: number }
    | undefined
  if (!row) throw new Error('الموظف غير موجود')
  return row
}

/** معاينة مكافأة نهاية الخدمة: مدة الخدمة × شرائح الأيام × أجر اليوم. */
export function previewGratuity(
  sqlite: Database.Database,
  input: { employeeId: number; lastWorkDate: string }
): GratuityPreview {
  const emp = loadEmployee(sqlite, input.employeeId)
  const settings = loadGratuitySettings(sqlite)
  const wageInt =
    settings.wageBasis === 'base_allowance' ? emp.baseInt + emp.allowanceInt : emp.baseInt
  const yearsX100 = serviceYearsX100(emp.hireDate, input.lastWorkDate)
  const result = computeGratuityInt({
    wageInt,
    serviceYearsX100: yearsX100,
    tiers: settings.tiers,
    monthDays: settings.monthDays
  })
  return {
    employeeId: emp.id,
    employeeName: emp.fullName,
    hireDate: emp.hireDate,
    lastWorkDate: input.lastWorkDate,
    serviceYearsX100: yearsX100,
    serviceYears: yearsX100 / 100,
    wageInt,
    amountInt: result.amountInt,
    days: result.days,
    breakdown: result.breakdown,
    configured: settings.tiers.length > 0,
    wageBasis: settings.wageBasis
  }
}

/** تسجيل محضر نهاية الخدمة بالمبلغ المحسوب، وبيتفضل مربوط بالموظف للمراجعة. */
export function saveEndOfService(
  sqlite: Database.Database,
  actorUserId: number,
  input: { employeeId: number; lastWorkDate: string; notes?: string }
): GratuityPreview & { recordId: number } {
  const preview = previewGratuity(sqlite, input)
  if (!preview.configured) {
    throw new Error('شرائح مكافأة نهاية الخدمة مش متسجلة في الإعدادات')
  }
  const res = sqlite
    .prepare(
      `INSERT INTO hr_end_of_service
         (employee_id, last_work_date, service_years_x100, wage_int, amount_int,
          breakdown_json, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.employeeId,
      input.lastWorkDate,
      preview.serviceYearsX100,
      preview.wageInt,
      preview.amountInt,
      JSON.stringify(preview.breakdown),
      input.notes ?? '',
      actorUserId,
      new Date().toISOString()
    )
  const recordId = Number(res.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'HR_END_OF_SERVICE',
    tableName: 'hr_end_of_service',
    recordId: String(recordId),
    newValue: {
      employeeId: input.employeeId,
      lastWorkDate: input.lastWorkDate,
      amountInt: preview.amountInt
    }
  })
  return { ...preview, recordId }
}

export function toWageInt(egp: number): number {
  return toMoneyInt(egp)
}
