import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import type { BackupHealthDto, BackupLogDto, BackupProblemDto } from '@shared/contracts'
import {
  decryptFileTo,
  encryptFileTo,
  ensureBackupKey,
  getBackupKeyPath,
  isEncryptedBackupFile,
  readBackupKey
} from './backupCrypto'

export type BackupTrigger =
  | 'manual'
  | 'daily'
  | 'scheduled'
  | 'shutdown'
  | 'pre_migration'
  | 'pre_restore'

const MAX_BACKUPS_TO_KEEP = 30
export const MIN_BACKUPS_TO_KEEP = 1
export const MAX_BACKUPS_TO_KEEP_LIMIT = 365
const DEFAULT_ALERT_DAYS = 3

/**
 * عدد النسخ المحفوظة اللي المستخدم اختاره (افتراضي ٣٠). الأقدم بيتحذف بعد كل نسخة.
 * القراءة بتتم من نفس جدول الإعدادات عشان الجدول والتنظيف يفضلوا متسقين.
 */
export function getBackupRetention(sqlite: Database.Database): number {
  const raw = Number((readSetting(sqlite, 'backup_retention_count') ?? '').trim())
  if (!Number.isFinite(raw)) return MAX_BACKUPS_TO_KEEP
  const rounded = Math.round(raw)
  if (rounded < MIN_BACKUPS_TO_KEEP) return MIN_BACKUPS_TO_KEEP
  if (rounded > MAX_BACKUPS_TO_KEEP_LIMIT) return MAX_BACKUPS_TO_KEEP_LIMIT
  return rounded
}

export interface BackupOptions {
  /** يشفر النسخة لو الإعداد مفعّل أو لو الطلب ده بيطلب التشفير صريحاً. */
  encrypt?: boolean
  /** مسار مفتاح التشفير (افتراضي: مجلد بيانات البرنامج/keys/backup.key). */
  keyPath?: string
  /** مسار تاني للنسخ (فلاشة/هارد خارجي). فاضي = مفيش نسخة تانية. */
  secondaryDir?: string
}

/**
 * النسخة الاحتياطية بتتعمل قبل الترحيلات كمان (pre_migration)، وقاعدة قديمة
 * ممكن يكون جدول backup_log فيها لسه من غير أعمدة التشفير والنسخة التانية.
 * بنقرأ الأعمدة ونبني الأمر على حسب الموجود عشان النسخة تنجح في الحالتين.
 */
function backupLogColumns(sqlite: Database.Database): Set<string> {
  const cols = sqlite.prepare(`PRAGMA table_info(backup_log)`).all() as Array<{ name: string }>
  return new Set(cols.map((c) => c.name))
}

