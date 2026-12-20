import { createHash, verify } from 'crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import os from 'os'
import type { LicenseStatus } from '@shared/contracts'
import { DEFAULT_GRACE_PERIOD_DAYS } from '@shared/constants'

/**
 * Embedded Ed25519 public key (SPKI PEM).
 * Corresponding private key is NEVER shipped in the application.
 */
export const EMBEDDED_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAZ/5nt/Phf9e2hZ2CEQu6GqhyBWg5+AlraFY0a05wJyU=
-----END PUBLIC KEY-----`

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

export function getMachineFingerprint(): string {
  const cpus = os.cpus()
  const cpuModel = cpus[0]?.model ?? 'unknown-cpu'
  const nets = os.networkInterfaces()
  const macs: string[] = []
  for (const list of Object.values(nets)) {
    if (!list) continue
    for (const iface of list) {
      if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
        macs.push(iface.mac.toLowerCase())
      }
    }
  }
  macs.sort()

  const raw = [
    os.platform(),
    os.arch(),
    os.hostname(),
    cpuModel,
    macs[0] ?? 'no-nic'
  ].join('|')

  const hex = createHash('sha256').update(raw).digest('hex').toUpperCase()
  return `ALLAM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`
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
  // مش بيتبعت مع البرنامج). أي بصمة تانية لازم تطابق الجهاز بالحرف.
  const anyMachine = payload.machineFingerprint === ANY_MACHINE_FINGERPRINT

  if (!anyMachine && payload.machineFingerprint !== machineFingerprint) {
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
export function importBundledLicense(
  licensePath: string,
  searchDirs: string[],
  defaultGraceDays = DEFAULT_GRACE_PERIOD_DAYS,
  publicKeyPem?: string
): LicenseStatus | null {
  if (existsSync(licensePath)) return null
  const machineFingerprint = getMachineFingerprint()
  for (const dir of searchDirs) {
    if (!dir) continue
    const candidate = join(dir, 'license.lic')
    if (!existsSync(candidate)) continue
    let content: string
    try {
      content = readFileSync(candidate, 'utf8')
    } catch {
      continue
    }
    const status = verifyLicenseContent(content, { machineFingerprint, defaultGraceDays, publicKeyPem })
    if (!status.allowed) continue
    mkdirSync(dirname(licensePath), { recursive: true })
    writeFileSync(licensePath, content, 'utf8')
    return status
  }
  return null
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
