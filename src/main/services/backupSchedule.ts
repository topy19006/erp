import type Database from 'better-sqlite3'
import { existsSync, mkdirSync, rmSync, statfsSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { isAbsolute, join, resolve } from 'path'
import type {
  BackupDestinationKind,
  BackupDestinationTestDto,
  BackupFrequency,
  BackupLogDto,
  BackupScheduleDto,
  BackupScheduleInput
} from '@shared/contracts'
import { createDatabaseBackup, getBackupDirectory, getLastBackupTimestamp } from './backup'

/**
 * النسخ الاحتياطي المجدول (مهمة ٢٤).
 *
 * الجدول محفوظ في app_settings وبينفَّذ من العملية الرئيسية:
 *  - عند الإقلاع (لو الميعاد فات والبرنامج كان مقفول).
 *  - وبعد كده كل دقيقة طول ما البرنامج شغال، عشان جهاز بيسيب البرنامج مفتوح
 *    يوم كامل ما يفوّتش نسخته.
 *
 * النسخة نفسها بتتعمل بـ SQLite backup API جوه services/backup.ts (مش نسخ ملف)،
 * والاحتفاظ بالعدد وحذف الأقدم بيتنفّذ بعد كل نسخة.
 */

export const BACKUP_FREQUENCIES: readonly BackupFrequency[] = ['hourly', 'daily', 'weekly']
export const BACKUP_DESTINATION_KINDS: readonly BackupDestinationKind[] = [
  'local',
  'network',
  'google_drive'
]

export const MIN_RETENTION_COUNT = 5
export const MAX_RETENTION_COUNT = 365
export const DEFAULT_RETENTION_COUNT = 30
const DEFAULT_TIME_OF_DAY = '23:00'
const HOURLY_MS = 60 * 60 * 1000
const CHECK_INTERVAL_MS = 60 * 1000
const FIRST_CHECK_DELAY_MS = 15 * 1000

const KEY_ENABLED = 'backup_schedule_enabled'
const KEY_FREQUENCY = 'backup_schedule_frequency'
const KEY_TIME = 'backup_schedule_time'
const KEY_WEEKDAY = 'backup_schedule_weekday'
const KEY_RETENTION = 'backup_retention_count'
const KEY_KIND = 'backup_destination_kind'
const KEY_FOLDER = 'backup_folder'

export interface BackupScheduleConfig {
  enabled: boolean
  frequency: BackupFrequency
  /** HH:MM بتوقيت الجهاز. */
  timeOfDay: string
  /** 0 = الأحد … 6 = السبت (تُستخدم مع weekly). */
  weekday: number
  retentionCount: number
  destinationKind: BackupDestinationKind
  destinationFolder: string
}

export const DEFAULT_BACKUP_SCHEDULE: Omit<BackupScheduleConfig, 'destinationFolder'> = {
  enabled: true,
  frequency: 'daily',
  timeOfDay: DEFAULT_TIME_OF_DAY,
  weekday: 0,
  retentionCount: DEFAULT_RETENTION_COUNT,
  destinationKind: 'local'
}

function readSetting(sqlite: Database.Database, key: string): string | null {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

/** كتابة إعداد حتى لو مش موجود في البذرة (مايحتاجش تعديل seed). */
export function writeBackupSetting(
  sqlite: Database.Database,
  key: string,
  value: string
): void {
  sqlite
    .prepare(
      `INSERT INTO app_settings (key, value, unit, min, max, is_example)
       VALUES (?, ?, '', NULL, NULL, 0)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value)
}

export function parseTimeOfDay(value: string | null): { hours: number; minutes: number } {
  const match = (value ?? '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/)
  if (!match) {
    const [h, m] = DEFAULT_TIME_OF_DAY.split(':')
    return { hours: Number(h), minutes: Number(m) }
  }
  return { hours: Number(match[1]), minutes: Number(match[2]) }
}

export function formatTimeOfDay(hours: number, minutes: number): string {
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function normalizeFrequency(raw: string | null): BackupFrequency {
  const value = (raw ?? '').trim() as BackupFrequency
  return BACKUP_FREQUENCIES.includes(value) ? value : DEFAULT_BACKUP_SCHEDULE.frequency
}

function looksLikeNetworkPath(folder: string): boolean {
  return folder.startsWith('\\\\') || folder.startsWith('//')
}

function normalizeKind(raw: string | null, folder: string): BackupDestinationKind {
  const value = (raw ?? '').trim() as BackupDestinationKind
  if (BACKUP_DESTINATION_KINDS.includes(value)) return value
  // مسار شبكة (\\server\share) بيتعامل كمسار شبكة حتى لو النوع مش محفوظ.
  return looksLikeNetworkPath(folder) ? 'network' : 'local'
}

function normalizeRetention(raw: string | null): number {
  const parsed = Number((raw ?? '').trim())
  if (!Number.isFinite(parsed)) return DEFAULT_RETENTION_COUNT
  const rounded = Math.round(parsed)
  if (rounded < MIN_RETENTION_COUNT) return MIN_RETENTION_COUNT
  if (rounded > MAX_RETENTION_COUNT) return MAX_RETENTION_COUNT
  return rounded
}

export function readBackupSchedule(
  sqlite: Database.Database,
  defaultBackupDir: string
): BackupScheduleConfig {
  const folder =
    (readSetting(sqlite, KEY_FOLDER) ?? '').trim() || getBackupDirectory(sqlite, defaultBackupDir)
  const weekdayRaw = Number((readSetting(sqlite, KEY_WEEKDAY) ?? '0').trim())
  const weekday =
    Number.isInteger(weekdayRaw) && weekdayRaw >= 0 && weekdayRaw <= 6 ? weekdayRaw : 0

  return {
    enabled: (readSetting(sqlite, KEY_ENABLED) ?? '1').trim() !== '0',
    frequency: normalizeFrequency(readSetting(sqlite, KEY_FREQUENCY)),
    timeOfDay: formatTimeOfDay(
      parseTimeOfDay(readSetting(sqlite, KEY_TIME)).hours,
      parseTimeOfDay(readSetting(sqlite, KEY_TIME)).minutes
    ),
    weekday,
    retentionCount: normalizeRetention(readSetting(sqlite, KEY_RETENTION)),
    destinationKind: normalizeKind(readSetting(sqlite, KEY_KIND), folder),
    destinationFolder: folder
  }
}

/** أول ميعاد للنسخة بعد لحظة معيّنة (بالحساب المحلي، فالتوقيت الصيفي بيتظبط لوحده). */
export function nextSlotAfter(config: BackupScheduleConfig, after: Date): Date {
  if (config.frequency === 'hourly') return new Date(after.getTime() + HOURLY_MS)

  const { hours, minutes } = parseTimeOfDay(config.timeOfDay)
  for (let offset = 0; offset <= 8; offset++) {
    const day = new Date(after.getTime())
    day.setDate(day.getDate() + offset)
    if (config.frequency === 'weekly' && day.getDay() !== config.weekday) continue
    const slot = new Date(day.getTime())
    slot.setHours(hours, minutes, 0, 0)
    if (slot.getTime() > after.getTime()) return slot
  }
  // احتياطي: مش المفروض نوصل هنا، لكن ما نرجّعش تاريخ في الماضي.
  return new Date(after.getTime() + 7 * 24 * HOURLY_MS)
}

export function isBackupDue(
  config: BackupScheduleConfig,
  lastRunAt: Date | null,
  now: Date
): boolean {
  if (!config.enabled) return false
  if (!lastRunAt || Number.isNaN(lastRunAt.getTime())) return true
  return nextSlotAfter(config, lastRunAt).getTime() <= now.getTime()
}

export function nextBackupRunAt(
  config: BackupScheduleConfig,
  lastRunAt: Date | null,
  now: Date
): Date | null {
  if (!config.enabled) return null
  if (!lastRunAt || Number.isNaN(lastRunAt.getTime())) return now
  const slot = nextSlotAfter(config, lastRunAt)
  return slot.getTime() <= now.getTime() ? now : slot
}

function countBackups(sqlite: Database.Database): number {
  const row = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM backup_log`).get() as { cnt: number }
  return row.cnt
}

export function backupScheduleDto(
  sqlite: Database.Database,
  defaultBackupDir: string,
  now: Date = new Date()
): BackupScheduleDto {
  const config = readBackupSchedule(sqlite, defaultBackupDir)
  const lastBackupAt = getLastBackupTimestamp(sqlite)
  const lastRunAt = lastBackupAt ? new Date(lastBackupAt) : null
  const next = nextBackupRunAt(config, lastRunAt, now)

  return {
    ...config,
    nextRunAt: next ? next.toISOString() : null,
    lastBackupAt,
    backupCount: countBackups(sqlite),
    destinationReady: isFolderWritable(config.destinationFolder)
  }
}

export function isFolderWritable(folder: string): boolean {
  const target = folder.trim()
  if (!target) return false
  try {
    if (!existsSync(target)) return false
    if (!statSync(target).isDirectory()) return false
    const probe = join(target, `.allam-write-probe-${process.pid}.tmp`)
    writeFileSync(probe, 'probe')
    rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

/**
 * فحص مسار النسخ قبل ما نحفظه: ينشئ المجلد لو مش موجود، يكتب ملف تجربة،
 * ويقرأ المساحة الفاضية (عشان ننبّه بدري لو المكان هيخلص).
 */
export function testBackupDestination(folder: string): BackupDestinationTestDto {
  const target = folder.trim()
  if (target.length === 0) {
    return {
      ok: false,
      folder: '',
      writable: false,
      freeBytes: null,
      totalBytes: null,
      error: 'من فضلك اختر مجلد النسخ الاحتياطي الأول'
    }
  }

  const absolute = isAbsolute(target) || looksLikeNetworkPath(target)
  if (!absolute) {
    return {
      ok: false,
      folder: target,
      writable: false,
      freeBytes: null,
      totalBytes: null,
      error: 'لازم مسار كامل (مثال: D:\\Backups أو \\\\SERVER\\Share\\Backups)'
    }
  }

  try {
    mkdirSync(target, { recursive: true })
  } catch {
    return {
      ok: false,
      folder: target,
      writable: false,
      freeBytes: null,
      totalBytes: null,
      error: 'تعذر إنشاء المجلد أو الوصول لمسار الشبكة — اتأكد إن المسار متاح ومتصل'
    }
  }

  if (!isFolderWritable(target)) {
    return {
      ok: false,
      folder: target,
      writable: false,
      freeBytes: null,
      totalBytes: null,
      error: 'المجلد موجود لكن الكتابة فيه مرفوضة — راجع صلاحيات المجلد'
    }
  }

  let freeBytes: number | null = null
  let totalBytes: number | null = null
  try {
    const stats = statfsSync(target)
    freeBytes = Number(stats.bavail) * Number(stats.bsize)
    totalBytes = Number(stats.blocks) * Number(stats.bsize)
  } catch {
    // مسارات الشبكة ممكن ما تدعمش statfs — مش خطأ، بس من غير مساحة معروفة.
  }

  return {
    ok: true,
    folder: resolve(target),
    writable: true,
    freeBytes,
    totalBytes,
    error: null
  }
}

/**
 * مجلدات Google Drive المتاحة على الجهاز.
 *
 * البرنامج أوفلاين ومفيش اتصال مباشر بـGoogle Drive API، فالمسار هو مجلد
 * Google Drive for desktop المتزامن: النسخة بتتكتب محلياً والتطبيق بتاع جوجل
 * بيرفعها. لو مفيش مجلد مثبّت بنرجّع قائمة فاضية والواجهة تقول للمستخدم يثبّته.
 */
export function detectGoogleDriveFolders(): string[] {
  const home = homedir()
  const candidates = [
    join(home, 'Google Drive'),
    join(home, 'Google Drive', 'My Drive'),
    join(home, 'My Drive'),
    join(home, 'GoogleDrive'),
    join(home, 'Google Drive File Stream', 'My Drive')
  ]

  if (process.platform === 'win32') {
    const env = process.env
    if (env.GoogleDrive) candidates.push(env.GoogleDrive)
    if (env.USERPROFILE) {
      candidates.push(
        join(env.USERPROFILE, 'Google Drive'),
        join(env.USERPROFILE, 'Google Drive', 'My Drive')
      )
    }
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      candidates.push(`${letter}:\\My Drive`, `${letter}:\\Google Drive`)
    }
  }

  const found: string[] = []
  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue
      if (!statSync(candidate).isDirectory()) continue
      const resolved = resolve(candidate)
      if (!found.includes(resolved)) found.push(resolved)
    } catch {
      // مسار مش متاح — نتخطاه
    }
  }
  return found
}

/** التحقق من مدخلات الجدول قبل الحفظ. */
export function validateScheduleInput(input: BackupScheduleInput): BackupScheduleInput {
  if (!BACKUP_FREQUENCIES.includes(input.frequency)) {
    throw new Error('تكرار النسخ الاحتياطي غير معروف')
  }
  if (!BACKUP_DESTINATION_KINDS.includes(input.destinationKind)) {
    throw new Error('مكان النسخ الاحتياطي غير معروف')
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.timeOfDay)) {
    throw new Error('وقت النسخة لازم يكون بصيغة HH:MM (مثال 23:00)')
  }
  if (
    !Number.isInteger(input.retentionCount) ||
    input.retentionCount < MIN_RETENTION_COUNT ||
    input.retentionCount > MAX_RETENTION_COUNT
  ) {
    throw new Error(
      `عدد النسخ المحفوظة لازم يكون بين ${MIN_RETENTION_COUNT} و${MAX_RETENTION_COUNT}`
    )
  }
  if (!Number.isInteger(input.weekday) || input.weekday < 0 || input.weekday > 6) {
    throw new Error('يوم الأسبوع غير صحيح')
  }
  const folder = input.destinationFolder.trim()
  if (folder.length === 0) {
    throw new Error('من فضلك اختر مجلد النسخ الاحتياطي')
  }
  if (!isAbsolute(folder) && !looksLikeNetworkPath(folder)) {
    throw new Error('مسار النسخ لازم يكون مسار كامل')
  }
  return { ...input, destinationFolder: folder }
}

