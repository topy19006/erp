import type Database from 'better-sqlite3'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { SEWING_STAGES, type SewingStage } from '@shared/constants'
import { writeAuditLog } from '@main/services/audit'

export interface EmployeeStageRateDto {
  id: number
  employeeId: number
  employeeName: string
  stage: SewingStage
  pieceRateEgp: number
}

export type WageSource = 'custom' | 'monthly' | 'full_piece' | 'stage'

export interface ResolvedStageRate {
  rateInt: number
  source: WageSource
  /** سبب التخطي بالعربي لو مفيش سعر متاح للمرحلة دي. */
  missingReason: string | null
}

const STAGE_LABELS: Record<SewingStage, string> = {
  cutting: 'قص',
  sewing: 'خياطة',
  finishing: 'تشطيب',
  ironing: 'كي',
  packing: 'تعبئة'
}

export function stageLabel(stage: string): string {
  return STAGE_LABELS[stage as SewingStage] ?? stage
}

export function listEmployeeStageRates(sqlite: Database.Database): EmployeeStageRateDto[] {
  const rows = sqlite
    .prepare(
      `SELECT r.id, r.employee_id AS employeeId, e.full_name AS employeeName, r.stage,
              r.piece_rate_int AS rateInt
       FROM employee_stage_rates r
       INNER JOIN employees e ON e.id = r.employee_id
       WHERE e.deleted_at IS NULL
       ORDER BY e.full_name, r.stage`
    )
    .all() as Array<{
    id: number
    employeeId: number
    employeeName: string
    stage: string
    rateInt: number
  }>

  return rows.map((row) => ({
    id: row.id,
    employeeId: row.employeeId,
    employeeName: row.employeeName,
    stage: row.stage as SewingStage,
    pieceRateEgp: fromMoneyInt(row.rateInt).toNumber()
  }))
}

export function saveEmployeeStageRate(
  sqlite: Database.Database,
  actorUserId: number,
  input: { employeeId: number; stage: SewingStage; pieceRateEgp: number }
): EmployeeStageRateDto {
  if (input.pieceRateEgp < 0) throw new Error('سعر القطعة لا يمكن أن يكون سالباً')
  if (!SEWING_STAGES.includes(input.stage)) throw new Error('مرحلة الإنتاج غير معروفة')

  const employee = sqlite
    .prepare(`SELECT id, full_name AS fullName FROM employees WHERE id = ? AND deleted_at IS NULL`)
    .get(input.employeeId) as { id: number; fullName: string } | undefined
  if (!employee) throw new Error('الموظف المحدد غير موجود')

  const now = new Date().toISOString()
  const rateInt = toMoneyInt(input.pieceRateEgp)
  sqlite
    .prepare(
      `INSERT INTO employee_stage_rates (employee_id, stage, piece_rate_int, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, stage) DO UPDATE SET piece_rate_int = excluded.piece_rate_int, updated_at = excluded.updated_at`
    )
    .run(input.employeeId, input.stage, rateInt, now, now)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'SAVE_EMPLOYEE_STAGE_RATE',
    tableName: 'employee_stage_rates',
    recordId: String(input.employeeId),
    newValue: { stage: input.stage, pieceRateEgp: input.pieceRateEgp }
  })

  const row = sqlite
    .prepare(
      `SELECT id, employee_id AS employeeId, stage, piece_rate_int AS rateInt
       FROM employee_stage_rates WHERE employee_id = ? AND stage = ?`
    )
    .get(input.employeeId, input.stage) as {
    id: number
    employeeId: number
    stage: string
    rateInt: number
  }

  return {
    id: row.id,
    employeeId: row.employeeId,
    employeeName: employee.fullName,
    stage: row.stage as SewingStage,
    pieceRateEgp: fromMoneyInt(row.rateInt).toNumber()
  }
}

/**
 * تحديد أجر القطعة تلقائيًا من ملف الموظف:
 * - سعر مخصص في الكشف (custom) لو اتكتب.
 * - موظف شهري → صفر (أجره في الراتب).
 * - أجر بالقطعة الكاملة (piecework) → السعر الأساسي للموظف.
 * - أجر بالمرحلة (per_stage) → سعر الموظف لهذه المرحلة من employee_stage_rates.
 */
export function resolveStageRate(
  sqlite: Database.Database,
  employeeId: number,
  stage: SewingStage,
  customRateEgp?: number | null
): ResolvedStageRate {
  if (customRateEgp !== null && customRateEgp !== undefined && customRateEgp > 0) {
    return { rateInt: toMoneyInt(customRateEgp), source: 'custom', missingReason: null }
  }

  const employee = sqlite
    .prepare(
      `SELECT id, pay_type AS payType, base_salary_or_rate_int AS rateInt, deleted_at AS deletedAt
       FROM employees WHERE id = ?`
    )
    .get(employeeId) as
    | { id: number; payType: string; rateInt: number; deletedAt: string | null }
    | undefined
  if (!employee) {
    return { rateInt: 0, source: 'stage', missingReason: 'الموظف المحدد غير موجود' }
  }
  if (employee.deletedAt) {
    return { rateInt: 0, source: 'stage', missingReason: 'الموظف المحدد غير نشط' }
  }

  if (employee.payType === 'monthly') {
    return { rateInt: 0, source: 'monthly', missingReason: null }
  }

  if (employee.payType === 'piecework') {
    if (employee.rateInt > 0) return { rateInt: employee.rateInt, source: 'full_piece', missingReason: null }
    return { rateInt: 0, source: 'full_piece', missingReason: 'سعر غير محدد للمرحلة' }
  }

  if (employee.payType === 'per_stage') {
    const row = sqlite
      .prepare(
        `SELECT piece_rate_int AS rateInt FROM employee_stage_rates WHERE employee_id = ? AND stage = ?`
      )
      .get(employeeId, stage) as { rateInt: number } | undefined
    if (row && row.rateInt > 0) return { rateInt: row.rateInt, source: 'stage', missingReason: null }
    return {
      rateInt: 0,
      source: 'stage',
      missingReason: `سعر غير محدد للمرحلة (${stageLabel(stage)})`
    }
  }

  return { rateInt: 0, source: 'stage', missingReason: `نوع أجر غير معروف: ${employee.payType}` }
}
