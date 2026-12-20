import type Database from 'better-sqlite3'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import {
  computeWorkCenterRate,
  type CostPeriod,
  type WorkCenterCostInput,
  type WorkCenterDepartment
} from '@shared/workCenterRate'

/**
 * مراكز العمل: التخزين والحساب.
 *
 * السعر مش عمود بيتكتب؛ بيتحسب من تكاليف المركز، وكل مرة السعر يتغير بيتسجل
 * في `work_center_rates` بتاريخ ومين غيّره — فلو حد سأل «السعر ده جه منين»
 * فيه إجابة بتاريخها مش رقم في الهوا.
 */

export interface WorkCenterRow {
  id: number
  code: string
  name: string
  department: WorkCenterDepartment
  monthlyDirectLaborInt: number
  monthlyDepreciationInt: number
  monthlyMaintenanceInt: number
  monthlyConsumablesInt: number
  monthlySpaceInt: number
  billableHoursPerMonth: number
  costPeriod: CostPeriod
  notes: string
  isActive: boolean
}

export interface WorkCenterDto extends WorkCenterRow {
  totalMonthlyCostEgp: number
  hourlyRateEgp: number
  hourlyRateInt: number
  formula: string
  /** آخر مرة اتسجل فيها السعر في السجل. */
  rateRecordedAt: string | null
  /** السعر المسجل قبل كده (لو موجود) — للتنبيه إن السعر اتغيّر. */
  previousHourlyRateInt: number | null
}

export interface WorkCenterSaveInput {
  id?: number
  code: string
  name: string
  department: WorkCenterDepartment
  monthlyDirectLaborEgp: number
  monthlyDepreciationEgp: number
  monthlyMaintenanceEgp: number
  monthlyConsumablesEgp: number
  monthlySpaceEgp: number
  billableHoursPerMonth: number
  costPeriod?: CostPeriod
  notes?: string
  isActive?: boolean
}

export interface WorkCenterRateHistoryRow {
  id: number
  hourlyRateEgp: number
  totalMonthlyCostEgp: number
  billableHours: number
  computedAt: string
  computedByUserId: number | null
}

function mapRow(row: Record<string, unknown>): WorkCenterRow {
  return {
    id: Number(row.id),
    code: String(row.code),
    name: String(row.name),
    department: String(row.department) as WorkCenterDepartment,
    monthlyDirectLaborInt: Number(row.monthlyDirectLaborInt ?? 0),
    monthlyDepreciationInt: Number(row.monthlyDepreciationInt ?? 0),
    monthlyMaintenanceInt: Number(row.monthlyMaintenanceInt ?? 0),
    monthlyConsumablesInt: Number(row.monthlyConsumablesInt ?? 0),
    monthlySpaceInt: Number(row.monthlySpaceInt ?? 0),
    billableHoursPerMonth: Number(row.billableHoursPerMonth ?? 0),
    costPeriod: row.costPeriod === 'annual' ? 'annual' : 'monthly',
    notes: String(row.notes ?? ''),
    isActive: Number(row.isActive ?? 1) === 1
  }
}

const SELECT_COLUMNS = `id, code, name, department,
  monthly_direct_labor_int AS monthlyDirectLaborInt,
  monthly_depreciation_int AS monthlyDepreciationInt,
  monthly_maintenance_int AS monthlyMaintenanceInt,
  monthly_consumables_int AS monthlyConsumablesInt,
  monthly_space_int AS monthlySpaceInt,
  billable_hours_per_month AS billableHoursPerMonth,
  cost_period AS costPeriod,
  notes, is_active AS isActive`

function toCostInput(row: WorkCenterRow): WorkCenterCostInput {
  return {
    monthlyDirectLaborEgp: fromMoneyInt(row.monthlyDirectLaborInt).toNumber(),
    monthlyDepreciationEgp: fromMoneyInt(row.monthlyDepreciationInt).toNumber(),
    monthlyMaintenanceEgp: fromMoneyInt(row.monthlyMaintenanceInt).toNumber(),
    monthlyConsumablesEgp: fromMoneyInt(row.monthlyConsumablesInt).toNumber(),
    monthlySpaceEgp: fromMoneyInt(row.monthlySpaceInt).toNumber(),
    billableHoursPerMonth: row.billableHoursPerMonth,
    costPeriod: row.costPeriod
  }
}

/**
 * بيسجل السعر في السجل لو اختلف عن آخر سعر مسجل، وبيرجع السعر السابق.
 * السجل هو أساس حل 29 (تاريخ الأسعار) لمراكز العمل.
 */
