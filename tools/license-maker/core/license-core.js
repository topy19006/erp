'use strict'
/**
 * منطق التراخيص — منقول بالحرف من البرنامج نفسه:
 *   src/main/services/license.ts   (canonicalLicensePayload / EMBEDDED_PUBLIC_KEY_PEM)
 *   scripts/sign-license.ts        (بناء الـpayload + التوقيع + شكل الملف)
 *
 * أي تعديل هنا لازم يطابق البرنامج، وإلا الملف اللي الأداة بتطلعه مش هيتقبل.
 * الاختبارات في tests/ بتقارن الناتج بالحرف مع ناتج كود البرنامج.
 */
const crypto = require('crypto')

/** نفس القيمة الافتراضية في src/shared/constants.ts */
const DEFAULT_GRACE_PERIOD_DAYS = 7

/**
 * «دائم» = تاريخ انتهاء ثابت بعيد، بنفس القيمة اللي بيستخدمها المسار السحابي.
 * البرنامج مابيفرقش بين دائم وسنوي — كل ترخيص ليه تاريخ انتهاء.
 */
const PERPETUAL_EXPIRES_AT = '2099-12-31'

/** أقصى مدة مسموحة بالسنوات العادية (100 سنة) — للترخيص السنوي مش الدائم. */
const MAX_DAYS = 36500

/** بصمة المفتاح العام المدمج حاليًا في src/main/services/license.ts (SHA-256 لـ SPKI DER). */
const EMBEDDED_PUBLIC_KEY_FINGERPRINT =
  'f8f1927e8428b2bf19f8f8315af85899c13ec248fc2a4b7f89cdc29a6393218e'

const FINGERPRINT_PATTERN = /^ALLAM-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/

/** نفس الدالة الموجودة في src/main/services/license.ts — سطر بسطر. */
function canonicalLicensePayload(payload) {
  return JSON.stringify({
    customerName: payload.customerName,
    machineFingerprint: payload.machineFingerprint,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    graceDays: payload.graceDays ?? DEFAULT_GRACE_PERIOD_DAYS,
    edition: payload.edition ?? 'standard'
  })
}

function fingerprintOfPublicKeyPem(publicKeyPem) {
  const der = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' })
  return crypto.createHash('sha256').update(der).digest('hex')
}

/**
 * يقرا مفتاح خاص Ed25519 (PKCS8 PEM) ويرجّع بصمة المفتاح العام المقابل.
 * بيرمي رسالة عربية مفهومة لو الملف مش مفتاح صالح.
 */
function readPrivateKey(privateKeyPem) {
  let key
  try {
    key = crypto.createPrivateKey(privateKeyPem)
  } catch {
    throw new Error('الملف ده مش مفتاح خاص صالح (لازم يبدأ بـ -----BEGIN PRIVATE KEY-----)')
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('المفتاح لازم يكون Ed25519 — المفتاح اللي في الملف نوعه ' + key.asymmetricKeyType)
  }
  const publicKeyPem = crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' })
  const fingerprint = fingerprintOfPublicKeyPem(publicKeyPem)
  return {
    publicKeyPem,
    fingerprint,
    matchesEmbedded: fingerprint === EMBEDDED_PUBLIC_KEY_FINGERPRINT
  }
}

function normalizeFingerprint(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
}

function isValidFingerprint(normalized) {
  return FINGERPRINT_PATTERN.test(normalized)
}

function resolveDays(days) {
  const n = Number(days)
  if (!Number.isInteger(n) || n < 1) throw new Error('عدد الأيام لازم يكون رقم صحيح 1 أو أكتر')
  if (n > MAX_DAYS) throw new Error('عدد الأيام كبير أوي — الحد الأقصى ' + MAX_DAYS)
  return n
}

/**
 * يبني ملف الترخيص كامل (نفس مخرجات scripts/sign-license.ts بالحرف).
 * @returns {{json:string,payload:object,signatureBase64:string,issuedAt:string,expiresAt:string,days:number}}
 */
function buildLicense(options) {
  const { privateKeyPem, customerName, machineFingerprint, mode, days, graceDays, now } = options || {}

  const name = String(customerName == null ? '' : customerName).trim()
  if (!name) throw new Error('اكتب اسم الشركة')

  const fp = normalizeFingerprint(machineFingerprint)
  if (!fp) throw new Error('اكتب بصمة الجهاز')
  if (!isValidFingerprint(fp)) {
    throw new Error('بصمة الجهاز لازم تكون بالشكل ALLAM-XXXX-XXXX-XXXX-XXXX (أربع مجموعات من 4 حروف/أرقام)')
  }

  const grace = Number(graceDays == null ? DEFAULT_GRACE_PERIOD_DAYS : graceDays)
  if (!Number.isInteger(grace) || grace < 0 || grace > 365) {
    throw new Error('أيام السماح لازم تكون رقم صحيح من 0 إلى 365')
  }

  const isPerpetual = mode === 'perpetual'
  const totalDays = isPerpetual ? null : resolveDays(days)
  const issuedAtDate = now instanceof Date ? now : new Date()

  // نفس حساب scripts/sign-license.ts بالحرف — غير «دائم»: تاريخه ثابت 2099-12-31
  const issuedAt = issuedAtDate.toISOString().slice(0, 10)
  const expiresAt = isPerpetual
    ? PERPETUAL_EXPIRES_AT
    : new Date(issuedAtDate.getTime() + totalDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

  const payload = {
    customerName: name,
    machineFingerprint: fp,
    issuedAt,
    expiresAt,
    graceDays: grace,
    edition: 'standard'
  }

  const { publicKeyPem } = readPrivateKey(privateKeyPem)
  const canonical = canonicalLicensePayload(payload)
  const signatureBase64 = crypto
    .sign(null, Buffer.from(canonical, 'utf8'), privateKeyPem)
    .toString('base64')

  // تحقّق فوري بنفس طريقة البرنامج — لو المفتاح مش متطابق، نوقف قبل ما نكتب ملف بايظ
  const signatureOk = crypto.verify(
    null,
    Buffer.from(canonical, 'utf8'),
    publicKeyPem,
    Buffer.from(signatureBase64, 'base64')
  )
  if (!signatureOk) throw new Error('التوقيع اتعمل لكن التحقق منه فشل — جرّب مفتاح تاني')

  const signed = { payload, signatureBase64 }
  return {
    json: JSON.stringify(signed, null, 2),
    payload,
    signatureBase64,
    issuedAt,
    expiresAt,
    days: totalDays,
    perpetual: isPerpetual
  }
}

function defaultFileName(machineFingerprint) {
  const fp = normalizeFingerprint(machineFingerprint)
  return isValidFingerprint(fp) ? 'license-' + fp + '.lic' : 'license.lic'
}

module.exports = {
  DEFAULT_GRACE_PERIOD_DAYS,
  PERPETUAL_EXPIRES_AT,
  EMBEDDED_PUBLIC_KEY_FINGERPRINT,
  FINGERPRINT_PATTERN,
  canonicalLicensePayload,
  fingerprintOfPublicKeyPem,
  readPrivateKey,
  normalizeFingerprint,
  isValidFingerprint,
  resolveDays,
  buildLicense,
  defaultFileName
}