function readSetting(sqlite: Database.Database, key: string): string | null {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

/** مجلد بيانات البرنامج اللي بيتحفظ فيه مفتاح التشفير (برّه مجلد النسخ). */
export function resolveKeyBaseDir(sqlite: Database.Database, backupDir: string): string {
  const dbPath = sqlite.name
  if (dbPath && dbPath !== ':memory:') return dirname(dbPath)
  return backupDir
}

export function getBackupKeyFile(sqlite: Database.Database, backupDir: string): string {
  return getBackupKeyPath(resolveKeyBaseDir(sqlite, backupDir))
}

export function isBackupEncryptionEnabled(sqlite: Database.Database): boolean {
  return (readSetting(sqlite, 'backup_encryption_enabled') ?? '0').trim() === '1'
}

export function getSecondaryBackupDirectory(sqlite: Database.Database): string {
  return (readSetting(sqlite, 'backup_secondary_folder') ?? '').trim()
}

export function getBackupAlertDays(sqlite: Database.Database): number {
  const raw = Number(readSetting(sqlite, 'backup_alert_days') ?? DEFAULT_ALERT_DAYS)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_ALERT_DAYS
}

export function getBackupDirectory(sqlite: Database.Database, defaultBackupDir: string): string {
  const configured = (readSetting(sqlite, 'backup_folder') ?? '').trim()
  return configured.length > 0 ? configured : defaultBackupDir
}

export function verifySqliteIntegrity(filePath: string): boolean {
  const checkDb = new Database(filePath, { readonly: true })
  try {
    const row = checkDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
    return row?.integrity_check === 'ok'
  } catch {
    return false
  } finally {
    checkDb.close()
  }
}

export async function createDatabaseBackup(
  sqlite: Database.Database,
  backupDir: string,
  triggerType: BackupTrigger,
  options: BackupOptions = {}
): Promise<BackupLogDto> {
  mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const baseName = `allam-backup-${triggerType}-${stamp}`
  const tempPlainPath = join(backupDir, `${baseName}.tmp.db`)

  const wantEncryption = options.encrypt ?? isBackupEncryptionEnabled(sqlite)
  const keyPath = options.keyPath ?? getBackupKeyFile(sqlite, backupDir)
  const secondaryDir = (options.secondaryDir ?? getSecondaryBackupDirectory(sqlite)).trim()

  // 1) نسخة قاعدة بيانات كاملة في ملف مؤقت، والفحص بيتم على الملف ده قبل أي تشفير.
  await sqlite.backup(tempPlainPath)
  const integrityOk = verifySqliteIntegrity(tempPlainPath)

  let filePath: string
  let encrypted = false
  if (wantEncryption) {
    const key = ensureBackupKey(keyPath).key
    filePath = join(backupDir, `${baseName}.db.enc`)
    await encryptFileTo(tempPlainPath, filePath, key)
    encrypted = true
    if (existsSync(tempPlainPath)) unlinkSync(tempPlainPath)
  } else {
    filePath = join(backupDir, `${baseName}.db`)
    renameSync(tempPlainPath, filePath)
  }

  // 2) نسخة تانية برّه المجلد الأساسي — على فلاشة أو هارد خارجي — لو مضبوط مسار.
  let secondaryPath: string | null = null
  let secondaryOk: boolean | null = null
  if (secondaryDir.length > 0 && resolve(secondaryDir) !== resolve(backupDir)) {
    secondaryPath = join(secondaryDir, basename(filePath))
    try {
      mkdirSync(secondaryDir, { recursive: true })
      copyFileSync(filePath, secondaryPath)
      secondaryOk = true
    } catch {
      secondaryOk = false
    }
  }

  const sizeBytes = existsSync(filePath) ? statSync(filePath).size : 0
  const createdAt = new Date().toISOString()

  const columns = backupLogColumns(sqlite)
  const hasSafetyColumns =
    columns.has('encrypted') && columns.has('secondary_path') && columns.has('secondary_ok')

  const info = hasSafetyColumns
    ? sqlite
        .prepare(
          `INSERT INTO backup_log
             (file_path, trigger_type, integrity_ok, size_bytes, created_at,
              encrypted, secondary_path, secondary_ok)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          filePath,
          triggerType,
          integrityOk ? 1 : 0,
          sizeBytes,
          createdAt,
          encrypted ? 1 : 0,
          secondaryPath,
          secondaryOk === null ? null : secondaryOk ? 1 : 0
        )
    : sqlite
        .prepare(
          `INSERT INTO backup_log (file_path, trigger_type, integrity_ok, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(filePath, triggerType, integrityOk ? 1 : 0, sizeBytes, createdAt)

  pruneOldBackups(sqlite, getBackupRetention(sqlite))

  return {
    id: Number(info.lastInsertRowid),
    filePath,
    triggerType,
    integrityOk,
    sizeBytes,
    createdAt,
    encrypted,
    secondaryPath,
    secondaryOk
  }
}

export function pruneOldBackups(sqlite: Database.Database, keepCount = MAX_BACKUPS_TO_KEEP): void {
  const hasSecondary = backupLogColumns(sqlite).has('secondary_path')
  const oldRows = sqlite
    .prepare(
      `SELECT id, file_path AS filePath${hasSecondary ? ', secondary_path AS secondaryPath' : ', NULL AS secondaryPath'}
       FROM backup_log
       ORDER BY id DESC
       LIMIT -1 OFFSET ?`
    )
    .all(keepCount) as Array<{ id: number; filePath: string; secondaryPath: string | null }>

  for (const row of oldRows) {
    for (const target of [row.filePath, row.secondaryPath]) {
      if (!target) continue
      try {
        if (existsSync(target)) unlinkSync(target)
      } catch {
        // نتجاهل فشل الحذف لو الفلاشة/الهارد الخارجي مش موصول دلوقتي
      }
    }
    sqlite.prepare(`DELETE FROM backup_log WHERE id = ?`).run(row.id)
  }
}

export function listBackups(sqlite: Database.Database): BackupLogDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, file_path AS filePath, trigger_type AS triggerType,
              integrity_ok AS integrityOk, size_bytes AS sizeBytes, created_at AS createdAt,
              COALESCE(encrypted, 0) AS encrypted,
              secondary_path AS secondaryPath, secondary_ok AS secondaryOk
       FROM backup_log
       ORDER BY id DESC
       LIMIT 30`
    )
    .all() as Array<{
    id: number
    filePath: string
    triggerType: string
    integrityOk: number
    sizeBytes: number
    createdAt: string
    encrypted: number
    secondaryPath: string | null
    secondaryOk: number | null
  }>

  return rows.map((r) => ({
    ...r,
    integrityOk: Boolean(r.integrityOk),
    encrypted: Boolean(r.encrypted),
    secondaryOk: r.secondaryOk === null ? null : Boolean(r.secondaryOk)
  }))
}

export function getLastBackupTimestamp(sqlite: Database.Database): string | null {
  const row = sqlite
    .prepare(`SELECT created_at AS createdAt FROM backup_log ORDER BY id DESC LIMIT 1`)
    .get() as { createdAt: string } | undefined
  return row?.createdAt ?? null
}

/**
 * حالة النسخ الاحتياطي اللي بتغذّي التنبيهات: نسخة قديمة، نسخة فاشلة،
 * نسخة تانية مش مضبوطة أو فشلت، وتشفير مقفول.
 */
export function getBackupHealth(sqlite: Database.Database, backupDir: string): BackupHealthDto {
  const last = sqlite
    .prepare(
      `SELECT file_path AS filePath, created_at AS createdAt, integrity_ok AS integrityOk,
              COALESCE(encrypted, 0) AS encrypted, secondary_path AS secondaryPath,
              secondary_ok AS secondaryOk
       FROM backup_log ORDER BY id DESC LIMIT 1`
    )
    .get() as
    | {
        filePath: string
        createdAt: string
        integrityOk: number
        encrypted: number
        secondaryPath: string | null
        secondaryOk: number | null
      }
    | undefined

  const countRow = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM backup_log`).get() as { cnt: number }
  const secondaryRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM backup_log WHERE secondary_path IS NOT NULL AND secondary_ok = 1`
    )
    .get() as { cnt: number }

  const alertDays = getBackupAlertDays(sqlite)
  const secondaryFolder = getSecondaryBackupDirectory(sqlite)
  const encryptionEnabled = isBackupEncryptionEnabled(sqlite)
  const encryptionKeyExists = readBackupKey(getBackupKeyFile(sqlite, backupDir)) !== null

  let lastBackupAgeHours: number | null = null
  if (last?.createdAt) {
    const diffMs = Date.now() - new Date(last.createdAt).getTime()
    lastBackupAgeHours = Math.max(0, Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10)
  }

  const problems: BackupProblemDto[] = []
  if (!last) {
    problems.push({ code: 'no_backup', severity: 'danger', value: null })
  } else {
    if (last.integrityOk === 0) {
      problems.push({ code: 'last_failed', severity: 'danger', value: null })
    }
    if (lastBackupAgeHours !== null && lastBackupAgeHours >= alertDays * 24) {
      problems.push({ code: 'stale', severity: 'warning', value: alertDays })
    }
  }
  if (secondaryFolder.length === 0) {
    problems.push({ code: 'secondary_missing', severity: 'warning', value: null })
  } else if (last?.secondaryOk === 0) {
    problems.push({ code: 'secondary_failed', severity: 'danger', value: null })
  }
  if (!encryptionEnabled) {
    problems.push({ code: 'encryption_off', severity: 'info', value: null })
  }

  return {
    lastBackupAt: last?.createdAt ?? null,
    lastBackupAgeHours,
    lastBackupFilePath: last?.filePath ?? null,
    lastBackupIntegrityOk: last ? last.integrityOk === 1 : null,
    lastBackupEncrypted: last ? last.encrypted === 1 : false,
    alertDays,
    secondaryFolder,
    secondaryConfigured: secondaryFolder.length > 0,
    lastSecondaryAt: last?.secondaryOk === 1 ? last.createdAt : null,
    lastSecondaryOk: last?.secondaryOk === null || last?.secondaryOk === undefined ? null : last.secondaryOk === 1,
    secondaryCopyCount: secondaryRow.cnt,
    encryptionEnabled,
    encryptionKeyExists,
    backupCount: countRow.cnt,
    problems
  }
}

/**
 * يسترجع نسخة بعد فحص سلامتها. لو النسخة مشفّرة بيفكها في ملف مؤقت جوه مجلد النسخ،
 * بيفحصها، وبعدين بينسخها على قاعدة البيانات الحالية.
 */
export async function restoreDatabaseBackup(
  sqlite: Database.Database,
  dbPath: string,
  backupDir: string,
  backupId: number
): Promise<{ safetyBackupPath: string; restoredFrom: string }> {
  const target = sqlite
    .prepare(`SELECT file_path AS filePath FROM backup_log WHERE id = ?`)
    .get(backupId) as { filePath: string } | undefined

  if (!target || !existsSync(target.filePath)) {
    throw new Error('ملف النسخة الاحتياطية غير موجود')
  }

  let plainPath = target.filePath
  let decryptedTemp: string | null = null
  if (isEncryptedBackupFile(target.filePath)) {
    const key = readBackupKey(getBackupKeyFile(sqlite, backupDir))
    if (!key) {
      throw new Error(
        'النسخة مشفّرة ومفتاح التشفير مش موجود على الجهاز ده. رجّع ملف المفتاح (keys/backup.key) الأول.'
      )
    }
    decryptedTemp = join(backupDir, `restore-${Date.now()}.tmp.db`)
    try {
      await decryptFileTo(target.filePath, decryptedTemp, key)
    } catch {
      throw new Error('تعذر فك تشفير النسخة: المفتاح غلط أو الملف تالف')
    }
    plainPath = decryptedTemp
  }

  if (!verifySqliteIntegrity(plainPath)) {
    if (decryptedTemp && existsSync(decryptedTemp)) unlinkSync(decryptedTemp)
    throw new Error('فشل فحص سلامة ملف النسخة الاحتياطية (integrity_check)')
  }

  const safety = await createDatabaseBackup(sqlite, backupDir, 'pre_restore')
  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  sqlite.close()

  copyFileSync(plainPath, dbPath)
  // Remove stale WAL/SHM files if present
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${dbPath}${suffix}`)) {
      unlinkSync(`${dbPath}${suffix}`)
    }
  }
  if (decryptedTemp && existsSync(decryptedTemp)) unlinkSync(decryptedTemp)

  return { safetyBackupPath: safety.filePath, restoredFrom: target.filePath }
}

export function shouldRunDailyBackup(sqlite: Database.Database): boolean {
  const today = new Date().toISOString().slice(0, 10)
  const row = sqlite
    .prepare(
      `SELECT 1 FROM backup_log
       WHERE trigger_type = 'daily' AND substr(created_at, 1, 10) = ?
       LIMIT 1`
    )
    .get(today)
  return !row
}