function recordRateIfChanged(
  sqlite: Database.Database,
  center: WorkCenterRow,
  hourlyRateInt: number,
  totalMonthlyCostInt: number,
  actorUserId: number | null
): { recordedAt: string | null; previousHourlyRateInt: number | null } {
  const last = sqlite
    .prepare(
      `SELECT id, hourly_rate_int AS rate, computed_at AS computedAt
       FROM work_center_rates WHERE work_center_id = ? ORDER BY id DESC LIMIT 1`
    )
    .get(center.id) as { id: number; rate: number; computedAt: string } | undefined

  if (last && last.rate === hourlyRateInt) {
    return { recordedAt: last.computedAt, previousHourlyRateInt: null }
  }

  const computedAt = new Date().toISOString()
  sqlite
    .prepare(
      `INSERT INTO work_center_rates
         (work_center_id, hourly_rate_int, total_monthly_cost_int, billable_hours, inputs_json, computed_at, computed_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      center.id,
      hourlyRateInt,
      totalMonthlyCostInt,
      center.billableHoursPerMonth,
      JSON.stringify({
        directLaborInt: center.monthlyDirectLaborInt,
        depreciationInt: center.monthlyDepreciationInt,
        maintenanceInt: center.monthlyMaintenanceInt,
        consumablesInt: center.monthlyConsumablesInt,
        spaceInt: center.monthlySpaceInt,
        billableHours: center.billableHoursPerMonth,
        costPeriod: center.costPeriod
      }),
      computedAt,
      actorUserId
    )

  return { recordedAt: computedAt, previousHourlyRateInt: last ? last.rate : null }
}

function decorate(
  sqlite: Database.Database,
  row: WorkCenterRow,
  lastRecord?: { recordedAt: string; rate: number; previousRate: number | null }
): WorkCenterDto {
  // مركز لسه مفيهوش تكاليف: مبنرميش خطأ في القراءة، بنعرض صفر مع تنبيه في الواجهة.
  let rate: { hourlyRateInt: number; hourlyRateEgp: number; formula: string; totalMonthlyCostEgp: number }
  try {
    const computed = computeWorkCenterRate(toCostInput(row))
    rate = {
      hourlyRateInt: computed.hourlyRateInt,
      hourlyRateEgp: computed.hourlyRateEgp,
      formula: computed.formula,
      totalMonthlyCostEgp: computed.totalMonthlyCostEgp
    }
  } catch {
    rate = {
      hourlyRateInt: 0,
      hourlyRateEgp: 0,
      formula: 'لسه مفيش تكاليف مسجلة للمركز',
      totalMonthlyCostEgp: 0
    }
  }

  const recorded = lastRecord ?? readLastRate(sqlite, row.id)
  return {
    ...row,
    ...rate,
    rateRecordedAt: recorded?.recordedAt ?? null,
    previousHourlyRateInt: recorded?.previousRate ?? null
  }
}

function readLastRate(
  sqlite: Database.Database,
  workCenterId: number
): { recordedAt: string; rate: number; previousRate: number | null } | undefined {
  const rows = sqlite
    .prepare(
      `SELECT hourly_rate_int AS rate, computed_at AS recordedAt
       FROM work_center_rates WHERE work_center_id = ? ORDER BY id DESC LIMIT 2`
    )
    .all(workCenterId) as Array<{ rate: number; recordedAt: string }>
  const latest = rows[0]
  if (!latest) return undefined
  return { rate: latest.rate, recordedAt: latest.recordedAt, previousRate: rows[1]?.rate ?? null }
}

export function listWorkCenters(sqlite: Database.Database): WorkCenterDto[] {
  const rows = sqlite
    .prepare(`SELECT ${SELECT_COLUMNS} FROM work_centers ORDER BY department, name`)
    .all() as Array<Record<string, unknown>>
  return rows.map((row) => decorate(sqlite, mapRow(row)))
}

export function saveWorkCenter(
  sqlite: Database.Database,
  actorUserId: number,
  input: WorkCenterSaveInput
): WorkCenterDto {
  const code = input.code.trim()
  const name = input.name.trim()
  if (!code) throw new Error('كود المركز مطلوب')
  if (!name) throw new Error('اسم المركز مطلوب')

  const costs: WorkCenterCostInput = {
    monthlyDirectLaborEgp: input.monthlyDirectLaborEgp,
    monthlyDepreciationEgp: input.monthlyDepreciationEgp,
    monthlyMaintenanceEgp: input.monthlyMaintenanceEgp,
    monthlyConsumablesEgp: input.monthlyConsumablesEgp,
    monthlySpaceEgp: input.monthlySpaceEgp,
    billableHoursPerMonth: input.billableHoursPerMonth,
    costPeriod: input.costPeriod === 'annual' ? 'annual' : 'monthly'
  }
  // الحساب بيتم هنا قبل أي كتابة: لو المدخلات مستحيلة، مفيش صف بيتحفظ.
  const computed = computeWorkCenterRate(costs)

  const ints = {
    labor: toMoneyInt(input.monthlyDirectLaborEgp),
    depreciation: toMoneyInt(input.monthlyDepreciationEgp),
    maintenance: toMoneyInt(input.monthlyMaintenanceEgp),
    consumables: toMoneyInt(input.monthlyConsumablesEgp),
    space: toMoneyInt(input.monthlySpaceEgp)
  }

  const tx = sqlite.transaction(() => {
    let id = input.id
    if (id) {
      const exists = sqlite.prepare(`SELECT id FROM work_centers WHERE id = ?`).get(id)
      if (!exists) throw new Error('مركز العمل غير موجود')
      sqlite
        .prepare(
          `UPDATE work_centers SET code = ?, name = ?, department = ?,
             monthly_direct_labor_int = ?, monthly_depreciation_int = ?, monthly_maintenance_int = ?,
             monthly_consumables_int = ?, monthly_space_int = ?, billable_hours_per_month = ?,
             cost_period = ?, notes = ?, is_active = ?
           WHERE id = ?`
        )
        .run(
          code,
          name,
          input.department,
          ints.labor,
          ints.depreciation,
          ints.maintenance,
          ints.consumables,
          ints.space,
          input.billableHoursPerMonth,
          costs.costPeriod ?? 'monthly',
          input.notes ?? '',
          input.isActive === false ? 0 : 1,
          id
        )
    } else {
      const dup = sqlite.prepare(`SELECT id FROM work_centers WHERE code = ?`).get(code)
      if (dup) throw new Error('كود المركز مستخدم بالفعل')
      const res = sqlite
        .prepare(
          `INSERT INTO work_centers
             (code, name, department, monthly_direct_labor_int, monthly_depreciation_int,
              monthly_maintenance_int, monthly_consumables_int, monthly_space_int,
              billable_hours_per_month, cost_period, notes, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          code,
          name,
          input.department,
          ints.labor,
          ints.depreciation,
          ints.maintenance,
          ints.consumables,
          ints.space,
          input.billableHoursPerMonth,
          costs.costPeriod ?? 'monthly',
          input.notes ?? '',
          input.isActive === false ? 0 : 1,
          new Date().toISOString()
        )
      id = Number(res.lastInsertRowid)
    }

    const saved = sqlite
      .prepare(`SELECT ${SELECT_COLUMNS} FROM work_centers WHERE id = ?`)
      .get(id) as Record<string, unknown>
    const row = mapRow(saved)
    const recorded = recordRateIfChanged(
      sqlite,
      row,
      computed.hourlyRateInt,
      toMoneyInt(computed.totalMonthlyCostEgp),
      actorUserId
    )
    return { row, recorded }
  })

  const { row, recorded } = tx()
  return decorate(sqlite, row, {
    recordedAt: recorded.recordedAt ?? '',
    rate: computed.hourlyRateInt,
    previousRate: recorded.previousHourlyRateInt
  })
}

