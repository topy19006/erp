/**
 * فحص ذاتي لمنطق أداة التراخيص — بيقارن الأداة بكود البرنامج نفسه.
 *   npx tsx tools/license-maker/tests/self-check.ts <dir-with-test-keys>
 *
 * الفحص ده مش محتاج المفتاح الحقيقي: بيستخدم مفتاح مؤقت وبيتحقق من
 * نفس دالة التحقق اللي البرنامج بيستخدمها (verifyLicenseContent).
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { canonicalLicensePayload, verifyLicenseContent } from '../../../src/main/services/license'
const core = require('../core/license-core.js')

const dir = process.argv[2]
if (!dir) {
  console.error('usage: tsx self-check.ts <dir-with-test-keys>')
  process.exit(2)
}
const privateKeyPem = readFileSync(join(dir, 'test-private.pem'), 'utf8')
const publicKeyPem = readFileSync(join(dir, 'test-public.pem'), 'utf8')

let failures = 0
function check(name: string, ok: boolean, detail?: unknown): void {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '  ' + JSON.stringify(detail)))
  if (!ok) failures += 1
}
function throws(name: string, fn: () => unknown): void {
  try {
    fn()
    check(name, false, 'ما رمتش خطأ')
  } catch (error) {
    check(name, true, { error: (error as Error).message })
  }
}

const FP_A = 'ALLAM-9FD3-ABB5-4961-1614'
const FP_B = 'ALLAM-1111-2222-3333-4444'

// ١. ترخيص للجهاز الصح → valid/allowed
const good = core.buildLicense({
  privateKeyPem,
  customerName: 'مصنع تجريبي',
  machineFingerprint: FP_A,
  mode: 'days',
  days: 365,
  graceDays: 7
})
const goodStatus = verifyLicenseContent(good.json, { machineFingerprint: FP_A, publicKeyPem })
check('ترخيص للجهاز الصح → valid/allowed', goodStatus.status === 'valid' && goodStatus.allowed === true, goodStatus)

// ٢. نفس الملف على جهاز تاني → hardware_mismatch
const otherStatus = verifyLicenseContent(good.json, { machineFingerprint: FP_B, publicKeyPem })
check('نفس الترخيص على جهاز تاني → hardware_mismatch', otherStatus.status === 'hardware_mismatch', otherStatus)

// ٣. الـpayload الموقّع مطابق بالحرف لدالة البرنامج
const expectedCanonical = canonicalLicensePayload(good.payload)
const actualCanonical = core.canonicalLicensePayload(good.payload)
check('canonical payload مطابق للبرنامج', expectedCanonical === actualCanonical, {
  expected: expectedCanonical,
  actual: actualCanonical
})

// ٤. شكل الملف: JSON بمفتاحين بالترتيب، بدون سطر جديد في الآخر
check(
  'شكل الملف (payload ثم signatureBase64، مسافة 2، بدون سطر جديد)',
  good.json.startsWith('{\n  "payload": {') && good.json.includes('\n  "signatureBase64": "') && !good.json.endsWith('\n')
)
check('اسم الشركة محفوظ زي ما هو', good.payload.customerName === 'مصنع تجريبي')
check('تاريخ الإصدار = النهارده', good.payload.issuedAt === new Date().toISOString().slice(0, 10), good.payload.issuedAt)

// ٥. الدائم: 100 سنة
const perpetual = core.buildLicense({
  privateKeyPem,
  customerName: 'مصنع دائم',
  machineFingerprint: FP_A,
  mode: 'perpetual',
  graceDays: 0
})
check('الترخيص الدائم = 2099-12-31', perpetual.payload.expiresAt === '2099-12-31', {
  issuedAt: perpetual.issuedAt,
  expiresAt: perpetual.expiresAt
})
check('الترخيص الدائم متسجل كدائم', perpetual.perpetual === true && perpetual.days === null)
check(
  'أيام السماح صفر بتتكتب صفر',
  JSON.parse(perpetual.json).payload.graceDays === 0 && perpetual.json.includes('"graceDays": 0')
)
check('الترخيص الدائم valid', verifyLicenseContent(perpetual.json, { machineFingerprint: FP_A, publicKeyPem }).status === 'valid')

// ٦. بصمة بصيغة غلط / حقول ناقصة
throws('بصمة غلط بتترفض', () =>
  core.buildLicense({ privateKeyPem, customerName: 'س', machineFingerprint: 'ALLAM-123', mode: 'days', days: 30 })
)
throws('اسم شركة فاضي بيترفض', () =>
  core.buildLicense({ privateKeyPem, customerName: '   ', machineFingerprint: FP_A, mode: 'days', days: 30 })
)
throws('أيام سالبة بتترفض', () =>
  core.buildLicense({ privateKeyPem, customerName: 'س', machineFingerprint: FP_A, mode: 'days', days: -5 })
)
throws('مفتاح مش صالح بيترفض', () =>
  core.buildLicense({ privateKeyPem: 'not a key', customerName: 'س', machineFingerprint: FP_A, mode: 'days', days: 30 })
)

// ٧. بصمة صغيرة بتتحول لكبيرة
const lower = core.buildLicense({
  privateKeyPem,
  customerName: 'مصنع صغير',
  machineFingerprint: ' allam-9fd3-abb5-4961-1614 ',
  mode: 'days',
  days: 30
})
check('البصمة بتتنضف وتتحول لحروف كبيرة', lower.payload.machineFingerprint === FP_A, lower.payload.machineFingerprint)

// ٨. التوقيع بيرفض لو الملف اتعدل
const tampered = good.json.replace('مصنع تجريبي', 'مصنع تاني')
const tamperedStatus = verifyLicenseContent(tampered, { machineFingerprint: FP_A, publicKeyPem })
check('ملف متعدل → invalid_signature', tamperedStatus.status === 'invalid_signature', tamperedStatus)

// ٩. مفتاح تاني (مش اللي وقّع) → invalid_signature
const otherKey = require('crypto').generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})
check(
  'مفتاح عام مختلف → invalid_signature',
  verifyLicenseContent(good.json, { machineFingerprint: FP_A, publicKeyPem: otherKey.publicKey }).status ===
    'invalid_signature'
)

console.log(failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED')
process.exit(failures === 0 ? 0 : 1)