export function saveBackupSchedule(
  sqlite: Database.Database,
  input: BackupScheduleInput
): void {
  const clean = validateScheduleInput(input)
  const destination = testBackupDestination(clean.destinationFolder)
  if (!destination.ok) {
    throw new Error(destination.error ?? 'مسار النسخ الاحتياطي غير صالح')
  }

  const apply = sqlite.transaction(() => {
    writeBackupSetting(sqlite, KEY_ENABLED, clean.enabled ? '1' : '0')
    writeBackupSetting(sqlite, KEY_FREQUENCY, clean.frequency)
    writeBackupSetting(sqlite, KEY_TIME, clean.timeOfDay)
    writeBackupSetting(sqlite, KEY_WEEKDAY, String(clean.weekday))
    writeBackupSetting(sqlite, KEY_RETENTION, String(clean.retentionCount))
    writeBackupSetting(sqlite, KEY_KIND, clean.destinationKind)
    writeBackupSetting(sqlite, KEY_FOLDER, clean.destinationFolder)
  })
  apply()
}

/**
 * بينفّذ النسخة لو الميعاد جه. بيرجّع السجل لو اتعملت نسخة، وnull لو لسه بدري.
 * النسخة بتتم على المسار المضبوط، ولو المسار مش متاح بترجع قاعدة البرنامج
 * الافتراضية (نسخة محلية أحسن من مفيش نسخة).
 */
