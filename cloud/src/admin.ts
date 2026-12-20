import {
  deactivateDeviceByFingerprint,
  deactivateDeviceById,
  getLicenseById,
  LICENSE_FEATURES,
  licenseFeatures,
  listAttentionEvents,
  updateLicenseFeatures,
  type LicenseFeatureKey,
  getStats,
  globalLog,
  insertDevice,
  insertLicense,
  listDevices,
  listLicenses,
  recentLog,
  updateLicense,
  type LicenseKind,
  type LicenseRow,
  type LicenseState
} from './db'
import { generateActivationCode, parseExpectedFingerprint } from './handlers'
import type { ApiResult, Env, RequestMeta } from './handlers'
import { verifyAdminPassword } from './auth'
import { PERPETUAL_EXPIRES_AT, signLicense } from './license'

const MAX_DAYS = 3650

const FINGERPRINT_PATTERN = /^ALLAM-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/

function normalizeFingerprint(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const fp = value.trim().toUpperCase().replace(/[ \t\n]+/g, '')
  return FINGERPRINT_PATTERN.test(fp) ? fp : null
}

/** خطط المدة اللي بتتعرض في اللوحة، وكل واحدة بتحوّل لكام يوم. */
export const PLAN_DAYS: Record<string, number> = {
  daily: 1,
  monthly: 30,
  quarterly: 90,
  annual: 365,
  perpetual: 0
}

export type PlanName = keyof typeof PLAN_DAYS

function parsePlan(value: unknown): PlanName | null {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return Object.prototype.hasOwnProperty.call(PLAN_DAYS, key) ? (key as PlanName) : null
}

function parsePrice(value: unknown): number | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 0 || n > 100000000) return 'invalid'
  return Math.round(n * 100) / 100
}

function addDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function todayIso(now: Date): string {
  return now.toISOString().slice(0, 10)
}

function asString(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, max)
}

function asInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(Math.trunc(n), min), max)
}

export async function adminLogin(
  env: Env,
  input: { password?: unknown },
  _meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const password = typeof input.password === 'string' ? input.password : ''
  if (!password || !(await verifyAdminPassword(env.ADMIN_PASSWORD_HASH, password))) {
    return { status: 401, body: { ok: false, error: 'bad_credentials', message: 'كلمة السر غير صحيحة' } }
  }
  return { status: 200, body: { ok: true } }
}

export async function adminStats(
  env: Env,
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const stats = await getStats(env.DB, todayIso(meta.now), addDays(todayIso(meta.now), 30))
  return { status: 200, body: { ok: true, stats } }
}

export async function adminListLicenses(
  env: Env,
  query: { q?: string | null; status?: string | null }
): Promise<{ status: number; body: ApiResult }> {
  const items = await listLicenses(env.DB, {
    q: query.q ?? undefined,
    status: query.status ?? undefined
  })
  return {
    status: 200,
    body: {
      ok: true,
      items: items.map((row) => ({
        id: row.id,
        code: row.code,
        customerName: row.customer_name,
        contact: row.contact,
        note: row.note,
        edition: row.edition,
        kind: row.kind,
        status: row.status,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        graceDays: row.grace_days,
        maxDevices: row.max_devices,
        expectedFingerprint: row.expected_fingerprint ?? null,
        plan: row.plan ?? null,
        priceEgp: row.price_egp ?? null,
        devicesActive: row.devices_active,
        lastSeenAt: row.last_seen_at,
        createdAt: row.created_at
      }))
    }
  }
}

