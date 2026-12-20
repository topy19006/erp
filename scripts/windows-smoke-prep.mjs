/**
 * تجهيز ملف بيانات البرنامج لاختبار شاشة التفعيل على ويندوز:
 * بيوقف النسخة التجريبية (license_trial_days = 0) عشان البرنامج يفتح على
 * شاشة التفعيل زي نسخة تجاريه منتهية التجربة — من غير أي ترخيص مدموج.
 *
 *   node scripts/windows-smoke-prep.mjs <user-data-dir>
 */
import { existsSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import Database from 'better-sqlite3'

const userDataDir = process.argv[2]
if (!userDataDir) {
  console.error('usage: node scripts/windows-smoke-prep.mjs <user-data-dir>')
  process.exit(2)
}

const dbPath = join(userDataDir, 'data', 'allam.db')
if (!existsSync(dbPath)) {
  console.error(`قاعدة البيانات مش موجودة: ${dbPath}`)
  process.exit(3)
}

const db = new Database(dbPath)
try {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES ('license_trial_days', '0')
     ON CONFLICT(key) DO UPDATE SET value = '0'`
  ).run()
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'license_trial_days'`).get()
  console.log(JSON.stringify({ ok: true, dbPath, license_trial_days: row?.value ?? null }))
} finally {
  db.close()
}

// آثار التجربة بتتشال عشان مايبقاش فيه مسار تاني يفتح البرنامج.
for (const name of readdirSync(userDataDir)) {
  if (/trial/i.test(name)) {
    rmSync(join(userDataDir, name), { recursive: true, force: true })
    console.log(`removed trial artifact: ${name}`)
  }
}
