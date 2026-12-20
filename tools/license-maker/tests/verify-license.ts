/**
 * يتحقق من ملف ترخيص بكود البرنامج نفسه (src/main/services/license.ts).
 *
 *   npx tsx tools/license-maker/tests/verify-license.ts <file.lic>
 *
 * الافتراضي: loadLicenseFromFile — نفس الدالة اللي البرنامج بيستخدمها،
 * بالمفتاح العام المدمج وبصمة الجهاز الحقيقي.
 *
 * متغيرات اختيارية للاختبار على ماكينة CI بمفتاح مؤقت:
 *   VERIFY_FP   بصمة جهاز بديلة
 *   VERIFY_PUB  مسار مفتاح عام بديل (PEM)
 */
import { readFileSync } from 'fs'
import { loadLicenseFromFile, verifyLicenseContent } from '../../../src/main/services/license'

const file = process.argv[2]
if (!file) {
  console.error('usage: tsx verify-license.ts <file.lic>')
  process.exit(2)
}

const overrideFp = process.env.VERIFY_FP || undefined
const overridePub = process.env.VERIFY_PUB
const status =
  overrideFp || overridePub
    ? verifyLicenseContent(readFileSync(file, 'utf8'), {
        machineFingerprint: overrideFp,
        publicKeyPem: overridePub ? readFileSync(overridePub, 'utf8') : undefined
      })
    : loadLicenseFromFile(file)

console.log(JSON.stringify(status, null, 2))
