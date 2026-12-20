import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type Database from 'better-sqlite3'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { listBackups, createDatabaseBackup } from '@main/services/backup'
import {
  DEFAULT_BACKUP_SCHEDULE,
  backupScheduleDto,
  isBackupDue,
  nextBackupRunAt,
  nextSlotAfter,
  readBackupSchedule,
  runScheduledBackupIfDue,
  saveBackupSchedule,
  testBackupDestination,
  validateScheduleInput,
  type BackupScheduleConfig
} from '@main/services/backupSchedule'

let tempDir = ''
let backupDir = ''
let sqlite: Database.Database

function config(overrides: Partial<BackupScheduleConfig> = {}): BackupScheduleConfig {
  return {
    ...DEFAULT_BACKUP_SCHEDULE,
    destinationFolder: backupDir,
    ...overrides
  }
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'allam-backup-sched-'))
  backupDir = join(tempDir, 'backups')
  const opened = openDatabase(join(tempDir, 'allam.db'))
  sqlite = opened.sqlite
  ensureSchemaAndIndexes(sqlite)
  seedDatabaseIfEmpty(sqlite)
})

afterEach(() => {
  try {
    sqlite.close()
  } catch {
    // القاعدة ممكن تكون اتقفلت
  }
  rmSync(tempDir, { recursive: true, force: true })
})

describe('حساب ميعاد النسخة', () => {
  it('النسخة اليومية بتيجي نفس اليوم لو الوقت لسه مجاش', () => {
    const cfg = config({ frequency: 'daily', timeOfDay: '23:00' })
    const after = new Date(2026, 11, 20, 10, 0, 0)
    const next = nextSlotAfter(cfg, after)
    expect(next.getDate()).toBe(20)
    expect(next.getHours()).toBe(23)
    expect(next.getMinutes()).toBe(0)
  })

  it('النسخة اليومية بتتنقل لبكرة لو الوقت عدّى', () => {
    const cfg = config({ frequency: 'daily', timeOfDay: '23:00' })
    const after = new Date(2026, 11, 20, 23, 30, 0)
    const next = nextSlotAfter(cfg, after)
    expect(next.getDate()).toBe(21)
    expect(next.getHours()).toBe(23)
  })

  it('النسخة الأسبوعية بتحترم يوم الأسبوع', () => {
    // 2026-12-20 يوم أحد؛ الأسبوعي يوم الاثنين 08:00
    const cfg = config({ frequency: 'weekly', timeOfDay: '08:00', weekday: 1 })
    const next = nextSlotAfter(cfg, new Date(2026, 11, 20, 12, 0, 0))
    expect(next.getDay()).toBe(1)
    expect(next.getDate()).toBe(21)
    expect(next.getHours()).toBe(8)
  })

  it('النسخة بالساعة بتزيد ساعة', () => {
    const cfg = config({ frequency: 'hourly' })
    const after = new Date(2026, 11, 20, 10, 15, 0)
    expect(nextSlotAfter(cfg, after).getTime()).toBe(after.getTime() + 60 * 60 * 1000)
  })

  it('الجدول المقفول مبيعتبرش مستحق ولا بيدي ميعاد', () => {
    const cfg = config({ enabled: false })
    expect(isBackupDue(cfg, null, new Date())).toBe(false)
    expect(nextBackupRunAt(cfg, null, new Date())).toBeNull()
  })

  it('أول نسخة بتتعتبر مستحقة فوراً، وبعد النسخة بتستنى الميعاد الجاي', () => {
    const cfg = config({ frequency: 'daily', timeOfDay: '23:00' })
    const now = new Date(2026, 11, 20, 12, 0, 0)
    expect(isBackupDue(cfg, null, now)).toBe(true)

    const lastRun = new Date(2026, 11, 20, 23, 1, 0)
    expect(isBackupDue(cfg, lastRun, new Date(2026, 11, 21, 12, 0, 0))).toBe(false)
    expect(isBackupDue(cfg, lastRun, new Date(2026, 11, 21, 23, 2, 0))).toBe(true)
  })
})

