import { readFile } from 'fs/promises'
import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import { parseAttendanceFile } from './parsers'
import {
  autoMapDeviceUsersByName,
  finishSyncLog,
  getDeviceConfig,
  insertPunches,
  startSyncLog,
  upsertDeviceUsers
} from './store'
import { ZkLanAdapter } from './zkAdapter'
import type { AttendanceDeviceAdapter } from './types'

export interface SyncResult {
  ok: boolean
  message: string
  usersCount: number
  punchesNew: number
  punchesDup: number
  unmatched: number
}

function readTimeout(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'hr_attendance_lan_timeout_sec'`)
    .get() as { value: string } | undefined
  const n = Number(row?.value)
  return Number.isFinite(n) && n > 0 ? n : 10
}

/** سحب المستخدمين والبصمات من جهاز على الشبكة. */
export async function syncDevice(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id: number
    fromDate: string
    toDate: string
    /** بيتستخدم في الاختبارات بمحاكي جهاز بدل الاتصال الحقيقي. */
    adapterFactory?: (config: ReturnType<typeof getDeviceConfig>) => AttendanceDeviceAdapter
  }
): Promise<SyncResult> {
  const config = getDeviceConfig(sqlite, input.id)
  const logId = startSyncLog(sqlite, input.id)
  const adapter = input.adapterFactory
    ? input.adapterFactory(config)
    : new ZkLanAdapter(config, readTimeout(sqlite))

  try {
    const connection = await adapter.testConnection()
    if (!connection.ok) {
      finishSyncLog(sqlite, logId, { status: 'error', message: connection.message })
      sqlite
        .prepare(`UPDATE hr_devices SET last_sync_at = ?, last_sync_status = ? WHERE id = ?`)
        .run(new Date().toISOString(), connection.message, input.id)
      return {
        ok: false,
        message: connection.message,
        usersCount: 0,
        punchesNew: 0,
        punchesDup: 0,
        unmatched: 0
      }
    }

    const users = await adapter.fetchUsers()
    const usersCount = upsertDeviceUsers(sqlite, input.id, users)
    // ربط تلقائي بالاسم المطابق لموظف واحد، والباقي بيتعرض للمستخدم يربطه
    autoMapDeviceUsersByName(sqlite, actorUserId, input.id)
    const punches = await adapter.fetchPunches(input.fromDate, input.toDate)
    const saved = insertPunches(sqlite, {
      deviceId: input.id,
      deviceSerial: config.serialNo,
      source: 'lan',
      punches
    })

    const message = `تم سحب ${saved.inserted} بصمة جديدة و${saved.duplicates} مكررة`
    finishSyncLog(sqlite, logId, {
      status: 'ok',
      usersCount,
      punchesNew: saved.inserted,
      punchesDup: saved.duplicates,
      message
    })
    sqlite
      .prepare(`UPDATE hr_devices SET last_sync_at = ?, last_sync_status = ? WHERE id = ?`)
      .run(new Date().toISOString(), message, input.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'SYNC_HR_DEVICE',
      tableName: 'hr_devices',
      recordId: String(input.id),
      newValue: { usersCount, ...saved }
    })

    return {
      ok: true,
      message,
      usersCount,
      punchesNew: saved.inserted,
      punchesDup: saved.duplicates,
      unmatched: saved.unmatched
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطأ غير معروف في قراءة الجهاز'
    finishSyncLog(sqlite, logId, { status: 'error', message })
    sqlite
      .prepare(`UPDATE hr_devices SET last_sync_at = ?, last_sync_status = ? WHERE id = ?`)
      .run(new Date().toISOString(), message, input.id)
    return { ok: false, message, usersCount: 0, punchesNew: 0, punchesDup: 0, unmatched: 0 }
  } finally {
    await adapter.close()
  }
}

export interface ImportResult {
  format: string
  usersCount: number
  punchesNew: number
  punchesDup: number
  unmatched: number
  skippedLines: number
  message: string
}

/** استيراد ملف حضور من فلاشة الجهاز. */
export async function importAttendanceFromPath(
  sqlite: Database.Database,
  actorUserId: number,
  input: { deviceId: number | null; filePath: string }
): Promise<ImportResult> {
  const content = await readFile(input.filePath, 'utf8')
  const parsed = parseAttendanceFile(content)
  if (parsed.punches.length === 0) {
    throw new Error('الملف مفيهوش بصمات مقروءة، تأكد إنه ملف حضور من الجهاز')
  }

  let deviceId = input.deviceId
  if (deviceId === null) {
    const existing = sqlite
      .prepare(`SELECT id FROM hr_devices WHERE kind = 'file' ORDER BY id ASC LIMIT 1`)
      .get() as { id: number } | undefined
    deviceId =
      existing?.id ??
      Number(
        sqlite
          .prepare(`INSERT INTO hr_devices (name, kind, created_at) VALUES ('ملف من فلاشة', 'file', ?)`)
          .run(new Date().toISOString()).lastInsertRowid
      )
  }

  const usersCount = upsertDeviceUsers(sqlite, deviceId, parsed.users)
  autoMapDeviceUsersByName(sqlite, actorUserId, deviceId)
  const serialRow = sqlite
    .prepare(`SELECT serial_no AS serialNo FROM hr_devices WHERE id = ?`)
    .get(deviceId) as { serialNo: string } | undefined
  const saved = insertPunches(sqlite, {
    deviceId,
    deviceSerial: serialRow?.serialNo || `file${deviceId}`,
    source: 'file',
    punches: parsed.punches
  })

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'IMPORT_HR_ATTENDANCE_FILE',
    tableName: 'hr_punches',
    recordId: String(deviceId),
    newValue: { ...saved, format: parsed.format }
  })

  return {
    format: parsed.format,
    usersCount,
    punchesNew: saved.inserted,
    punchesDup: saved.duplicates,
    unmatched: saved.unmatched,
    skippedLines: parsed.skippedLines,
    message: `تم استيراد ${saved.inserted} بصمة جديدة و${saved.duplicates} مكررة`
  }
}
