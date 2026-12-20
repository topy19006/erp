import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import {
  SCHEDULE_DEFAULTS,
  SCHEDULE_STAGES,
  buildMachineSchedule,
  scheduleDepartmentOf,
  stageDefinition,
  stagesOfDepartment,
  type MachineScheduleResult,
  type ScheduleConfig,
  type ScheduleDepartment,
  type ScheduleLane,
  type ScheduleOverride
} from '@shared/machineSchedule'

/**
 * جدولة الآلات: قراءة الأوامر والماكينات، حساب الخط الزمني، وحفظ الترتيب اليدوي.
 *
 * القاعدة اللي الشاشة كلها ماشية عليها: الجدولة أداة عرض وتخطيط بس.
 * مفيش أي كتابة على production_orders هنا، ولا أي تغيير لتواريخ التسليم،
 * ولا وعد ميعاد لأي عميل — الحساب تقدير من الكميات والمعدلات.
 */

const DEPT_LABEL: Record<ScheduleDepartment, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'DTF',
  lc: 'قص ونقش',
  sewing: 'خياطة'
}

function getSetting(sqlite: Database.Database, key: string): string | null {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    { value: string } | undefined
  return row?.value ?? null
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const parsed = Number(getSetting(sqlite, key))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function getScheduleConfig(sqlite: Database.Database): ScheduleConfig {
  const piecesPerHour: Record<string, number> = {}
  const setupMinutes: Record<string, number> = {}
  for (const stage of SCHEDULE_STAGES) {
    const rate = Number(getSetting(sqlite, `sched_rate_${stage.key}`))
    if (
      Number.isFinite(rate) &&
      rate >= 0 &&
      getSetting(sqlite, `sched_rate_${stage.key}`) !== null
    ) {
      piecesPerHour[stage.key] = rate
    }
    const setup = Number(getSetting(sqlite, `sched_setup_${stage.key}`))
    if (
      Number.isFinite(setup) &&
      setup >= 0 &&
      getSetting(sqlite, `sched_setup_${stage.key}`) !== null
    ) {
      setupMinutes[stage.key] = setup
    }
  }
  return {
    workdayStartHour: Math.min(
      23,
      Math.max(
        0,
        getSettingNum(sqlite, 'sched_workday_start_hour', SCHEDULE_DEFAULTS.workdayStartHour)
      )
    ),
    workdayMinutes: Math.min(
      1440,
      Math.max(60, getSettingNum(sqlite, 'sched_workday_minutes', SCHEDULE_DEFAULTS.workdayMinutes))
    ),
    queueAlertMinutes: getSettingNum(
      sqlite,
      'sched_queue_alert_minutes',
      SCHEDULE_DEFAULTS.queueAlertMinutes
    ),
    piecesPerHour,
    setupMinutes
  }
}

export function saveScheduleConfig(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    workdayStartHour?: number
    workdayMinutes?: number
    queueAlertMinutes?: number
    piecesPerHour?: Record<string, number>
    setupMinutes?: Record<string, number>
  }
): ScheduleConfig {
  const upsert = sqlite.prepare(
    `INSERT INTO app_settings (key, value, unit, min, max, is_example) VALUES (?, ?, '', NULL, NULL, 0)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  )
  sqlite.transaction(() => {
    if (input.workdayStartHour !== undefined) {
      const hour = Math.round(input.workdayStartHour)
      if (hour < 0 || hour > 23) throw new Error('ساعة بداية يوم العمل غير صحيحة')
      upsert.run('sched_workday_start_hour', String(hour))
    }
    if (input.workdayMinutes !== undefined) {
      const minutes = Math.round(input.workdayMinutes)
      if (minutes < 60 || minutes > 1440) throw new Error('دقائق يوم العمل لازم تكون بين ٦٠ و١٤٤٠')
      upsert.run('sched_workday_minutes', String(minutes))
    }
    if (input.queueAlertMinutes !== undefined) {
      const minutes = Math.round(input.queueAlertMinutes)
      if (minutes < 0) throw new Error('حد تنبيه الطابور غير صحيح')
      upsert.run('sched_queue_alert_minutes', String(minutes))
    }
    for (const [stageKey, rate] of Object.entries(input.piecesPerHour ?? {})) {
      if (!stageDefinition(stageKey)) throw new Error(`مرحلة غير معروفة: ${stageKey}`)
      if (!Number.isFinite(rate) || rate < 0) throw new Error(`معدل غير صحيح للمرحلة ${stageKey}`)
      upsert.run(`sched_rate_${stageKey}`, String(Math.round(rate * 100) / 100))
    }
    for (const [stageKey, minutes] of Object.entries(input.setupMinutes ?? {})) {
      if (!stageDefinition(stageKey)) throw new Error(`مرحلة غير معروفة: ${stageKey}`)
      if (!Number.isFinite(minutes) || minutes < 0)
        throw new Error(`تحضير غير صحيح للمرحلة ${stageKey}`)
      upsert.run(`sched_setup_${stageKey}`, String(Math.round(minutes)))
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'app_settings',
      recordId: 'machine_schedule',
      newValue: input
    })
  })()
  return getScheduleConfig(sqlite)
}

function readLanes(sqlite: Database.Database): ScheduleLane[] {
  const lanes: ScheduleLane[] = []
  const centers = sqlite
    .prepare(
      `SELECT id, code, name, department FROM work_centers WHERE is_active = 1 ORDER BY name`
    )
    .all() as Array<{ id: number; code: string; name: string; department: string }>
  const seen = new Set<ScheduleDepartment>()
  for (const center of centers) {
    const dept = center.department as ScheduleDepartment
    if (!(dept in DEPT_LABEL)) continue
    lanes.push({
      key: `work_center:${center.id}`,
      label: center.name,
      department: dept
    })
    seen.add(dept)
  }
  // قسم من غير ماكينة مسجّلة: بيظهر كخط واحد باسم القسم عشان الجدولة تفضل مفهومة.
  for (const dept of Object.keys(DEPT_LABEL) as ScheduleDepartment[]) {
    if (seen.has(dept)) continue
    lanes.push({ key: `dept:${dept}`, label: `قسم ${DEPT_LABEL[dept]}`, department: dept })
  }
  return lanes
}

function readOverrides(sqlite: Database.Database): ScheduleOverride[] {
  const rows = sqlite
    .prepare(
      `SELECT production_order_id AS productionOrderId, stage, lane_key AS laneKey, seq
       FROM machine_schedule_entries`
    )
    .all() as Array<{ productionOrderId: number; stage: string; laneKey: string; seq: number }>
  return rows.map((row) => ({ ...row }))
}

export interface MachineScheduleDto extends MachineScheduleResult {
  config: ScheduleConfig
  departments: Array<{
    key: ScheduleDepartment
    label: string
    stages: Array<{ key: string; label: string }>
  }>
  generatedAt: string
}

export function getMachineSchedule(
  sqlite: Database.Database,
  filters?: { department?: string; now?: string }
): MachineScheduleDto {
  const config = getScheduleConfig(sqlite)
  const lanes = readLanes(sqlite)
  const overrides = readOverrides(sqlite)

  const departmentFilter =
    filters?.department && filters.department !== 'all' ? filters.department : null
  const orderRows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, COALESCE(c.name, '') AS customerName,
              po.department, po.qty, po.start_date AS startDate, po.due_date AS dueDate,
              po.status, COALESCE(sod.priority, 'normal') AS priority
       FROM production_orders po
       LEFT JOIN customers c ON c.id = po.customer_id
       LEFT JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.deleted_at IS NULL AND po.archived_at IS NULL
         AND po.status NOT IN ('delivered', 'cancelled')`
    )
    .all() as Array<{
    id: number
    orderNumber: string
    customerName: string
    department: string
    qty: number
    startDate: string
    dueDate: string
    status: string
    priority: string
  }>

  const orders = orderRows.filter((order) =>
    departmentFilter ? scheduleDepartmentOf(order.department) === departmentFilter : true
  )
  const filteredLanes = departmentFilter
    ? lanes.filter((lane) => lane.department === departmentFilter)
    : lanes

  const result = buildMachineSchedule({
    orders,
    lanes: filteredLanes,
    overrides,
    config,
    now: filters?.now
  })

  return {
    ...result,
    config,
    departments: (Object.keys(DEPT_LABEL) as ScheduleDepartment[]).map((key) => ({
      key,
      label: DEPT_LABEL[key],
      stages: stagesOfDepartment(key).map((stage) => ({ key: stage.key, label: stage.labelAr }))
    })),
    generatedAt: new Date().toISOString()
  }
}