describe('حفظ الجدول', () => {
  it('بيرفض وقت غلط وعدد نسخ خارج الحدود', () => {
    const base = {
      enabled: true,
      frequency: 'daily' as const,
      timeOfDay: '23:00',
      weekday: 0,
      retentionCount: 30,
      destinationKind: 'local' as const,
      destinationFolder: backupDir
    }
    expect(() => validateScheduleInput({ ...base, timeOfDay: '25:00' })).toThrow()
    expect(() => validateScheduleInput({ ...base, retentionCount: 0 })).toThrow()
    expect(() => validateScheduleInput({ ...base, retentionCount: 400 })).toThrow()
    expect(() => validateScheduleInput({ ...base, destinationFolder: '' })).toThrow()
    expect(() => validateScheduleInput({ ...base, destinationFolder: 'relative/folder' })).toThrow()
    expect(validateScheduleInput(base).destinationFolder).toBe(backupDir)
  })

  it('بيحفظ الإعدادات ويرجّعها في الـDTO', async () => {
    saveBackupSchedule(sqlite, {
      enabled: true,
      frequency: 'weekly',
      timeOfDay: '02:30',
      weekday: 5,
      retentionCount: 12,
      destinationKind: 'network',
      destinationFolder: backupDir
    })

    const dto = backupScheduleDto(sqlite, backupDir, new Date(2026, 11, 20, 12, 0, 0))
    expect(dto.frequency).toBe('weekly')
    expect(dto.timeOfDay).toBe('02:30')
    expect(dto.weekday).toBe(5)
    expect(dto.retentionCount).toBe(12)
    expect(dto.destinationKind).toBe('network')
    expect(dto.destinationReady).toBe(true)
    // مفيش نسخة قبل كده: الميعاد الجاي = الآن (عشان أول نسخة تتنفذ فوراً)
    expect(dto.nextRunAt).not.toBeNull()

    // بعد أول نسخة، الميعاد الجاي بيبقى يوم الجمعة الساعة 02:30
    await createDatabaseBackup(sqlite, backupDir, 'manual')
    const after = backupScheduleDto(sqlite, backupDir, new Date(2026, 11, 20, 12, 0, 0))
    expect(new Date(after.nextRunAt as string).getDay()).toBe(5)
  })

  it('بيرفض مسار مش قابل للكتابة', () => {
    const result = testBackupDestination('')
    expect(result.ok).toBe(false)
    expect(result.error).toBeTruthy()
  })
})

describe('التنفيذ والتنظيف', () => {
  it('بينفّذ النسخة لما تكون مستحقة ويسجلها كـ scheduled', async () => {
    const entry = await runScheduledBackupIfDue(sqlite, backupDir, new Date())
    expect(entry).not.toBeNull()
    expect(entry?.triggerType).toBe('scheduled')
    expect(entry?.integrityOk).toBe(true)
    expect(existsSync(entry?.filePath as string)).toBe(true)

    // نفس اللحظة: مش مستحقة تاني
    const again = await runScheduledBackupIfDue(sqlite, backupDir, new Date())
    expect(again).toBeNull()
  })

  it('بيحتفظ بعدد النسخ المطلوب وبيحذف الأقدم', async () => {
    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, unit, min, max, is_example)
         VALUES ('backup_retention_count', '5', 'نسخة', '5', '365', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run()
    expect(readBackupSchedule(sqlite, backupDir).retentionCount).toBe(5)

    const created = []
    for (let index = 0; index < 6; index++) {
      created.push(await createDatabaseBackup(sqlite, backupDir, 'manual'))
    }

    const list = listBackups(sqlite)
    expect(list).toHaveLength(5)
    const keptIds = list.map((row) => row.id).sort()
    const expectedIds = created.slice(1).map((row) => row.id).sort()
    expect(keptIds).toEqual(expectedIds)
    expect(existsSync(created[0]!.filePath)).toBe(false)
    expect(readdirSync(backupDir).filter((name) => name.endsWith('.db')).length).toBe(5)
  })

  it('بيستخدم مجلد البرنامج الافتراضي لو المسار المضبوط مش متاح', async () => {
    saveBackupSchedule(sqlite, {
      enabled: true,
      frequency: 'daily',
      timeOfDay: '00:00',
      weekday: 0,
      retentionCount: 5,
      destinationKind: 'network',
      destinationFolder: backupDir
    })
    // نمسح المجلد بعد الحفظ: النسخة لازم تروح على الافتراضي بدل ما تفشل
    rmSync(backupDir, { recursive: true, force: true })

    const fallbackDir = join(tempDir, 'fallback')
    const entry = await runScheduledBackupIfDue(sqlite, fallbackDir, new Date())
    expect(entry?.filePath.startsWith(fallbackDir)).toBe(true)
  })
})
