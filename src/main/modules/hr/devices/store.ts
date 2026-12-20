import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import type { DeviceConfig, DeviceKind, DevicePunch, DeviceUser } from './types'

export interface HrDeviceDto {
  id: number
  name: string
  kind: DeviceKind
  ip: string
  port: number
  hasPassword: boolean
  serialNo: string
  model: string
  isActive: boolean
  lastSyncAt: string | null
  lastSyncStatus: string
  notes: string
  createdAt: string
  unmatchedUsers: number
}

export interface DeviceUserDto {
  id: number
  deviceId: number
  deviceName: string
  deviceUserId: string
  deviceUserName: string
  employeeId: number | null
  employeeName: string | null
  lastSeenAt: string
}

export interface PunchDto {
  id: number
  deviceId: number | null
  deviceUserId: string
  employeeId: number | null
  employeeName: string | null
  punchAt: string
  punchKind: string
  source: string
}

export function listDevices(sqlite: Database.Database): HrDeviceDto[] {
  const rows = sqlite
    .prepare(
      `SELECT d.id, d.name, d.kind, d.ip, d.port, d.comm_password AS commPassword,
              d.serial_no AS serialNo, d.model, d.is_active AS isActive,
              d.last_sync_at AS lastSyncAt, d.last_sync_status AS lastSyncStatus,
              d.notes, d.created_at AS createdAt,
              (SELECT COUNT(*) FROM hr_device_users u
                WHERE u.device_id = d.id AND u.employee_id IS NULL) AS unmatchedUsers
       FROM hr_devices d
       ORDER BY d.id ASC`
    )
    .all() as Array<HrDeviceDto & { commPassword: string }>
  return rows.map(({ commPassword, ...rest }) => ({
    ...rest,
    isActive: Boolean(rest.isActive),
    hasPassword: commPassword !== ''
  }))
}

export function getDeviceConfig(sqlite: Database.Database, id: number): DeviceConfig {
  const row = sqlite
    .prepare(
      `SELECT id, name, kind, ip, port, comm_password AS commPassword, serial_no AS serialNo
       FROM hr_devices WHERE id = ?`
    )
    .get(id) as DeviceConfig | undefined
  if (!row) throw new Error('الجهاز غير موجود')
  return row
}

