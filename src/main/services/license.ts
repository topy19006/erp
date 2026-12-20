import { verify } from 'crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import type { LicenseStatus } from '@shared/contracts'
import { DEFAULT_GRACE_PERIOD_DAYS } from '@shared/constants'
import { getMachineFingerprint, isSameMachine } from './machineFingerprint'

/**
 * بصمة الجهاز بقت مركّبة (لوحة + هارد + ماك) وفيها تسامح قطعة واحدة،
 * والكود كله في `machineFingerprint.ts`. بنعيد تصديرها من هنا عشان أي كود
 * قديم بيستوردها من الملف ده يفضل شغال.
 */
export { getMachineFingerprint } from './machineFingerprint'

/**
 * مفتاح عام بيتحدد وقت البناء (electron-vite `define`). فاضي في البناء العادي،
 * وبيتحدد في بناء الاختبار الآلي بس عشان اختبار ويندوز يشغّل نسخة بمفتاح اختبار
 * من غير ما نلمس المفتاح الحقيقي. القيمة بتتحقن وقت الترجمة، مش متغير بيئة
 * وقت التشغيل — يعني مستخدم البرنامج ما يقدرش يستبدل المفتاح.
 */
declare const __ALLAM_LICENSE_PUBLIC_KEY__: string | undefined

function buildPublicKeyOverride(): string {
  try {
    return typeof __ALLAM_LICENSE_PUBLIC_KEY__ === 'string'
      ? __ALLAM_LICENSE_PUBLIC_KEY__.trim()
      : ''
  } catch {
    return ''
  }
}

/**
 * Embedded Ed25519 public key (SPKI PEM).
 * Corresponding private key is NEVER shipped in the application.
 */
