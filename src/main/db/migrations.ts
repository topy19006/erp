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
  },
  {
    // مراكز العمل: جداول جديدة بس، مفيش أي تعديل على جداول موجودة،
    // فالبيانات القديمة بتفضل زي ما هي والتنصيب القديم ياخد التحديث بأمان.
    id: '003_work_centers',
    sql: `
      CREATE TABLE IF NOT EXISTS work_centers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        department TEXT NOT NULL,
        monthly_direct_labor_int INTEGER NOT NULL DEFAULT 0,
        monthly_depreciation_int INTEGER NOT NULL DEFAULT 0,
        monthly_maintenance_int INTEGER NOT NULL DEFAULT 0,
        monthly_consumables_int INTEGER NOT NULL DEFAULT 0,
        monthly_space_int INTEGER NOT NULL DEFAULT 0,
        billable_hours_per_month INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS work_center_rates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        work_center_id INTEGER NOT NULL REFERENCES work_centers(id),
        hourly_rate_int INTEGER NOT NULL,
        total_monthly_cost_int INTEGER NOT NULL,
        billable_hours INTEGER NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        computed_at TEXT NOT NULL,
        computed_by_user_id INTEGER
      );
    `
  },
  {
    // عمليات الوصفة + ربطها بمركز عمل. الترحيل ده إضافي: عمود جديد nullable
    // وجدول جديد، فمفيش بيانات قديمة بتتغير ومفيش صف بيتحذف.
    id: '004_recipe_operations',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(cost_recipes)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'work_center_id')) {
        sqlite.exec(`ALTER TABLE cost_recipes ADD COLUMN work_center_id INTEGER REFERENCES work_centers(id)`)
      }
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS recipe_operations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          recipe_id INTEGER NOT NULL REFERENCES cost_recipes(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL DEFAULT 0,
          name TEXT NOT NULL,
          work_center_id INTEGER REFERENCES work_centers(id),
          minutes_per_piece_x1000 INTEGER NOT NULL DEFAULT 0,
          minutes_per_order_x1000 INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_recipe_operations_recipe ON recipe_operations(recipe_id);
      `)
    }
  },
  {
    // فترة التكاليف على مركز العمل. عمود جديد بقيمة افتراضية 'monthly'،
    // فكل المراكز الموجودة بتفضل على تفسيرها الشهري القديم بالحرف.
    id: '005_work_center_cost_period',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(work_centers)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'cost_period')) {
        sqlite.exec(`ALTER TABLE work_centers ADD COLUMN cost_period TEXT NOT NULL DEFAULT 'monthly'`)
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