export function listWorkCenterRateHistory(
  sqlite: Database.Database,
  workCenterId: number
): WorkCenterRateHistoryRow[] {
  const rows = sqlite
    .prepare(
      `SELECT id, hourly_rate_int AS hourlyRateInt, total_monthly_cost_int AS totalCostInt,
              billable_hours AS billableHours, computed_at AS computedAt,
              computed_by_user_id AS computedByUserId
       FROM work_center_rates WHERE work_center_id = ? ORDER BY id DESC LIMIT 100`
    )
    .all(workCenterId) as Array<{
    id: number
    hourlyRateInt: number
    totalCostInt: number
    billableHours: number
    computedAt: string
    computedByUserId: number | null
  }>
  return rows.map((r) => ({
    id: r.id,
    hourlyRateEgp: fromMoneyInt(r.hourlyRateInt).toNumber(),
    totalMonthlyCostEgp: fromMoneyInt(r.totalCostInt).toNumber(),
    billableHours: r.billableHours,
    computedAt: r.computedAt,
    computedByUserId: r.computedByUserId
  }))
}

/** سعر الساعة الحالي لمركز، أو null لو المركز مش موجود/لسه من غير تكاليف. */
export function getWorkCenterHourlyRate(
  sqlite: Database.Database,
  workCenterId: number
): number | null {
  const row = sqlite
    .prepare(`SELECT ${SELECT_COLUMNS} FROM work_centers WHERE id = ?`)
    .get(workCenterId) as Record<string, unknown> | undefined
  if (!row) return null
  try {
    return computeWorkCenterRate(toCostInput(mapRow(row))).hourlyRateEgp
  } catch {
    return null
  }
}
