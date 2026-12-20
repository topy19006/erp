import type { D1Database } from './db'
import {
  countActiveDevices,
  getTrialGrant,
  insertTrialGrant,
  markTrialTampered,
  touchTrialGrant,
  deactivateDeviceByFingerprint,
  findDevice,
  getLicenseByCode,
  getLicenseById,
  licenseFeatures,
  insertDevice,
  insertLicense,
  logRequest,
  touchDevice,
  type LicenseRow
} from './db'
import { DEFAULT_GRACE_DAYS, PERPETUAL_EXPIRES_AT, signLicense, type LicensePayload, type SignedLicenseFile } from './license'

export interface Env {
  DB: D1Database
  API_KEY: string
  ADMIN_PASSWORD_HASH: string
  SESSION_SECRET: string
  LICENSE_PRIVATE_KEY: string
  ENVIRONMENT?: string
}

export interface RequestMeta {
  now: Date
  ip: string
}

export interface ApiError {
  ok: false
  error: string
  message: string
  /** تفاصيل اختيارية مع بعض الأخطاء (تاريخ الانتهاء/حالة التجربة). */
  expiresAt?: string
  status?: string
}

export type ApiResult = { ok: true; [key: string]: unknown } | ApiError

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** مدة النسخة التجريبية — ١٤ يوم، وتجربة واحدة لكل جهاز. */
export const TRIAL_DAYS = 14

export function generateActivationCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  let body = ''
  for (let i = 0; i < 12; i += 1) body += CODE_ALPHABET[(bytes[i] as number) % CODE_ALPHABET.length]
  return `ALLAM-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`
}

export function normalizeActivationCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = raw.startsWith('ALLAM') ? raw.slice(5) : raw
  if (body.length !== 12) return null
  return `ALLAM-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`
}

export function normalizeFingerprint(input: string): string | null {
  const value = input.trim().toUpperCase()
  if (!/^[A-Z0-9-]{8,64}$/.test(value)) return null
  return value
}

/**
 * بصمة الجهاز بالصيغة اللي البرنامج بيطلّعها: ALLAM-XXXX-XXXX-XXXX-XXXX.
 * بترجع null لو الصيغة غلط، و'' (فاضي) لو المستخدم مسح الخانة (يعني مفيش قفل).
 */
export function parseExpectedFingerprint(input: unknown): string | null | 'invalid' {
  if (input === null || input === undefined) return null
  if (typeof input !== 'string') return 'invalid'
  const compact = input.trim().toUpperCase().replace(/\s+/g, '')
  if (!compact) return null
  const normalized = compact.replace(/-/g, '')
  if (!/^ALLAM[0-9A-F]{16}$/.test(normalized)) return 'invalid'
  const body = normalized.slice(5)
  return `ALLAM-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}-${body.slice(12, 16)}`
}

function todayIso(now: Date): string {
  return now.toISOString().slice(0, 10)
}

function isExpired(license: LicenseRow, now: Date): boolean {
  if (license.kind === 'perpetual') return false
  if (!license.expires_at) return false
  return license.expires_at < todayIso(now)
}

function buildPayload(license: LicenseRow, fingerprint: string, now: Date): LicensePayload {
  return {
    customerName: license.customer_name,
    machineFingerprint: fingerprint,
    issuedAt: todayIso(now),
    expiresAt: license.kind === 'perpetual' ? PERPETUAL_EXPIRES_AT : (license.expires_at ?? PERPETUAL_EXPIRES_AT),
    graceDays: license.grace_days ?? DEFAULT_GRACE_DAYS,
    edition: license.edition || 'standard'
  }
}

async function signedLicenseFor(
  env: Env,
  license: LicenseRow,
  fingerprint: string,
  now: Date
): Promise<SignedLicenseFile> {
  return signLicense(buildPayload(license, fingerprint, now), env.LICENSE_PRIVATE_KEY)
}

export interface ActivateInput {
  code?: unknown
  fingerprint?: unknown
  machineName?: unknown
  appVersion?: unknown
}