const REAL_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAZ/5nt/Phf9e2hZ2CEQu6GqhyBWg5+AlraFY0a05wJyU=
-----END PUBLIC KEY-----`

export const EMBEDDED_PUBLIC_KEY_PEM = buildPublicKeyOverride() || REAL_PUBLIC_KEY_PEM

/** بصمة خاصة معناها «أي جهاز» — بتستخدم لترخيص المالك بس. */
export const ANY_MACHINE_FINGERPRINT = '*'

export interface LicensePayload {
  customerName: string
  /** بصمة الجهاز، أو '*' لترخيص المالك اللي بيشتغل على أي جهاز. */
  machineFingerprint: string
  issuedAt: string // YYYY-MM-DD
  expiresAt: string // YYYY-MM-DD
  graceDays?: number
  edition?: string
}

export interface SignedLicenseFile {
  payload: LicensePayload
  signatureBase64: string
}

export function canonicalLicensePayload(payload: LicensePayload): string {
  return JSON.stringify({
    customerName: payload.customerName,
    machineFingerprint: payload.machineFingerprint,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    graceDays: payload.graceDays ?? DEFAULT_GRACE_PERIOD_DAYS,
    edition: payload.edition ?? 'standard'
  })
}

export function verifyLicenseContent(
  rawJson: string,
  options?: {
    machineFingerprint?: string
    publicKeyPem?: string
    now?: Date
    defaultGraceDays?: number
  }
): LicenseStatus {
  const machineFingerprint = options?.machineFingerprint ?? getMachineFingerprint()
  const publicKeyPem = options?.publicKeyPem ?? EMBEDDED_PUBLIC_KEY_PEM
  const now = options?.now ?? new Date()

  let parsed: SignedLicenseFile
  try {
    parsed = JSON.parse(rawJson) as SignedLicenseFile
  } catch {
    return {
      status: 'malformed',
      allowed: false,
      machineFingerprint,
      messageKey: 'license.status.malformed'
    }
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !parsed.payload ||
    typeof parsed.signatureBase64 !== 'string'
  ) {
    return {
      status: 'malformed',
      allowed: false,
      machineFingerprint,
      messageKey: 'license.status.malformed'
    }
  }

  const { payload, signatureBase64 } = parsed
  if (
    !payload.customerName ||
    !payload.machineFingerprint ||
    !payload.issuedAt ||
    !payload.expiresAt
  ) {
    return {
      status: 'malformed',
      allowed: false,
      machineFingerprint,
      messageKey: 'license.status.malformed'
    }
  }

  let signatureValid = false
  try {
    const data = Buffer.from(canonicalLicensePayload(payload), 'utf8')
    const sig = Buffer.from(signatureBase64, 'base64')
    signatureValid = verify(null, data, publicKeyPem, sig)
  } catch {
    signatureValid = false
  }

  if (!signatureValid) {
    return {
      status: 'invalid_signature',
      allowed: false,
      machineFingerprint,
      messageKey: 'license.status.invalidSignature'
    }
  }

  // '*' = ترخيص المالك: بيشتغل على أي جهاز (التوقيع هو الضمان، والمفتاح الخاص
  // مش بيتبعت مع البرنامج).
  const anyMachine = payload.machineFingerprint === ANY_MACHINE_FINGERPRINT

  // أي بصمة تانية: تسامح قطعة واحدة (قطعتين على الأقل من التلاتة مطابقين).
  if (!anyMachine && !isSameMachine(payload.machineFingerprint, machineFingerprint)) {
    return {
      status: 'hardware_mismatch',
      allowed: false,
      machineFingerprint,
      customerName: payload.customerName,
      expiresAt: payload.expiresAt,
      messageKey: 'license.status.hardwareMismatch'
    }
  }

  const expiryDate = new Date(`${payload.expiresAt}T23:59:59.999Z`)
  if (Number.isNaN(expiryDate.getTime())) {
    return {
      status: 'malformed',
      allowed: false,
      machineFingerprint,
      messageKey: 'license.status.malformed'
    }
  }

  const graceDays = payload.graceDays ?? options?.defaultGraceDays ?? DEFAULT_GRACE_PERIOD_DAYS
  const graceEnd = new Date(expiryDate.getTime() + graceDays * 24 * 60 * 60 * 1000)

  if (now <= expiryDate) {
    return {
      status: 'valid',
      allowed: true,
      machineFingerprint,
      customerName: payload.customerName,
      expiresAt: payload.expiresAt,
      messageKey: 'license.status.valid'
    }
  }

  if (now <= graceEnd) {
    const msLeft = graceEnd.getTime() - now.getTime()
    const graceDaysRemaining = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)))
    return {
      status: 'grace_period',
      allowed: true,
      machineFingerprint,
      customerName: payload.customerName,
      expiresAt: payload.expiresAt,
      graceDaysRemaining,
      messageKey: 'license.status.gracePeriod'
    }
  }

  return {
    status: 'expired',
    allowed: false,
    machineFingerprint,
    customerName: payload.customerName,
    expiresAt: payload.expiresAt,
    messageKey: 'license.status.expired'
  }
}

/**
 * نسخة تجريبية على الجهاز: أول تشغيل من غير ملف ترخيص بيكتب ملف تجربة صغير
 * بتاريخ أول تشغيل، والبرنامج بيشتغل `trialDays` يوم. بعد كده بيرجع يطلب ترخيص.
 *
 * الغرض إن صاحب المصنع يشغّل البرنامج فورًا من غير أي عقبة، من غير ما نبعته
 * ملف ترخيص قبل ما نعرف بصمة جهازه.
 */
export function loadLicenseOrStartTrial(
  licenseFilePath: string,
  trialFilePath: string,
  trialDays: number,
  defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS
): LicenseStatus {
  const machineFingerprint = getMachineFingerprint()
  if (existsSync(licenseFilePath)) {
    return verifyLicenseContent(readFileSync(licenseFilePath, 'utf8'), {
      machineFingerprint,
      defaultGraceDays
    })
  }

  const days = Number.isFinite(trialDays) && trialDays > 0 ? Math.floor(trialDays) : 0
  if (days <= 0) {
    return { status: 'missing', allowed: false, machineFingerprint, messageKey: 'license.status.missing' }
  }

  let firstRunAt: number | null = null
  if (existsSync(trialFilePath)) {
    try {
      const parsed = JSON.parse(readFileSync(trialFilePath, 'utf8')) as { firstRunAt?: string }
      const at = parsed.firstRunAt ? Date.parse(parsed.firstRunAt) : NaN
      if (Number.isFinite(at)) firstRunAt = at
    } catch {
      firstRunAt = null
    }
  }
  if (firstRunAt === null) {
    firstRunAt = Date.now()
    mkdirSync(dirname(trialFilePath), { recursive: true })
    writeFileSync(trialFilePath, JSON.stringify({ firstRunAt: new Date(firstRunAt).toISOString() }), 'utf8')
  }

  const dayMs = 24 * 60 * 60 * 1000
  const endsAt = firstRunAt + days * dayMs
  const remaining = Math.ceil((endsAt - Date.now()) / dayMs)
  if (remaining > 0) {
    return {
      status: 'trial',
      allowed: true,
      machineFingerprint,
      trialDaysRemaining: remaining,
      expiresAt: new Date(endsAt).toISOString().slice(0, 10),
      messageKey: 'license.status.trial'
    }
  }
  return {
    status: 'missing',
    allowed: false,
    machineFingerprint,
    messageKey: 'license.status.missing'
  }
}

/**
 * استيراد ترخيص جاي مع التثبيت: أول تشغيل بيدوّر على `license.lic` جوه مجلد
 * التثبيت (resources أو جوار الـexe) — لو لقاه سليم ومناسب للجهاز بينسخه لمكانه
 * الدائم ويفعّل من غير أي سؤال.
 *
 * الأمان: الملف لازم يكون موقّع بالمفتاح الخاص (اللي مش بيتوزع مع البرنامج)،
 * فمفيش حد يقدر يزوّر ترخيص. الاستيراد بيحصل مرة واحدة بس ومش بيمسح ولا
 * بيعدّل أي حاجة لو الملف غلط.
 */
/** محاولة واحدة من محاولات قراءة الترخيص المدموج — بتتسجل عشان التشخيص. */
export interface BundledLicenseAttempt {
  dir: string
  file: string
  found: boolean
  outcome: 'imported' | 'missing' | 'unreadable' | 'rejected'
  /** سبب الرفض لما الملف موجود (invalid_signature / hardware_mismatch / expired ...). */
  status?: string
}

export interface BundledLicenseResult {
  status: LicenseStatus | null
  attempts: BundledLicenseAttempt[]
  /** ترخيص دائم متثبت أصلاً في مكانه — مش محتاجين استيراد. */
  alreadyInstalled: boolean
}

/**
 * نفس فكرة `importBundledLicense` بس بترجّع كمان كل المسارات اللي جرّبتها وليه
 * كل واحد فشل. الفشل الصامت هنا كان بيخلي البرنامج يفتح على شاشة تفعيل عند
 * العميل من غير أي تفسير.
 */
export function importBundledLicenseWithDiagnostics(
  licensePath: string,
  searchDirs: string[],
  defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS,
  publicKeyPem?: string
): BundledLicenseResult {
  const attempts: BundledLicenseAttempt[] = []
  if (existsSync(licensePath)) {
    return { status: null, attempts, alreadyInstalled: true }
  }
  const machineFingerprint = getMachineFingerprint()
  const seen = new Set<string>()
  for (const dir of searchDirs) {
    if (!dir) continue
    const candidate = join(dir, 'license.lic')
    // ويندوز مش بيفرّق بين حروف كبيرة وصغيرة، وممكن نفس المجلد يتكرر بأشكال
    // مختلفة (resourcesPath و resources جوه مجلد البرنامج مثلاً).
    const dedupeKey = process.platform === 'win32' ? candidate.toLowerCase() : candidate
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    if (!existsSync(candidate)) {
      attempts.push({ dir, file: candidate, found: false, outcome: 'missing' })
      continue
    }
    let content: string
    try {
      content = readFileSync(candidate, 'utf8')
    } catch {
      attempts.push({ dir, file: candidate, found: true, outcome: 'unreadable' })
      continue
    }
    const status = verifyLicenseContent(content, { machineFingerprint, defaultGraceDays, publicKeyPem })
    if (!status.allowed) {
      attempts.push({
        dir,
        file: candidate,
        found: true,
        outcome: 'rejected',
        status: status.status
      })
      continue
    }
    try {
      mkdirSync(dirname(licensePath), { recursive: true })
      writeFileSync(licensePath, content, 'utf8')
    } catch {
      // اتعذر نسخ الملف لمكانه الدائم (صلاحيات) — بنستخدم الترخيص زي ما هو
      // من مكانه المدموج بدل ما نرفضه.
    }
    attempts.push({ dir, file: candidate, found: true, outcome: 'imported' })
    return { status, attempts, alreadyInstalled: false }
  }
  return { status: null, attempts, alreadyInstalled: false }
}

export function importBundledLicense(
  licensePath: string,
  searchDirs: string[],
  defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS,
  publicKeyPem?: string
): LicenseStatus | null {
  return importBundledLicenseWithDiagnostics(licensePath, searchDirs, defaultGraceDays, publicKeyPem)
    .status
}

export function loadLicenseFromFile(
  licenseFilePath: string,
  defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS
): LicenseStatus {
  const machineFingerprint = getMachineFingerprint()
  if (!existsSync(licenseFilePath)) {
    return {
      status: 'missing',
      allowed: false,
      machineFingerprint,
      messageKey: 'license.status.missing'
    }
  }
  const content = readFileSync(licenseFilePath, 'utf8')
  return verifyLicenseContent(content, { machineFingerprint, defaultGraceDays })
}

export function saveAndVerifyLicenseFile(
  licenseFilePath: string,
  rawJson: string,
  defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS
): LicenseStatus {
  const status = verifyLicenseContent(rawJson, { defaultGraceDays })
  if (status.allowed) {
    mkdirSync(dirname(licenseFilePath), { recursive: true })
    writeFileSync(licenseFilePath, rawJson, 'utf8')
  }
  return status
}
