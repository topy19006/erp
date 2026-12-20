import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { runStartupMigrations, STARTUP_MIGRATIONS } from '@main/db/migrations'
import {
  authenticateUser,
  changeUserPassword,
  requireRole
} from '@main/modules/auth/service'
import { updateSetting } from '@main/modules/settings/service'
import {
  createDatabaseBackup,
  listBackups,
  restoreDatabaseBackup
} from '@main/services/backup'

describe('Phase 1 Foundation: Auth, Settings, Migrations, Backup & Restore', () => {
  let tempDir: string
  let dbPath: string
  let backupDir: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-phase1-'))
    dbPath = join(tempDir, 'allam.db')
    backupDir = join(tempDir, 'backups')
    const { sqlite } = openDatabase(dbPath)
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.close()
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('authenticates seeded admin, enforces forced password change, and locks out after 5 failed tries', () => {
    const { sqlite } = openDatabase(dbPath)

    const session = authenticateUser(sqlite, 'admin', 'admin123')
    expect(session.role).toBe('admin')
    expect(session.mustChangePassword).toBe(true)

    changeUserPassword(sqlite, session.userId, 'admin123', 'NewStrongPass99')
    const updated = authenticateUser(sqlite, 'admin', 'NewStrongPass99')
    expect(updated.mustChangePassword).toBe(false)

    // 5 failed attempts on manager
    for (let i = 0; i < 4; i++) {
      expect(() => authenticateUser(sqlite, 'manager', 'wrong')).toThrow()
    }
    expect(() => authenticateUser(sqlite, 'manager', 'wrong')).toThrow(/5 دقائق|مقفل/)
    // Even correct password is blocked during lockout
    expect(() => authenticateUser(sqlite, 'manager', 'manager123')).toThrow(/مقفل/)

    sqlite.close()
  })

  it('enforces requireRole for IPC guards', () => {
    expect(() => requireRole(null)).toThrow(/Unauthorized/)
    expect(() =>
      requireRole(
        {
          userId: 5,
          username: 'operator',
          fullName: 'مشرف',
          role: 'operator',
          mustChangePassword: false,
          appVersion: '1.0.0',
          dbPath,
          lastBackupAt: null
        },
        ['admin']
      )
    ).toThrow(/Forbidden/)
  })

  it('validates app_settings min/max and writes audit_log', () => {
    const { sqlite } = openDatabase(dbPath)
    expect(() => updateSetting(sqlite, 1, 'default_vat_pct', '99')).toThrow(/الحد الأقصى/)
    const updated = updateSetting(sqlite, 1, 'default_vat_pct', '15')
    expect(updated.value).toBe('15')
    expect(updated.isExample).toBe(false)

    const audit = sqlite
      .prepare(`SELECT action, record_id AS recordId FROM audit_log WHERE table_name = 'app_settings'`)
      .get() as { action: string; recordId: string }
    expect(audit.action).toBe('UPDATE_SETTING')
    expect(audit.recordId).toBe('default_vat_pct')
    sqlite.close()
  })

  it('runs startup migrations after taking pre_migration backup and restores verified backups', async () => {
    const { sqlite } = openDatabase(dbPath)
    const applied = await runStartupMigrations(sqlite, backupDir)
    expect(applied).toBe(STARTUP_MIGRATIONS.length)

    const b1 = await createDatabaseBackup(sqlite, backupDir, 'manual')
    expect(b1.integrityOk).toBe(true)
    expect(existsSync(b1.filePath)).toBe(true)

    // Mutate DB after backup
    updateSetting(sqlite, 1, 'default_vat_pct', '20')
    const backups = listBackups(sqlite)
    expect(backups.length).toBeGreaterThanOrEqual(2)

    // Restore b1 (closes sqlite, creates pre_restore safety copy, copies b1 over dbPath)
    const res = await restoreDatabaseBackup(sqlite, dbPath, backupDir, b1.id)
    expect(existsSync(res.safetyBackupPath)).toBe(true)

    const reopened = openDatabase(dbPath)
    const vatRow = reopened.sqlite
      .prepare(`SELECT value FROM app_settings WHERE key = 'default_vat_pct'`)
      .get() as { value: string }
    expect(vatRow.value).toBe('14')
    reopened.sqlite.close()
  })
})