export async function activate(
  env: Env,
  input: ActivateInput,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const code = typeof input.code === 'string' ? normalizeActivationCode(input.code) : null
  const fingerprint = typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  if (!code || !fingerprint) {
    return {
      status: 400,
      body: { ok: false, error: 'bad_request', message: 'كود التفعيل أو بصمة الجهاز غير صحيحة' }
    }
  }

  const license = await getLicenseByCode(env.DB, code)
  if (!license) {
    await logRequest(env.DB, {
      ts: meta.now.toISOString(),
      endpoint: 'activate',
      fingerprint,
      ip: meta.ip,
      status: 404,
      reason: 'invalid_code'
    })
    return {
      status: 404,
      body: { ok: false, error: 'invalid_code', message: 'كود التفعيل غير موجود' }
    }
  }

  if (license.status === 'revoked') {
    return {
      status: 403,
      body: { ok: false, error: 'revoked', message: 'هذا الترخيص ملغي' }
    }
  }
  if (license.status === 'suspended') {
    return {
      status: 403,
      body: { ok: false, error: 'suspended', message: 'هذا الترخيص موقوف — تواصل مع المورد' }
    }
  }
  if (isExpired(license, meta.now)) {
    return {
      status: 403,
      body: { ok: false, error: 'expired', message: 'انتهت صلاحية هذا الترخيص' }
    }
  }

  // الكود المقفول على بصمة معيّنة: أي جهاز تاني بيترفض، والمحاولة بتتسجل
  // ببصمة الجهاز الغريب عشان تبان في تفاصيل العميل في اللوحة.
  const expected = license.expected_fingerprint ?? null
  if (expected && expected !== fingerprint) {
    await logRequest(env.DB, {
      ts: meta.now.toISOString(),
      endpoint: 'activate',
      license_id: license.id,
      fingerprint,
      ip: meta.ip,
      status: 403,
      reason: 'fingerprint_mismatch'
    })
    return {
      status: 403,
      body: {
        ok: false,
        error: 'fingerprint_mismatch',
        message: 'الكود ده مقفول على جهاز العميل ومش شغال على الجهاز ده — تواصل مع المورد'
      }
    }
  }

  const machineName = typeof input.machineName === 'string' ? input.machineName.slice(0, 120) : null
  const appVersion = typeof input.appVersion === 'string' ? input.appVersion.slice(0, 40) : null
  const nowIso = meta.now.toISOString()

  const existing = await findDevice(env.DB, license.id, fingerprint)
  if (existing) {
    await touchDevice(env.DB, existing.id, nowIso, appVersion, machineName)
  } else {
    const active = await countActiveDevices(env.DB, license.id)
    if (active >= license.max_devices) {
      await logRequest(env.DB, {
        ts: nowIso,
        endpoint: 'activate',
        license_id: license.id,
        fingerprint,
        ip: meta.ip,
        status: 403,
        reason: 'device_limit'
      })
      return {
        status: 403,
        body: {
          ok: false,
          error: 'device_limit',
          message: `الترخيص مربوط بعدد أجهزة (${license.max_devices}) — لازم نفكّ ربط جهاز قديم الأول`
        }
      }
    }
    await insertDevice(env.DB, {
      id: crypto.randomUUID(),
      license_id: license.id,
      fingerprint,
      machine_name: machineName,
      app_version: appVersion,
      activated_at: nowIso,
      last_seen_at: nowIso
    })
  }

  const signed = await signedLicenseFor(env, license, fingerprint, meta.now)
  await logRequest(env.DB, {
    ts: nowIso,
    endpoint: 'activate',
    license_id: license.id,
    fingerprint,
    ip: meta.ip,
    status: 200,
    reason: 'activated'
  })

  return {
    status: 200,
    body: {
      ok: true,
      license: signed,
      licenseId: license.id,
      customerName: license.customer_name,
      kind: license.kind,
      status: license.status,
      expiresAt: license.kind === 'perpetual' ? null : license.expires_at,
      serverTime: nowIso
    }
  }
}

export interface HeartbeatInput {
  licenseId?: unknown
  fingerprint?: unknown
  appVersion?: unknown
}

export async function heartbeat(
  env: Env,
  input: HeartbeatInput,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const licenseId = typeof input.licenseId === 'string' ? input.licenseId : null
  const fingerprint = typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  if (!licenseId || !fingerprint) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'بيانات ناقصة' } }
  }

  const license = await getLicenseById(env.DB, licenseId)
  if (!license) {
    await logRequest(env.DB, {
      ts: meta.now.toISOString(),
      endpoint: 'heartbeat',
      license_id: licenseId,
      fingerprint,
      ip: meta.ip,
      status: 404,
      reason: 'unknown_license'
    })
    return {
      status: 404,
      body: { ok: false, error: 'unknown_license', message: 'الترخيص غير معروف على السيرفر' }
    }
  }

  const device = await findDevice(env.DB, license.id, fingerprint)
  const nowIso = meta.now.toISOString()
  if (!device || device.deactivated_at) {
    await logRequest(env.DB, {
      ts: nowIso,
      endpoint: 'heartbeat',
      license_id: license.id,
      fingerprint,
      ip: meta.ip,
      status: 409,
      reason: 'device_deactivated'
    })
    return {
      status: 409,
      body: {
        ok: false,
        error: 'device_deactivated',
        message: 'هذا الجهاز اتفكّ ربطه من الترخيص'
      }
    }
  }

  await touchDevice(
    env.DB,
    device.id,
    nowIso,
    typeof input.appVersion === 'string' ? input.appVersion.slice(0, 40) : null,
    null
  )

  const state =
    license.status === 'revoked'
      ? 'revoked'
      : license.status === 'suspended'
        ? 'suspended'
        : isExpired(license, meta.now)
          ? 'expired'
          : 'active'

  const signed =
    state === 'active' ? await signedLicenseFor(env, license, fingerprint, meta.now) : null

  await logRequest(env.DB, {
    ts: nowIso,
    endpoint: 'heartbeat',
    license_id: license.id,
    fingerprint,
    ip: meta.ip,
    status: 200,
    reason: state
  })

  return {
    status: 200,
    body: {
      ok: true,
      licenseId: license.id,
      status: state,
      kind: license.kind,
      expiresAt: license.kind === 'perpetual' ? null : license.expires_at,
      license: signed,
      features: licenseFeatures(license),
      graceDays: clampGraceDays(license.grace_days),
      serverTime: nowIso
    }
  }
}

