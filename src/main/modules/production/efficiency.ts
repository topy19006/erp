import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { canViewCostAndProfit } from '@shared/constants'
import { writeAuditLog } from '@main/services/audit'

/**
 * الزمن القياسي والكفاءة (حل 23 من ورقة الحلول).
 *
 * الزمن القياسي لكل مرحلة بيتحفظ في جدول مستقل (دقيقة/قطعة + دقيقة/أمر) عشان
 * يبقى قابل للتعديل من غير ما يتغيّر أي رقم في الكود. الكفاءة = الزمن القياسي
 * المتوقع للكمية المنتجة ÷ الزمن الفعلي من تذاكر الوقت × 100.
 *
 * لو مفيش زمن قياسي مسجّل للمرحلة، الكفاءة بتطلع null (مش صفر) — عشان الشاشة
 * تفرّق بين «بطيء» و«مفيش معيار».
 */

export interface LaborStandardDto {
  id: number
  department: string
  stage: string
  standardMinutesPerPieceX1000: number
  standardMinutesPerOrderX1000: number
  updatedAt: string
}

export interface LaborEfficiencyRowDto {
  employeeId: number | null
  workerName: string
  department: string
  stage: string
  pieces: number
  actualMinutes: number
  standardMinutes: number | null
  /** الكفاءة × 10000 (10000 = 100%). null لو مفيش زمن قياسي. */
  efficiencyPctX10000: number | null
  laborCostInt: number | null
}

export interface LaborEfficiencyReportDto {
  fromDate: string
  toDate: string
  rows: LaborEfficiencyRowDto[]
  totals: {
    pieces: number
    actualMinutes: number
    standardMinutes: number
    efficiencyPctX10000: number | null
  }
}

export function listLaborStandards(sqlite: Database.Database): LaborStandardDto[] {
  return sqlite
    .prepare(
      `SELECT id, department, stage,
              standard_minutes_per_piece_x1000 AS standardMinutesPerPieceX1000,
              standard_minutes_per_order_x1000 AS standardMinutesPerOrderX1000,
              updated_at AS updatedAt
       FROM labor_efficiency_targets
       ORDER BY department, stage`
    )
    .all() as LaborStandardDto[]
}

export function saveLaborStandard(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    department: string
    stage: string
    standardMinutesPerPiece: number
    standardMinutesPerOrder: number
  }
): LaborStandardDto {
  const department = input.department.trim()
  const stage = input.stage.trim()
  if (!department) throw new Error('القسم مطلوب')
  if (!stage) throw new Error('المرحلة مطلوبة')
  if (!Number.isFinite(input.standardMinutesPerPiece) || input.standardMinutesPerPiece < 0) {
    throw new Error('الزمن القياسي للقطعة لازم يكون صفر أو أكثر')
  }
  if (!Number.isFinite(input.standardMinutesPerOrder) || input.standardMinutesPerOrder < 0) {
    throw new Error('زمن التجهيز للأمر لازم يكون صفر أو أكثر')
  }
  const perPieceX1000 = Math.round(input.standardMinutesPerPiece * 1000)
  const perOrderX1000 = Math.round(input.standardMinutesPerOrder * 1000)
  const now = new Date().toISOString()

  const old = sqlite
    .prepare(
      `SELECT standard_minutes_per_piece_x1000 AS p, standard_minutes_per_order_x1000 AS o
       FROM labor_efficiency_targets WHERE department = ? AND stage = ?`
    )
    .get(department, stage) as { p: number; o: number } | undefined

  sqlite
    .prepare(
      `INSERT INTO labor_efficiency_targets
        (department, stage, standard_minutes_per_piece_x1000, standard_minutes_per_order_x1000,
         updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(department, stage) DO UPDATE SET
         standard_minutes_per_piece_x1000 = excluded.standard_minutes_per_piece_x1000,
         standard_minutes_per_order_x1000 = excluded.standard_minutes_per_order_x1000,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = excluded.updated_at`
    )
    .run(department, stage, perPieceX1000, perOrderX1000, actorUserId, now)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: old ? 'UPDATE_LABOR_STANDARD' : 'CREATE_LABOR_STANDARD',
    tableName: 'labor_efficiency_targets',
    recordId: `${department}/${stage}`,
    oldValue: old ? { perPieceX1000: old.p, perOrderX1000: old.o } : null,
    newValue: { perPieceX1000, perOrderX1000 }
  })

  const saved = listLaborStandards(sqlite).find((r) => r.department === department && r.stage === stage)
  if (!saved) throw new Error('الزمن القياسي لم يُحفظ')
  return saved
}

