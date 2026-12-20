/**
 * يوقّع ترخيص اختبار (بصمة '*' = أي جهاز) بمفتاح اختبار.
 *   node scripts/make-test-license.mjs <private-key.pem> <out-file>
 *
 * بيستخدمه اختبار ويندوز الآلي بس: البناء بيتعمل بمفتاح الاختبار العام
 * (ALLAM_LICENSE_PUBLIC_KEY)، فالنسخة دي بتقبل الترخيص ده ومش بتقبل تراخيص
 * البرنامج الحقيقية — يعني مفيش أي مفتاح أو ترخيص حقيقي بيتعرض في السجلات.
 */
import { readFileSync, writeFileSync } from 'fs'
import { sign } from 'crypto'

const [, , privateKeyPath, outFile] = process.argv
if (!privateKeyPath || !outFile) {
  console.error('usage: node scripts/make-test-license.mjs <private-key.pem> <out-file>')
  process.exit(2)
}

const payload = {
  customerName: 'اختبار آلي — بناء المالك',
  machineFingerprint: '*',
  issuedAt: '2026-01-01',
  expiresAt: '2099-12-31',
  graceDays: 0,
  edition: 'owner'
}

// نفس ترتيب canonicalLicensePayload في src/main/services/license.ts
const canonical = JSON.stringify({
  customerName: payload.customerName,
  machineFingerprint: payload.machineFingerprint,
  issuedAt: payload.issuedAt,
  expiresAt: payload.expiresAt,
  graceDays: payload.graceDays,
  edition: payload.edition
})

const privateKey = readFileSync(privateKeyPath, 'utf8')
const signatureBase64 = sign(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64')
writeFileSync(outFile, JSON.stringify({ payload, signatureBase64 }), 'utf8')
console.log(JSON.stringify({ ok: true, outFile }))
