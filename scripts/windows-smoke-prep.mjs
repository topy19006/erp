/**
 * تجهيز ملف بيانات البرنامج لاختبار شاشة التفعيل على ويندوز.
 *
 *   --network-only : يكتب network.json (وضع «جهاز واحد») — لازم قبل أول تشغيل،
 *                    وإلا البرنامج بيعرض شاشة «أول تشغيل» وما بيسألش عن الترخيص.
 *   بدون فلاج      : يحط ملف ترخيص غير صالح في مكان الترخيص، فالبرنامج يفتح على
 *                    شاشة التفعيل (زي عميل عنده ملف تالف) بدل ما يدخل بتجربة.
 *                    الاختبار بعد كده بيلصق ترخيص سليم ويشوف شاشة الدخول.
 *
 * مفيش أي قاعدة بيانات بتتلمس هنا — ملفات نصية بس، فمفيش اعتماد على
 * better-sqlite3 ولا على إصدار Node.
 *
 *   node scripts/windows-smoke-prep.mjs <user-data-dir> [--network-only]
 */
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'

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

// ترخيص غير صالح عن قصد: بيمنع النسخة التجريبية ويخلي البرنامج يفتح على شاشة
// التفعيل — وده اللي عايزين نشوفه ونصوّره.
const licensePath = join(userDataDir, 'license.lic')
writeFileSync(
  licensePath,
  JSON.stringify({
    payload: {
      customerName: 'ملف تالف — اختبار شاشة التفعيل',
      machineFingerprint: '*',
      issuedAt: '2026-01-01',
      expiresAt: '2099-12-31'
    },
    signatureBase64: 'aW52YWxpZC1zaWduYXR1cmU='
  }),
  'utf8'
)
console.log(`wrote invalid ${licensePath} (forces the activation screen)`)
console.log(JSON.stringify({ ok: true, licensePath }))
