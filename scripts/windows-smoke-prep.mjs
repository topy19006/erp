/**
 * تجهيز ملف بيانات البرنامج لاختبار شاشة التفعيل على ويندوز.
 *
 * المرحلتين:
 *   --network-only : يكتب network.json (وضع «جهاز واحد») — لازم قبل أول تشغيل،
 *                    وإلا البرنامج بيعرض شاشة «أول تشغيل» وما بيسألش عن الترخيص.
 *   بدون فلاج      : يوقف النسخة التجريبية (license_trial_days = 0) ويشيل آثار
 *                    التجربة، فالبرنامج يفتح على شاشة التفعيل زي نسخة تجارية
 *                    منتهية التجربة — من غير أي ترخيص مدموج.
 *
 *   node scripts/windows-smoke-prep.mjs <user-data-dir> [--network-only]
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import Database from 'better-sqlite3'

const userDataDir = process.argv[2]
const networkOnly = process.argv.includes('--network-only')
if (!userDataDir) {
  console.error('usage: node scripts/windows-smoke-prep.mjs <user-data-dir> [--network-only]')
  process.exit(2)
}

mkdirSync(userDataDir, { recursive: true })

const networkPath = join(userDataDir, 'network.json')
if (!existsSync(networkPath)) {
  writeFileSync(
    networkPath,
    JSON.stringify(
      { mode: 'local', serverUrl: '', port: 47825, host: '0.0.0.0', token: '', deviceName: '' },
      null,
      2
    ),
    'utf8'
  )
  console.log(`wrote ${networkPath} (mode=local)`)
}

if (networkOnly) {
  console.log(JSON.stringify({ ok: true, networkOnly: true }))
  process.exit(0)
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