export async function adminCreateLicense(
  env: Env,
  input: {
    customerName?: unknown
    contact?: unknown
    note?: unknown
    kind?: unknown
    days?: unknown
    maxDevices?: unknown
    edition?: unknown
    graceDays?: unknown
    expectedFingerprint?: unknown
    plan?: unknown
    priceEgp?: unknown
  },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const customerName = asString(input.customerName, 120)
  if (!customerName) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'اسم العميل مطلوب' } }
  }
  const expected = parseExpectedFingerprint(input.expectedFingerprint)
  if (expected === 'invalid') {
    return {
      status: 400,
      body: {
        ok: false,
        error: 'bad_fingerprint',
        message: 'بصمة الجهاز لازم تكون بالشكل ده: ALLAM-XXXX-XXXX-XXXX-XXXX (أربع مجموعات، كل واحدة ٤ حروف أو أرقام)'
      }
    }
  }
  const kindInput = typeof input.kind === 'string' ? input.kind : 'annual'
  if (!['trial', 'annual', 'perpetual'].includes(kindInput)) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'نوع الترخيص غير معروف' } }
  }
  const plan = parsePlan(input.plan)
  const kind = (plan === 'perpetual' ? 'perpetual' : kindInput) as LicenseKind
  const planDays = plan ? PLAN_DAYS[plan] : null
  const days =
    planDays && planDays > 0 ? planDays : asInt(input.days, kind === 'trial' ? 14 : 365, 1, MAX_DAYS)
  const price = parsePrice(input.priceEgp)
  if (price === 'invalid') {
    return {
      status: 400,
      body: { ok: false, error: 'bad_price', message: 'السعر لازم يكون رقم موجب بالجنيه، أو تسيبه فاضي' }
    }
  }
  const maxDevices = asInt(input.maxDevices, 1, 1, 20)
  const graceDays = asInt(input.graceDays, 7, 0, 90)
  const issuedAt = todayIso(meta.now)
  const expiresAt = kind === 'perpetual' ? PERPETUAL_EXPIRES_AT : addDays(issuedAt, days)
  const nowIso = meta.now.toISOString()

  let code = generateActivationCode()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await env.DB.prepare('SELECT id FROM licenses WHERE code = ?').bind(code).first()
    if (!clash) break
    code = generateActivationCode()
  }

  const row: LicenseRow = {
    id: `lic_${crypto.randomUUID()}`,
    code,
    customer_name: customerName,
    contact: asString(input.contact, 120),
    note: asString(input.note, 500),
    edition: asString(input.edition, 40) ?? 'standard',
    kind,
    status: 'active',
    issued_at: issuedAt,
    expires_at: expiresAt,
    grace_days: graceDays,
    max_devices: maxDevices,
    expected_fingerprint: expected,
    plan,
    price_egp: price,
    created_at: nowIso,
    updated_at: nowIso
  }
  await insertLicense(env.DB, row)
  return {
    status: 201,
    body: {
      ok: true,
      license: {
        id: row.id,
        code: row.code,
        expiresAt: row.expires_at,
        expectedFingerprint: row.expected_fingerprint ?? null,
        plan: row.plan ?? null,
        priceEgp: row.price_egp ?? null
      }
    }
  }
}

/** تغيير البصمة المقفول عليها الترخيص (أو فكّ القفل بخانة فاضية). */
export async function adminSetFingerprint(
  env: Env,
  input: { id?: unknown; expectedFingerprint?: unknown },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const id = asString(input.id)
  if (!id) return { status: 400, body: { ok: false, error: 'bad_request', message: 'معرّف ناقص' } }
  const expected = parseExpectedFingerprint(input.expectedFingerprint)
  if (expected === 'invalid') {
    return {
      status: 400,
      body: {
        ok: false,
        error: 'bad_fingerprint',
        message: 'بصمة الجهاز لازم تكون بالشكل ده: ALLAM-XXXX-XXXX-XXXX-XXXX (أربع مجموعات، كل واحدة ٤ حروف أو أرقام)'
      }
    }
  }
  const license = await getLicenseById(env.DB, id)
  if (!license) return { status: 404, body: { ok: false, error: 'not_found', message: 'الترخيص غير موجود' } }
  const nowIso = meta.now.toISOString()
  await updateLicense(env.DB, id, { expected_fingerprint: expected, updated_at: nowIso })

  // لو البصمة اتغيّرت لجهاز جديد، بنفكّ ربط الأجهزة القديمة عشان الجهاز الجديد
  // يلاقي مكان فاضي بدل ما يترفض بـ device_limit.
  if (expected) {
    const devices = await listDevices(env.DB, id)
    for (const device of devices) {
      if (!device.deactivated_at && device.fingerprint !== expected) {
        await deactivateDeviceByFingerprint(env.DB, id, device.fingerprint, nowIso)
      }
    }
  }

  return { status: 200, body: { ok: true, expectedFingerprint: expected } }
}

/**
 * يولّد ملف ترخيص موقّع (.lic) لبصمة جهاز معيّنة من اللوحة، بمفتاح الـWorker.
 * بيسجّل الترخيص والجهاز في قاعدة البيانات كمان عشان يظهر في القائمة
 * ويتقدر يتجدد/يتلغى زي أي ترخيص تاني.
 */
