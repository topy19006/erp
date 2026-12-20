import type Database from 'better-sqlite3'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'

/**
 * سجل صيانة ماكينات السلك سكرين (حل 23).
 *
 * الـDTF والقص عندهم سجل صيانة وتنبيه لما الماكينة تستحق صيانة، والسلك سكرين
 * مكانش فيه حاجة. هنا بنسجّل صيانة الساقية والمكبس والفانوس بتكلفتها، وبنحسب
 * كام قطعة اشتغلت من آخر صيانة — والحد اللي بعده بيطلع تنبيه بيتقرأ من
 * الإعدادات (`silk_maint_interval_pieces`)، مش رقم مزروع في الكود.
 */

export const SILK_MACHINE_TYPES = ['squeegee', 'press', 'flash_dryer', 'other'] as const
export type SilkMachineType = (typeof SILK_MACHINE_TYPES)[number]

export const SILK_MAINT_TYPES = [
  'clean',
  'lubricate',
  'blade_replace',
  'screen_repair',
  'heating_check',
  'other'
] as const
export type SilkMaintType = (typeof SILK_MAINT_TYPES)[number]

/** الاسم الافتراضي للماكينة — المستخدم يقدر يكتب اسم تاني في الخانة. */
export const SILK_MACHINE_LABELS: Record<SilkMachineType, string> = {
  squeegee: 'الساقية',
  press: 'المكبس',
  flash_dryer: 'الفانوس',
  other: 'ماكينة تانية'
}

export interface RecordSilkMaintenanceInput {
  machineType: SilkMachineType
  machineName?: string
  maintType: SilkMaintType
  maintDate: string
  costEgp: number
  notes?: string
}

export interface SilkMaintenanceRow {
  id: number
  machineType: SilkMachineType
  machineName: string
  maintType: SilkMaintType
  maintDate: string
  costInt: number
  /** عدد القطع اللي اشتغلت بين الصيانة اللي قبلها والصيانة دي. */
  piecesSinceLastInt: number
  notes: string
  createdAt: string
}

export interface SilkMaintenanceStatus {
  machineType: SilkMachineType
  machineName: string
  lastMaintDate: string | null
  /** القطع اللي اشتغلت من آخر صيانة لحد دلوقتي. */
  piecesSinceInt: number
  /** الحد من الإعدادات؛ صفر معناها إن التنبيه مقفول. */
  intervalPiecesInt: number
  due: boolean
}

function readSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const parsed = Number(row?.value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** القطع اللي اشتغلت على السلك سكرين من تاريخ معين (كل السجلات، مش أمر واحد). */
function piecesPrintedSince(sqlite: Database.Database, sinceDate: string | null): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(good_qty + defect_qty), 0) AS pieces
       FROM silk_stage_logs
       WHERE work_date >= ?`
    )
    .get(sinceDate ?? '1970-01-01') as { pieces: number }
  return row.pieces
}

function lastMaintenanceDate(
  sqlite: Database.Database,
  machineType: SilkMachineType,
  beforeId?: number
): string | null {
  const row = sqlite
    .prepare(
      `SELECT maint_date AS maintDate FROM silk_machine_maintenance
       WHERE machine_type = ? ${beforeId ? 'AND id < ?' : ''}
       ORDER BY maint_date DESC, id DESC LIMIT 1`
    )
    .get(...(beforeId ? [machineType, beforeId] : [machineType])) as
    | { maintDate: string }
    | undefined
  return row?.maintDate ?? null
}

export function recordSilkMaintenance(
  sqlite: Database.Database,
  actorUserId: number,
  input: RecordSilkMaintenanceInput
): SilkMaintenanceRow {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.maintDate)) {
    throw new Error('تاريخ الصيانة مطلوب بصيغة YYYY-MM-DD')
  }
  if (!Number.isFinite(input.costEgp) || input.costEgp < 0) {
    throw new Error('تكلفة الصيانة لا يمكن أن تكون بالسالب')
  }

  const machineName = (input.machineName ?? '').trim() || SILK_MACHINE_LABELS[input.machineType]
  const previousDate = lastMaintenanceDate(sqlite, input.machineType)
  const piecesSinceLastInt = piecesPrintedSince(sqlite, previousDate)
  const now = new Date().toISOString()
  const costInt = toMoneyInt(input.costEgp)

  const info = sqlite
    .prepare(
      `INSERT INTO silk_machine_maintenance
       (machine_type, machine_name, maint_type, maint_date, cost_int, pieces_since_last_int, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.machineType,
      machineName,
      input.maintType,
      input.maintDate,
      costInt,
      piecesSinceLastInt,
      (input.notes ?? '').trim(),
      actorUserId,
      now
    )

  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'silk_machine_maintenance',
    recordId: String(id),
    newValue: { machineType: input.machineType, maintType: input.maintType, costInt }
  })

  return {
    id,
    machineType: input.machineType,
    machineName,
    maintType: input.maintType,
    maintDate: input.maintDate,
    costInt,
    piecesSinceLastInt,
    notes: (input.notes ?? '').trim(),
    createdAt: now
  }
}

export function listSilkMaintenance(
  sqlite: Database.Database,
  filters: { machineType?: SilkMachineType; limit?: number } = {}
): SilkMaintenanceRow[] {
  const where = filters.machineType ? 'WHERE machine_type = ?' : ''
  const params = filters.machineType ? [filters.machineType] : []
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500)
  return sqlite
    .prepare(
      `SELECT id, machine_type AS machineType, machine_name AS machineName,
              maint_type AS maintType, maint_date AS maintDate, cost_int AS costInt,
              pieces_since_last_int AS piecesSinceLastInt, notes, created_at AS createdAt
       FROM silk_machine_maintenance
       ${where}
       ORDER BY maint_date DESC, id DESC
       LIMIT ${limit}`
    )
    .all(...params) as SilkMaintenanceRow[]
}

/** حالة كل ماكينة: آخر صيانة، والقطع اللي اشتغلت بعدها، وهل عدّت الحد. */
export function getSilkMaintenanceStatus(sqlite: Database.Database): SilkMaintenanceStatus[] {
  const intervalPiecesInt = Math.max(0, readSettingNum(sqlite, 'silk_maint_interval_pieces', 0))
  return SILK_MACHINE_TYPES.map((machineType) => {
    const lastMaintDate = lastMaintenanceDate(sqlite, machineType)
    const piecesSinceInt = piecesPrintedSince(sqlite, lastMaintDate)
    return {
      machineType,
      machineName: SILK_MACHINE_LABELS[machineType],
      lastMaintDate,
      piecesSinceInt,
      intervalPiecesInt,
      due: intervalPiecesInt > 0 && lastMaintDate !== null && piecesSinceInt >= intervalPiecesInt
    }
  })
}

/** إجمالي تكلفة الصيانة لكل ماكينة — بيتعرض جنب السجل. */
export interface SilkMaintenanceCostRow {
  machineType: SilkMachineType
  costInt: number
  entries: number
}

/** إجمالي تكلفة الصيانة لكل ماكينة — بيتعرض جنب السجل. */
export function getSilkMaintenanceCostByMachine(
  sqlite: Database.Database
): SilkMaintenanceCostRow[] {
  return sqlite
    .prepare(
      `SELECT machine_type AS machineType, COALESCE(SUM(cost_int), 0) AS costInt, COUNT(*) AS entries
       FROM silk_machine_maintenance
       GROUP BY machine_type`
    )
    .all() as SilkMaintenanceCostRow[]
}
