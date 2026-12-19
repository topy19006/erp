import { scryptSync, timingSafeEqual } from 'crypto'
import type Database from 'better-sqlite3'
import { createDatabaseBackup } from '@main/services/backup'

export interface StartupMigration {
  id: string
  sql?: string
  /** كود برمجي للترحيلات اللي محتاجة حساب (زي فحص هاش كلمة السر) ومش ينفع تتكتب SQL خالص. */
  apply?: (sqlite: Database.Database) => void
}

/** كلمات السر الافتراضية اللي كانت البذرة القديمة بتحطها لكل الحسابات. */
const LEGACY_DEFAULT_PASSWORDS = ['admin123', 'manager123', 'acc123', 'store123', 'op123']

function matchesStoredPassword(password: string, storedHash: string): boolean {
  const [salt, derivedHex] = storedHash.split(':')
  if (!salt || !derivedHex) return false
  const derived = scryptSync(password, salt, 64)
  const stored = Buffer.from(derivedHex, 'hex')
  if (stored.length !== derived.length) return false
  return timingSafeEqual(derived, stored)
}

export const STARTUP_MIGRATIONS: StartupMigration[] = [
  {
    id: '001_phase1_foundation',
    sql: `SELECT 1;`
  },
  {
    // قاعدة موجودة قبل التحديث: المستخدمين اللي لسه على كلمة السر المنشورة لازم يتفرض عليهم
    // تغييرها زي التنصيب الجديد. اللي غيّر كلمة سره هاشه مش هيطابق أي كلمة افتراضية فمش هيتلمس.
    id: '002_force_password_change_for_legacy_defaults',
    apply: (sqlite) => {
      const users = sqlite
        .prepare(`SELECT id, password_hash AS hash FROM users WHERE must_change_password = 0`)
        .all() as Array<{ id: number; hash: string }>
      const force = sqlite.prepare(`UPDATE users SET must_change_password = 1 WHERE id = ?`)
      for (const user of users) {
        if (LEGACY_DEFAULT_PASSWORDS.some((pwd) => matchesStoredPassword(pwd, user.hash))) {
          force.run(user.id)
        }
      }
    }
  }
]

/**
 * Applies pending startup migrations AFTER taking a verified pre_migration backup.
 */
export async function runStartupMigrations(
  sqlite: Database.Database,
  backupDir: string,
  migrations: StartupMigration[] = STARTUP_MIGRATIONS
): Promise<number> {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _app_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `)

  const pending = migrations.filter((m) => {
    const row = sqlite.prepare(`SELECT 1 FROM _app_migrations WHERE id = ?`).get(m.id)
    return !row
  })

  if (pending.length === 0) return 0

  await createDatabaseBackup(sqlite, backupDir, 'pre_migration')

  const tx = sqlite.transaction(() => {
    for (const m of pending) {
      if (m.sql) sqlite.exec(m.sql)
      if (m.apply) m.apply(sqlite)
      sqlite
        .prepare(`INSERT INTO _app_migrations (id, applied_at) VALUES (?, ?)`)
        .run(m.id, new Date().toISOString())
    }
  })

  tx()
  return pending.length
}