export async function adminLicenseFile(
  env: Env,
  input: {
    customerName?: unknown
    contact?: unknown
    note?: unknown
    machineFingerprint?: unknown
    kind?: unknown
    days?: unknown
    graceDays?: unknown
  },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const customerName = asString(input.customerName, 120)
  if (!customerName) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'اسم الشركة مطلوب' } }
  }

  const fingerprint = normalizeFingerprint(input.machineFingerprint)
  if (!fingerprint) {
    return {
      status: 400,
      body: {
        ok: false,
        error: 'bad_request',
        message: 'بصمة الجهاز مطلوبة بالشكل ALLAM-XXXX-XXXX-XXXX-XXXX'
      }
    }
  }

  const kindInput = typeof input.kind === 'string' ? input.kind : 'annual'
  if (!['trial', 'annual', 'perpetual'].includes(kindInput)) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'نوع الترخيص غير معروف' } }
  }
  const kind = kindInput as LicenseKind
  const days = asInt(input.days, kind === 'trial' ? 30 : 365, 1, MAX_DAYS)
  const graceDays = asInt(input.graceDays, 7, 0, 90)
  const issuedAt = todayIso(meta.now)
  const expiresAt = kind === 'perpetual' ? PERPETUAL_EXPIRES_AT : addDays(issuedAt, days)
  const nowIso = meta.now.toISOString()

  let code = generateActivationCode()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await env.DB.prepare('SELECT id FROM licenses WHERE code = ?').bind(code).first()
    if (!clash) break
    code = generateActivationCode()
  }

  const row: LicenseRow = {
    id: `lic_${crypto.randomUUID()}`,
    code,
    customer_name: customerName,
    contact: asString(input.contact, 120),
    note: asString(input.note, 500),
    edition: 'standard',
    kind,
    status: 'active',
    issued_at: issuedAt,
    expires_at: expiresAt,
    grace_days: graceDays,
    max_devices: 1,
    created_at: nowIso,
    updated_at: nowIso
  }
  await insertLicense(env.DB, row)
  await insertDevice(env.DB, {
    id: `dev_${crypto.randomUUID()}`,
    license_id: row.id,
    fingerprint,
    machine_name: null,
    app_version: null,
    activated_at: nowIso,
    last_seen_at: null
  })

  const signed = await signLicense(
    { customerName, machineFingerprint: fingerprint, issuedAt, expiresAt, graceDays, edition: 'standard' },
    env.LICENSE_PRIVATE_KEY
  )

  return {
    status: 201,
    body: {
      ok: true,
      license: { id: row.id, code: row.code, expiresAt, fingerprint },
      fileName: `license-${fingerprint}.lic`,
      file: JSON.stringify(signed, null, 2)
    }
  }
}

export async function adminExtend(
  env: Env,
  input: { id?: unknown; days?: unknown; plan?: unknown },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const id = asString(input.id)
  if (!id) return { status: 400, body: { ok: false, error: 'bad_request', message: 'معرّف ناقص' } }
  const license = await getLicenseById(env.DB, id)
  if (!license) return { status: 404, body: { ok: false, error: 'not_found', message: 'الترخيص غير موجود' } }
  if (license.kind === 'perpetual') {
    return {
      status: 400,
      body: { ok: false, error: 'perpetual', message: 'الترخيص الدائم مالوش تاريخ انتهاء يتمدّد' }
    }
  }
  const plan = parsePlan(input.plan)
  const planDays = plan ? PLAN_DAYS[plan] : null
  const days = planDays && planDays > 0 ? planDays : asInt(input.days, 365, 1, MAX_DAYS)
  const today = todayIso(meta.now)
  const base = license.expires_at && license.expires_at > today ? license.expires_at : today
  const expiresAt = addDays(base, days)
  await updateLicense(env.DB, id, {
    expires_at: expiresAt,
    ...(plan ? { plan } : {}),
    updated_at: meta.now.toISOString()
  })
  return { status: 200, body: { ok: true, expiresAt, plan: plan ?? license.plan ?? null } }
}