export async function runScheduledBackupIfDue(
  sqlite: Database.Database,
  defaultBackupDir: string,
  now: Date = new Date()
): Promise<BackupLogDto | null> {
  const config = readBackupSchedule(sqlite, defaultBackupDir)
  const lastBackupAt = getLastBackupTimestamp(sqlite)
  const lastRunAt = lastBackupAt ? new Date(lastBackupAt) : null
  if (!isBackupDue(config, lastRunAt, now)) return null

  const preferred = config.destinationFolder
  const destination = preferred && isFolderWritable(preferred) ? preferred : defaultBackupDir
  return createDatabaseBackup(sqlite, destination, 'scheduled')
}

export interface BackupSchedulerOptions {
  sqlite: Database.Database
  defaultBackupDir: string
  /** للاختبارات: تقصير المدة أو تثبيت الساعة. */
  checkIntervalMs?: number
  now?: () => Date
  onRun?: (entry: BackupLogDto) => void
  onError?: (error: unknown) => void
}

export interface BackupSchedulerHandle {
  stop: () => void
  checkNow: () => Promise<BackupLogDto | null>
}

/**
 * مشغّل الجدول: فحص أول بعد ١٥ ثانية (بعد ما البرنامج يستقر) وبعدها كل دقيقة.
 * نسخة واحدة في المرة الواحدة — لو النسخة طويلة، الفحص اللي بعدها بيلاقي
 * التشغيل شغال ويعدّي.
 */
export function startBackupScheduler(options: BackupSchedulerOptions): BackupSchedulerHandle {
  const intervalMs = options.checkIntervalMs ?? CHECK_INTERVAL_MS
  const clock = options.now ?? (() => new Date())
  let stopped = false
  let running = false
  let timer: ReturnType<typeof setInterval> | null = null
  let firstTimer: ReturnType<typeof setTimeout> | null = null

  async function check(): Promise<BackupLogDto | null> {
    if (stopped || running) return null
    running = true
    try {
      const entry = await runScheduledBackupIfDue(options.sqlite, options.defaultBackupDir, clock())
      if (entry) options.onRun?.(entry)
      return entry
    } catch (error) {
      options.onError?.(error)
      return null
    } finally {
      running = false
    }
  }

  firstTimer = setTimeout(() => {
    void check()
  }, Math.min(FIRST_CHECK_DELAY_MS, intervalMs))

  timer = setInterval(() => {
    void check()
  }, intervalMs)

  return {
    stop: () => {
      stopped = true
      if (firstTimer) clearTimeout(firstTimer)
      if (timer) clearInterval(timer)
      firstTimer = null
      timer = null
    },
    checkNow: check
  }
}