export interface DeactivateInput {
  licenseId?: unknown
  fingerprint?: unknown
}

export async function deactivate(
  env: Env,
  input: DeactivateInput,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const licenseId = typeof input.licenseId === 'string' ? input.licenseId : null
  const fingerprint = typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  if (!licenseId || !fingerprint) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'بيانات ناقصة' } }
  }
  const license = await getLicenseById(env.DB, licenseId)
  if (!license) {
    return { status: 404, body: { ok: false, error: 'unknown_license', message: 'الترخيص غير معروف' } }
  }
  const nowIso = meta.now.toISOString()
  await deactivateDeviceByFingerprint(env.DB, license.id, fingerprint, nowIso)
  await logRequest(env.DB, {
    ts: nowIso,
    endpoint: 'deactivate',
    license_id: license.id,
    fingerprint,
    ip: meta.ip,
    status: 200,
    reason: 'deactivated'
  })
  return { status: 200, body: { ok: true, licenseId: license.id, deactivatedAt: nowIso } }
}


/* ==================== النسخة التجريبية ==================== */

function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export interface StartTrialInput {
  fingerprint?: unknown
  machineName?: unknown
  appVersion?: unknown
}

/**
 * أول تشغيل: بيسجّل تجربة ١٤ يوم مربوطة ببصمة الجهاز ويطلّع ترخيص موقّع.
 * أي طلب تاني بنفس البصمة بيترفض — تجربة واحدة لكل جهاز، حتى لو مسح بياناته.
 */
export async function startTrial(
  env: Env,
  input: StartTrialInput,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const fingerprint =
    typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  if (!fingerprint) {
    return {
      status: 400,
      body: { ok: false, error: 'bad_request', message: 'بصمة الجهاز غير صحيحة' }
    }
  }

  const today = todayIso(meta.now)
  const nowIso = meta.now.toISOString()
  const existing = await getTrialGrant(env.DB, fingerprint)

  if (existing) {
    const expired = existing.status !== 'active' || existing.expires_at < today
    await touchTrialGrant(env.DB, fingerprint, nowIso)
    await logRequest(env.DB, {
      ts: nowIso,
      endpoint: 'trial',
      license_id: existing.license_id,
      fingerprint,
      ip: meta.ip,
      status: 409,
      reason: expired ? 'trial_expired' : 'trial_already_used'
    })
    return {
      status: 409,
      body: {
        ok: false,
        error: expired ? 'trial_expired' : 'trial_already_used',
        message: expired
          ? 'النسخة التجريبية لهذا الجهاز انتهت — محتاج ترخيص'
          : 'النسخة التجريبية اتعملت على هذا الجهاز قبل كده',
        expiresAt: existing.expires_at,
        status: existing.status
      }
    }
  }

  const issuedAt = today
  const expiresAt = addDaysIso(issuedAt, TRIAL_DAYS)
  const licenseId = `lic_${crypto.randomUUID()}`
  const license: LicenseRow = {
    id: licenseId,
    code: generateActivationCode(),
    customer_name: 'نسخة تجريبية',
    contact: null,
    note: 'تجربة ١٤ يوم — تجربة واحدة لكل جهاز',
    edition: 'trial',
    kind: 'trial',
    status: 'active',
    issued_at: issuedAt,
    expires_at: expiresAt,
    grace_days: 0,
    max_devices: 1,
    expected_fingerprint: fingerprint,
    created_at: nowIso,
    updated_at: nowIso
  }
  await insertLicense(env.DB, license)
  await insertDevice(env.DB, {
    id: crypto.randomUUID(),
    license_id: licenseId,
    fingerprint,
    machine_name: typeof input.machineName === 'string' ? input.machineName.slice(0, 120) : null,
    app_version: typeof input.appVersion === 'string' ? input.appVersion.slice(0, 40) : null,
    activated_at: nowIso,
    last_seen_at: nowIso
  })
  await insertTrialGrant(env.DB, {
    fingerprint,
    license_id: licenseId,
    issued_at: issuedAt,
    expires_at: expiresAt,
    last_seen_at: nowIso,
    status: 'active',
    tamper_kind: null,
    tamper_at: null
  })

  const signed = await signedLicenseFor(env, license, fingerprint, meta.now)
  await logRequest(env.DB, {
    ts: nowIso,
    endpoint: 'trial',
    license_id: licenseId,
    fingerprint,
    ip: meta.ip,
    status: 200,
    reason: 'trial_started'
  })

  return {
    status: 200,
    body: {
      ok: true,
      license: signed,
      licenseId,
      expiresAt,
      trialDays: TRIAL_DAYS,
      serverTime: nowIso
    }
  }
}