export async function adminSetStatus(
  env: Env,
  input: { id?: unknown; status?: unknown },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const id = asString(input.id)
  const statusInput = typeof input.status === 'string' ? input.status : ''
  if (!id || !['active', 'suspended', 'revoked'].includes(statusInput)) {
    return { status: 400, body: { ok: false, error: 'bad_request', message: 'بيانات غير صحيحة' } }
  }
  const license = await getLicenseById(env.DB, id)
  if (!license) return { status: 404, body: { ok: false, error: 'not_found', message: 'الترخيص غير موجود' } }
  await updateLicense(env.DB, id, {
    status: statusInput as LicenseState,
    updated_at: meta.now.toISOString()
  })
  return { status: 200, body: { ok: true, status: statusInput } }
}

export async function adminDeactivateDevice(
  env: Env,
  input: { deviceId?: unknown },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const deviceId = asString(input.deviceId)
  if (!deviceId) return { status: 400, body: { ok: false, error: 'bad_request', message: 'معرّف ناقص' } }
  await deactivateDeviceById(env.DB, deviceId, meta.now.toISOString())
  return { status: 200, body: { ok: true } }
}

export async function adminLicenseDetail(
  env: Env,
  id: string
): Promise<{ status: number; body: ApiResult }> {
  const license = await getLicenseById(env.DB, id)
  if (!license) return { status: 404, body: { ok: false, error: 'not_found', message: 'الترخيص غير موجود' } }
  const devices = await listDevices(env.DB, id)
  const log = await recentLog(env.DB, id, 20)
  return {
    status: 200,
    body: {
      ok: true,
      license: {
        id: license.id,
        code: license.code,
        customerName: license.customer_name,
        contact: license.contact,
        note: license.note,
        edition: license.edition,
        kind: license.kind,
        status: license.status,
        issuedAt: license.issued_at,
        expiresAt: license.expires_at,
        graceDays: license.grace_days,
        maxDevices: license.max_devices,
        expectedFingerprint: license.expected_fingerprint ?? null,
        plan: license.plan ?? null,
        priceEgp: license.price_egp ?? null,
        features: licenseFeatures(license),
        createdAt: license.created_at
      },
      devices: devices.map((device) => ({
        id: device.id,
        fingerprint: device.fingerprint,
        machineName: device.machine_name,
        appVersion: device.app_version,
        activatedAt: device.activated_at,
        lastSeenAt: device.last_seen_at,
        deactivatedAt: device.deactivated_at
      })),
      log: log.map((entry) => ({
        ts: entry.ts,
        endpoint: entry.endpoint,
        status: entry.status,
        reason: entry.reason,
        fingerprint: entry.fingerprint
      }))
    }
  }
}

export async function adminLog(
  env: Env,
  limit = 50
): Promise<{ status: number; body: ApiResult }> {
  const entries = await globalLog(env.DB, limit)
  return { status: 200, body: { ok: true, entries } }
}

/** تحديد ميزات الترخيص من اللوحة (تصدير، نسخ احتياطي...). */
export async function adminSetFeatures(
  env: Env,
  input: { id?: unknown; features?: unknown },
  meta: RequestMeta
): Promise<{ status: number; body: ApiResult }> {
  const id = typeof input.id === 'string' ? input.id : ''
  if (!id) return { status: 400, body: { ok: false, error: 'bad_request', message: 'معرّف ناقص' } }
  if (!Array.isArray(input.features)) {
    return {
      status: 400,
      body: { ok: false, error: 'bad_request', message: 'قايمة الميزات مطلوبة' }
    }
  }
  const license = await getLicenseById(env.DB, id)
  if (!license) {
    return { status: 404, body: { ok: false, error: 'not_found', message: 'الترخيص غير موجود' } }
  }
  const picked = input.features.filter(
    (item): item is LicenseFeatureKey =>
      typeof item === 'string' && (LICENSE_FEATURES as readonly string[]).includes(item)
  )
  await updateLicenseFeatures(env.DB, id, picked, meta.now.toISOString())
  return { status: 200, body: { ok: true, features: picked } }
}

/**
 * أحداث محتاجة متابعة: محاولات تلاعب + مرات دخول الترخيص الوضع المحدود
 * (يعني نت العميل بيقطع) — عشان محمد يعرف قبل ما العميل يتصل.
 */
export async function adminAttention(env: Env, limit = 50): Promise<{ status: number; body: ApiResult }> {
  const rows = await listAttentionEvents(env.DB, limit)
  return {
    status: 200,
    body: {
      ok: true,
      events: rows.map((row) => ({
        ts: row.ts,
        kind: row.endpoint,
        licenseId: row.license_id,
        fingerprint: row.fingerprint,
        reason: row.reason
      }))
    }
  }
}