function standardFor(
  standards: LaborStandardDto[],
  department: string,
  stage: string
): { perPieceX1000: number; perOrderX1000: number } | null {
  const hit =
    standards.find((s) => s.department === department && s.stage === stage) ??
    standards.find((s) => s.department === department && s.stage === '*') ??
    standards.find((s) => s.department === '*' && s.stage === stage) ??
    standards.find((s) => s.department === '*' && s.stage === '*')
  return hit
    ? { perPieceX1000: hit.standardMinutesPerPieceX1000, perOrderX1000: hit.standardMinutesPerOrderX1000 }
    : null
}

/**
 * كفاءة العمالة في فترة: لكل عامل/مرحلة، الزمن الفعلي من التذاكر والزمن
 * القياسي المتوقع لنفس عدد القطع.
 */
export function getLaborEfficiencyReport(
  sqlite: Database.Database,
  role: UserRole,
  range: { fromDate: string; toDate: string }
): LaborEfficiencyReportDto {
  const showCost = canViewCostAndProfit(role)
  const standards = listLaborStandards(sqlite)
  const tickets = sqlite
    .prepare(
      `SELECT employee_id AS employeeId, worker_name AS workerName, department, stage,
              SUM(qty_int) AS pieces, SUM(minutes_int) AS actualMinutes,
              SUM(labor_cost_int) AS laborCostInt
       FROM production_time_tickets
       WHERE work_date >= ? AND work_date <= ?
       GROUP BY employee_id, worker_name, department, stage
       ORDER BY department, stage, worker_name`
    )
    .all(range.fromDate, range.toDate) as Array<{
    employeeId: number | null
    workerName: string
    department: string
    stage: string
    pieces: number
    actualMinutes: number
    laborCostInt: number
  }>

  const rows: LaborEfficiencyRowDto[] = tickets.map((t) => {
    const std = standardFor(standards, t.department, t.stage)
    const standardMinutes = std
      ? Math.round((std.perPieceX1000 * t.pieces) / 1000 + std.perOrderX1000 / 1000)
      : null
    return {
      employeeId: t.employeeId,
      workerName: t.workerName,
      department: t.department,
      stage: t.stage,
      pieces: t.pieces,
      actualMinutes: t.actualMinutes,
      standardMinutes,
      efficiencyPctX10000:
        standardMinutes !== null && t.actualMinutes > 0
          ? Math.round((standardMinutes / t.actualMinutes) * 10000)
          : null,
      laborCostInt: showCost ? t.laborCostInt : null
    }
  })

  const pieces = rows.reduce((sum, r) => sum + r.pieces, 0)
  const actualMinutes = rows.reduce((sum, r) => sum + r.actualMinutes, 0)
  const standardMinutes = rows.reduce((sum, r) => sum + (r.standardMinutes ?? 0), 0)
  return {
    fromDate: range.fromDate,
    toDate: range.toDate,
    rows,
    totals: {
      pieces,
      actualMinutes,
      standardMinutes,
      efficiencyPctX10000:
        standardMinutes > 0 && actualMinutes > 0 ? Math.round((standardMinutes / actualMinutes) * 10000) : null
    }
  }
}