export interface SaveSchedulePlanEntry {
  productionOrderId: number
  stage: string
  laneKey: string
  seq: number
}

/**
 * حفظ ترتيب يدوي جديد على الماكينات.
 * بيكتب على جدول الجدولة بس (machine_schedule_entries) — مفيش أي لمس لتواريخ
 * التسليم أو حالة الأمر.
 */
export function saveSchedulePlan(
  sqlite: Database.Database,
  actorUserId: number,
  entries: SaveSchedulePlanEntry[]
): { saved: number } {
  if (entries.length === 0) return { saved: 0 }
  const upsert = sqlite.prepare(
    `INSERT INTO machine_schedule_entries
     (production_order_id, department, stage, lane_key, seq, updated_at, updated_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(production_order_id, stage) DO UPDATE SET
       department = excluded.department,
       lane_key = excluded.lane_key,
       seq = excluded.seq,
       updated_at = excluded.updated_at,
       updated_by_user_id = excluded.updated_by_user_id`
  )
  const orderDept = sqlite.prepare(`SELECT department FROM production_orders WHERE id = ?`)
  const now = new Date().toISOString()
  let saved = 0
  sqlite.transaction(() => {
    for (const entry of entries) {
      const stage = stageDefinition(entry.stage)
      if (!stage) throw new Error(`مرحلة غير معروفة: ${entry.stage}`)
      const row = orderDept.get(entry.productionOrderId) as { department: string } | undefined
      if (!row) throw new Error(`أمر التشغيل ${entry.productionOrderId} غير موجود`)
      const department = scheduleDepartmentOf(row.department)
      if (department !== stage.department) {
        throw new Error(
          `المرحلة «${stage.labelAr}» مش من مراحل قسم الأمر ${entry.productionOrderId}`
        )
      }
      upsert.run(
        entry.productionOrderId,
        department,
        stage.key,
        entry.laneKey,
        Math.round(entry.seq),
        now,
        actorUserId
      )
      saved += 1
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'machine_schedule_entries',
      recordId: 'plan',
      newValue: { entries: saved }
    })
  })()
  return { saved }
}