export function saveDevice(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    name: string
    kind: DeviceKind
    ip?: string
    port?: number
    commPassword?: string
    serialNo?: string
    model?: string
    isActive?: boolean
    notes?: string
  }
): HrDeviceDto {
  const name = input.name.trim()
  if (!name) throw new Error('اسم الجهاز مطلوب')
  const nowIso = new Date().toISOString()
  let id = input.id ?? 0

  sqlite.transaction(() => {
    if (input.id) {
      const current = sqlite
        .prepare(`SELECT comm_password AS commPassword FROM hr_devices WHERE id = ?`)
        .get(input.id) as { commPassword: string } | undefined
      if (!current) throw new Error('الجهاز غير موجود')
      sqlite
        .prepare(
          `UPDATE hr_devices
           SET name = ?, kind = ?, ip = ?, port = ?, comm_password = ?, serial_no = ?,
               model = ?, is_active = ?, notes = ?
           WHERE id = ?`
        )
        .run(
          name,
          input.kind,
          input.ip ?? '',
          input.port ?? 4370,
          input.commPassword ?? current.commPassword,
          input.serialNo ?? '',
          input.model ?? '',
          input.isActive === false ? 0 : 1,
          input.notes ?? '',
          input.id
        )
      id = input.id
    } else {
      const res = sqlite
        .prepare(
          `INSERT INTO hr_devices (name, kind, ip, port, comm_password, serial_no, model,
                                   is_active, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          name,
          input.kind,
          input.ip ?? '',
          input.port ?? 4370,
          input.commPassword ?? '',
          input.serialNo ?? '',
          input.model ?? '',
          input.isActive === false ? 0 : 1,
          input.notes ?? '',
          nowIso
        )
      id = Number(res.lastInsertRowid)
    }
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'UPDATE_HR_DEVICE' : 'CREATE_HR_DEVICE',
      tableName: 'hr_devices',
      recordId: String(id),
      newValue: { ...input, commPassword: undefined }
    })
  })()

  return listDevices(sqlite).find((d) => d.id === id)!
}

export function deleteDevice(sqlite: Database.Database, actorUserId: number, id: number): void {
  sqlite.transaction(() => {
    sqlite.prepare(`DELETE FROM hr_device_users WHERE device_id = ?`).run(id)
    sqlite.prepare(`DELETE FROM hr_devices WHERE id = ?`).run(id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'DELETE_HR_DEVICE',
      tableName: 'hr_devices',
      recordId: String(id)
    })
  })()
}

export function startSyncLog(sqlite: Database.Database, deviceId: number | null): number {
  const res = sqlite
    .prepare(`INSERT INTO hr_device_sync_log (device_id, started_at, status) VALUES (?, ?, 'running')`)
    .run(deviceId, new Date().toISOString())
  return Number(res.lastInsertRowid)
}

export function finishSyncLog(
  sqlite: Database.Database,
  logId: number,
  input: { status: 'ok' | 'error'; usersCount?: number; punchesNew?: number; punchesDup?: number; message?: string }
): void {
  sqlite
    .prepare(
      `UPDATE hr_device_sync_log
       SET finished_at = ?, status = ?, users_count = ?, punches_new = ?, punches_dup = ?, message = ?
       WHERE id = ?`
    )
    .run(
      new Date().toISOString(),
      input.status,
      input.usersCount ?? 0,
      input.punchesNew ?? 0,
      input.punchesDup ?? 0,
      input.message ?? '',
      logId
    )
}

/** تسجيل مستخدمين الجهاز. الربط القديم بالموظف بيفضل زي ما هو. */
export function upsertDeviceUsers(
  sqlite: Database.Database,
  deviceId: number,
  users: DeviceUser[]
): number {
  if (users.length === 0) return 0
  const nowIso = new Date().toISOString()
  const stmt = sqlite.prepare(
    `INSERT INTO hr_device_users (device_id, device_user_id, device_name, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(device_id, device_user_id) DO UPDATE SET
       device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE device_name END,
       last_seen_at = excluded.last_seen_at`
  )
  let count = 0
  sqlite.transaction(() => {
    for (const user of users) {
      const userId = user.userId.trim()
      if (!userId) continue
      stmt.run(deviceId, userId, user.name ?? '', nowIso, nowIso)
      count++
    }
  })()
  return count
}

/**
 * حفظ البصمات. المفتاح الفريد بيمنع تسجيل نفس البصمة مرتين مهما اتسحبت تاني.
 * البصمة بتتربط بالموظف من جدول ربط مستخدمي الجهاز.
 */
export function insertPunches(
  sqlite: Database.Database,
  input: {
    deviceId: number | null
    deviceSerial: string
    source: 'lan' | 'file' | 'adms'
    punches: DevicePunch[]
  }
): { inserted: number; duplicates: number; unmatched: number } {
  if (input.punches.length === 0) return { inserted: 0, duplicates: 0, unmatched: 0 }
  const nowIso = new Date().toISOString()
  const mappingStmt = sqlite.prepare(
    `SELECT employee_id AS employeeId FROM hr_device_users
     WHERE device_id = ? AND device_user_id = ?`
  )
  const stmt = sqlite.prepare(
    `INSERT OR IGNORE INTO hr_punches
       (device_id, device_serial, device_user_id, employee_id, punch_at, punch_kind,
        source, dedupe_key, raw, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )

  let inserted = 0
  let duplicates = 0
  let unmatched = 0
  const seen = new Set<string>()

  sqlite.transaction(() => {
    for (const punch of input.punches) {
      const userId = punch.userId.trim()
      if (!userId || !punch.at) continue
      const dedupeKey = `${input.deviceSerial || `dev${input.deviceId ?? 0}`}:${userId}:${punch.at}`
      if (seen.has(dedupeKey)) {
        duplicates++
        continue
      }
      seen.add(dedupeKey)
      const mapped = input.deviceId
        ? (mappingStmt.get(input.deviceId, userId) as { employeeId: number | null } | undefined)
        : undefined
      const employeeId = mapped?.employeeId ?? null
      const res = stmt.run(
        input.deviceId,
        input.deviceSerial,
        userId,
        employeeId,
        punch.at,
        punch.kind,
        input.source,
        dedupeKey,
        punch.raw ?? '',
        nowIso
      )
      if (res.changes > 0) {
        inserted++
        if (employeeId === null) unmatched++
      } else {
        duplicates++
      }
    }
  })()

  return { inserted, duplicates, unmatched }
}

export function listDeviceUsers(sqlite: Database.Database, deviceId?: number): DeviceUserDto[] {
  const where = deviceId ? 'WHERE u.device_id = ?' : ''
  return sqlite
    .prepare(
      `SELECT u.id, u.device_id AS deviceId, d.name AS deviceName, u.device_user_id AS deviceUserId,
              u.device_name AS deviceUserName, u.employee_id AS employeeId,
              e.full_name AS employeeName, u.last_seen_at AS lastSeenAt
       FROM hr_device_users u
       JOIN hr_devices d ON d.id = u.device_id
       LEFT JOIN employees e ON e.id = u.employee_id
       ${where}
       ORDER BY u.employee_id IS NOT NULL ASC, u.device_name ASC`
    )
    .all(...(deviceId ? [deviceId] : [])) as DeviceUserDto[]
}

export function mapDeviceUser(
  sqlite: Database.Database,
  actorUserId: number,
  input: { id: number; employeeId: number | null }
): void {
  sqlite.transaction(() => {
    const row = sqlite
      .prepare(`SELECT device_id AS deviceId, device_user_id AS deviceUserId FROM hr_device_users WHERE id = ?`)
      .get(input.id) as { deviceId: number; deviceUserId: string } | undefined
    if (!row) throw new Error('مستخدم الجهاز غير موجود')

    if (input.employeeId !== null) {
      const emp = sqlite
        .prepare(`SELECT id FROM employees WHERE id = ? AND deleted_at IS NULL`)
        .get(input.employeeId) as { id: number } | undefined
      if (!emp) throw new Error('الموظف غير موجود')
    }

    sqlite
      .prepare(`UPDATE hr_device_users SET employee_id = ? WHERE id = ?`)
      .run(input.employeeId, input.id)

    // البصمات القديمة غير المطبقة بتاخد نفس الربط
    sqlite
      .prepare(
        `UPDATE hr_punches SET employee_id = ?
         WHERE device_id = ? AND device_user_id = ? AND applied_attendance_id IS NULL`
      )
      .run(input.employeeId, row.deviceId, row.deviceUserId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'MAP_DEVICE_USER',
      tableName: 'hr_device_users',
      recordId: String(input.id),
      newValue: { employeeId: input.employeeId }
    })
  })()
}

function normalizeName(value: string): string {
  return value
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim()
}

/** ربط تلقائي بالاسم بالظبط بعد توحيد الحروف. بيرجع عدد اللي اتربط. */
export function autoMapDeviceUsersByName(
  sqlite: Database.Database,
  actorUserId: number,
  deviceId?: number
): number {
  const unmatched = sqlite
    .prepare(
      `SELECT id, device_name AS deviceName, device_user_id AS deviceUserId
       FROM hr_device_users
       WHERE employee_id IS NULL ${deviceId ? 'AND device_id = ?' : ''}`
    )
    .all(...(deviceId ? [deviceId] : [])) as Array<{
    id: number
    deviceName: string
    deviceUserId: string
  }>
  if (unmatched.length === 0) return 0

  const emps = sqlite
    .prepare(`SELECT id, full_name AS fullName, code FROM employees WHERE deleted_at IS NULL`)
    .all() as Array<{ id: number; fullName: string; code: string }>
  const byName = new Map<string, number[]>()
  for (const emp of emps) {
    const key = normalizeName(emp.fullName)
    if (!key) continue
    const list = byName.get(key) ?? []
    list.push(emp.id)
    byName.set(key, list)
  }
  const byCode = new Map<string, number>()
  for (const emp of emps) byCode.set(emp.code.trim(), emp.id)

  let mapped = 0
  sqlite.transaction(() => {
    for (const user of unmatched) {
      const nameKey = normalizeName(user.deviceName)
      const byNameMatches = nameKey ? (byName.get(nameKey) ?? []) : []
      const codeMatch = byCode.get(user.deviceUserId.trim())
      // الاسم لازم يكون مطابق لموظف واحد بس عشان ما نربطش غلط
      const employeeId = codeMatch ?? (byNameMatches.length === 1 ? byNameMatches[0]! : null)
      if (employeeId === null) continue
      sqlite.prepare(`UPDATE hr_device_users SET employee_id = ? WHERE id = ?`).run(employeeId, user.id)
      mapped++
    }
    if (mapped > 0) {
      writeAuditLog(sqlite, {
        userId: actorUserId,
        action: 'AUTO_MAP_DEVICE_USERS',
        tableName: 'hr_device_users',
        recordId: String(deviceId ?? 0),
        newValue: { mapped }
      })
    }
  })()
  return mapped
}

export function listPunches(
  sqlite: Database.Database,
  filter?: { employeeId?: number; from?: string; to?: string; limit?: number }
): PunchDto[] {
  const clauses: string[] = []
  const params: unknown[] = []
  if (filter?.employeeId) {
    clauses.push('p.employee_id = ?')
    params.push(filter.employeeId)
  }
  if (filter?.from) {
    clauses.push('p.punch_at >= ?')
    params.push(filter.from)
  }
  if (filter?.to) {
    clauses.push('p.punch_at <= ?')
    params.push(filter.to)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  params.push(filter?.limit ?? 200)
  return sqlite
    .prepare(
      `SELECT p.id, p.device_id AS deviceId, p.device_user_id AS deviceUserId,
              p.employee_id AS employeeId, e.full_name AS employeeName,
              p.punch_at AS punchAt, p.punch_kind AS punchKind, p.source
       FROM hr_punches p
       LEFT JOIN employees e ON e.id = p.employee_id
       ${where}
       ORDER BY p.punch_at DESC
       LIMIT ?`
    )
    .all(...params) as PunchDto[]
}
