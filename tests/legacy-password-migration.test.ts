import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty, hashPassword } from '@main/db/seed'
import { runStartupMigrations } from '@main/db/migrations'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'

describe('ترحيل فرض تغيير كلمة السر على قاعدة موجودة', () => {
  let tempDir: string
  let dbPath: string
  let backupDir: string
  let sqlite: ReturnType<typeof openDatabase>['sqlite']

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-legacy-pw-'))
    dbPath = join(tempDir, 'allam.db')
    backupDir = join(tempDir, 'backups')
    sqlite = openDatabase(dbPath).sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    // محاكاة قاعدة قديمة: كل الحسابات لسه على كلمات السر المنشورة والفلاج مش متظبط
    sqlite.prepare(`UPDATE users SET must_change_password = 0`).run()
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('يفرض التغيير على من لسه على كلمة السر الافتراضية ويسيب اللي غيّرها', async () => {
    // المحاسب غيّر كلمة سره بنفسه
    sqlite
      .prepare(`UPDATE users SET password_hash = ? WHERE username = 'accountant'`)
      .run(hashPassword('MyOwnPassword!2026'))

    const applied = await runStartupMigrations(sqlite, backupDir)
    expect(applied).toBe(STARTUP_MIGRATIONS.length)

    const rows = sqlite
      .prepare(`SELECT username, must_change_password AS flag FROM users ORDER BY username`)
      .all() as Array<{ username: string; flag: number }>
    const byName = Object.fromEntries(rows.map((r) => [r.username, r.flag]))
    expect(byName.admin).toBe(1)
    expect(byName.manager).toBe(1)
    expect(byName.storekeeper).toBe(1)
    expect(byName.operator).toBe(1)
    expect(byName.accountant).toBe(0)
  })

  it('مش بيتنفذ تاني لما الترحيل يكون مسجل', async () => {
    await runStartupMigrations(sqlite, backupDir)
    sqlite.prepare(`UPDATE users SET must_change_password = 0 WHERE username = 'admin'`).run()
    const second = await runStartupMigrations(sqlite, backupDir)
    expect(second).toBe(0)
    const admin = sqlite
      .prepare(`SELECT must_change_password AS flag FROM users WHERE username = 'admin'`)
      .get() as { flag: number }
    expect(admin.flag).toBe(0)
  })
})