export interface TrialStatusInput {
  fingerprint?: unknown
}

/** حالة تجربة الجهاز من غير ما ندي تجربة جديدة — البرنامج بيسأل ده لما النت يبقى موجود. */
export async function trialStatus(
  env: Env,
  input: TrialStatusInput,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const fingerprint =
    typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  if (!fingerprint) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'بصمة غير صحيحة' } }
  }
  const grant = await getTrialGrant(env.DB, fingerprint)
  if (!grant) {
    return { status: 200, body: { ok: true, known: false, serverTime: meta.now.toISOString() } }
  }
  const today = todayIso(meta.now)
  await touchTrialGrant(env.DB, fingerprint, meta.now.toISOString())
  const expired = grant.status !== 'active' || grant.expires_at < today
  return {
    status: 200,
    body: {
      ok: true,
      known: true,
      licenseId: grant.license_id,
      status: expired ? (grant.status === 'tampered' ? 'tampered' : 'expired') : 'active',
      expiresAt: grant.expires_at,
      tamperKind: grant.tamper_kind,
      serverTime: meta.now.toISOString()
    }
  }
}

export interface TamperInput {
  fingerprint?: unknown
  licenseId?: unknown
  kind?: unknown
  detail?: unknown
}

/** أي محاولة تلاعب من البرنامج بتتسجل هنا وبتظهر في تفاصيل العميل في اللوحة. */
export async function reportTamper(
  env: Env,
  input: TamperInput,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const fingerprint =
    typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  if (!fingerprint) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'بصمة غير صحيحة' } }
  }
  const kind = typeof input.kind === 'string' ? input.kind.slice(0, 60) : 'unknown'
  const grant = await getTrialGrant(env.DB, fingerprint)
  const licenseId =
    grant?.license_id ??
    (typeof input.licenseId === 'string' ? input.licenseId.slice(0, 80) : null)

  if (grant) {
    await markTrialTampered(env.DB, fingerprint, kind, meta.now.toISOString())
  }
  await logRequest(env.DB, {
    ts: meta.now.toISOString(),
    endpoint: 'tamper',
    license_id: licenseId,
    fingerprint,
    ip: meta.ip,
    status: 200,
    reason: kind
  })
  return { status: 200, body: { ok: true } }
}

/**
 * بلاغ إن العميل دخل الوضع المحدود (خلصت مهلة الأوفلاين).
 * بيتسجل في اللوحة عشان نعرف مين نتّه بيقطع، وبيرجّع حالة الترخيص الحالية
 * لو العميل بعت رقم الترخيص — عشان يعرف إن الترخيص اتوقف أو اتجدد.
 */
export async function reportLimited(
  env: Env,
  input: Record<string, unknown>,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const fingerprint =
    typeof input.fingerprint === 'string' ? normalizeFingerprint(input.fingerprint) : null
  const licenseId = typeof input.licenseId === 'string' ? input.licenseId.slice(0, 80) : null
  const lastContactAt = typeof input.lastContactAt === 'string' ? input.lastContactAt : null
  const graceDays = clampGraceDays(typeof input.graceDays === 'number' ? input.graceDays : null)

  await logRequest(env.DB, {
    ts: meta.now.toISOString(),
    endpoint: 'limited',
    license_id: licenseId,
    fingerprint,
    ip: meta.ip,
    status: 200,
    reason: lastContactAt ? `offline_since_${lastContactAt.slice(0, 10)}_grace_${graceDays}` : 'offline_limited'
  })

  const license = licenseId ? await getLicenseById(env.DB, licenseId) : null
  const state = !license
    ? null
    : license.status === 'revoked'
      ? 'revoked'
      : license.status === 'suspended'
        ? 'suspended'
        : isExpired(license, meta.now)
          ? 'expired'
          : 'active'

  return {
    status: 200,
    body: {
      ok: true,
      status: state,
      serverTime: meta.now.toISOString()
    }
  }
}

/** مهلة الأوفلاين للترخيص: ١..٣٠ يوم، والافتراضي ٧. */
function clampGraceDays(value: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 7
  return Math.min(Math.floor(value), 30)
}
