import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import os from 'os'
import type {
  LicenseActivationError,
  LicenseActivationResult,
  LicenseFeature,
  LicenseStatus
} from '@shared/contracts'
import { ALL_LICENSE_FEATURES } from '@shared/contracts'
import {
  ACTIVATION_TIMEOUT_MS,
  EARLY_REFRESH_DAYS,
  HEARTBEAT_INTERVAL_HOURS,
  HEARTBEAT_TIMEOUT_MS,
  LICENSE_API_BASE,
  LICENSE_CLIENT_KEY,
  OFFLINE_LIMIT_DAYS,
  OFFLINE_LIMIT_MAX_DAYS,
  OFFLINE_WARN_DAYS,
  SUSPENSION_GRACE_DAYS
} from '@shared/licenseConfig'
import { APP_VERSION } from '@shared/constants'
import { getMachineFingerprint, loadLicenseFromFile, saveAndVerifyLicenseFile } from './license'

const DAY_MS = 24 * 60 * 60 * 1000

/** مفاتيح الميزات المعروفة — أي حاجة تانية بتتجاهل. */
function parseFeatures(value: unknown): LicenseFeature[] {
  if (!Array.isArray(value)) return [...ALL_LICENSE_FEATURES]
  return value.filter(
    (item): item is LicenseFeature =>
      typeof item === 'string' && (ALL_LICENSE_FEATURES as string[]).includes(item)
  )
}

/** مهلة الأوفلاين للترخيص: ١..٣٠ يوم، والافتراضي ٧. */
function clampGraceDays(value: unknown): number {
  const days = typeof value === 'number' ? Math.floor(value) : Number.NaN
  if (!Number.isFinite(days) || days <= 0) return OFFLINE_LIMIT_DAYS
  return Math.min(days, OFFLINE_LIMIT_MAX_DAYS)
}

/** كل قد إيه بنعيد جلب كتالوج الخطط من السيرفر. */
const PLANS_CACHE_MS = 6 * 60 * 60 * 1000
const PLANS_TIMEOUT_MS = 6000

export type CloudLicenseKind = 'trial' | 'annual' | 'perpetual'
export type CloudServerStatus = 'active' | 'suspended' | 'revoked'

export interface CloudLicenseState {
  licenseId: string
  kind: CloudLicenseKind
  apiBase: string
  activatedAt: string
  /** آخر اتصال ناجح بالسيرفر — الأساس اللي بنحسب عليه مهلة الأوفلاين. */
  lastContactAt: string | null
  serverStatus: CloudServerStatus
  statusChangedAt: string | null
  /** الميزات اللي السيرفر قال إنها مفتوحة للترخيص ده. */
  features: LicenseFeature[]
  /** مهلة الأوفلاين بالخصوص للترخيص ده (السيرفر بيبعتها، الافتراضي ٧). */
  graceDays: number
  /** آخر مرة بلّغنا السيرفر إن الجهاز دخل الوضع المحدود (عشان تبان في اللوحة). */
  limitedReportedAt: string | null
}

export function cloudStatePath(licensePath: string): string {
  return join(dirname(licensePath), 'cloud-license.json')
}

export function readCloudState(licensePath: string): CloudLicenseState | null {
  const path = cloudStatePath(licensePath)
  if (!existsSync(path)) return null
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<CloudLicenseState>
    if (!parsed || typeof parsed.licenseId !== 'string' || !parsed.licenseId) return null
    const kind: CloudLicenseKind =
      parsed.kind === 'trial' || parsed.kind === 'perpetual' ? parsed.kind : 'annual'
    const serverStatus: CloudServerStatus =
      parsed.serverStatus === 'suspended' || parsed.serverStatus === 'revoked'
        ? parsed.serverStatus
        : 'active'
    return {
      licenseId: parsed.licenseId,
      kind,
      apiBase:
        typeof parsed.apiBase === 'string' && parsed.apiBase ? parsed.apiBase : LICENSE_API_BASE,
      activatedAt:
        typeof parsed.activatedAt === 'string' ? parsed.activatedAt : new Date().toISOString(),
      lastContactAt: typeof parsed.lastContactAt === 'string' ? parsed.lastContactAt : null,
      serverStatus,
      statusChangedAt: typeof parsed.statusChangedAt === 'string' ? parsed.statusChangedAt : null,
      features: parseFeatures(parsed.features),
      graceDays: clampGraceDays(parsed.graceDays),
      limitedReportedAt:
        typeof parsed.limitedReportedAt === 'string' ? parsed.limitedReportedAt : null
    }
  } catch {
    return null
  }
}

export function writeCloudState(licensePath: string, state: CloudLicenseState): void {
  const path = cloudStatePath(licensePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(state, null, 2), 'utf8')
}

export function clearCloudState(licensePath: string): void {
  const path = cloudStatePath(licensePath)
  if (existsSync(path)) rmSync(path, { force: true })
}

function resolveApiBase(state?: CloudLicenseState | null): string {
  const fromEnv = process.env.ALLAM_LICENSE_API
  const base = fromEnv || state?.apiBase || LICENSE_API_BASE
  return base.replace(/\/+$/, '')
}

interface JsonResponse {
  status: number
  data: Record<string, unknown> | null
  network: boolean
}

async function postJson(
  apiBase: string,
  path: string,
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<JsonResponse> {
  try {
    const response = await fetch(`${apiBase}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': LICENSE_CLIENT_KEY
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    })
    let data: Record<string, unknown> | null = null
    try {
      data = (await response.json()) as Record<string, unknown>
    } catch {
      data = null
    }
    return { status: response.status, data, network: false }
  } catch {
    return { status: 0, data: null, network: true }
  }
}

const ACTIVATION_ERRORS: Record<string, LicenseActivationError> = {
  invalid_code: 'invalid_code',
  device_limit: 'device_limit',
  fingerprint_mismatch: 'fingerprint_mismatch',
  suspended: 'suspended',
  revoked: 'revoked',
  expired: 'expired',
  rate_limited: 'rate_limited'
}

/**
 * تفعيل بكود: بيسأل السيرفر، والسيرفر بيرد بترخيص موقّع مربوط ببصمة الجهاز.
 * الترخيص بيتحقق محليًا بنفس الكود القديم قبل ما يتخزن — يعني حتى لو الرد
 * اتلعب فيه في الطريق، الملف مش هيتقبل.
 */
export async function activateWithCode(options: {
  licensePath: string
  code: string
  apiBase?: string
  appVersion?: string
}): Promise<LicenseActivationResult> {
  const apiBase = resolveApiBase(options.apiBase ? { apiBase: options.apiBase } as CloudLicenseState : null)
  if (!apiBase) {
    return { ok: false, error: 'not_configured' }
  }

  const fingerprint = getMachineFingerprint()
  const response = await postJson(
    apiBase,
    '/v1/activate',
    {
      code: options.code.trim(),
      fingerprint,
      machineName: os.hostname(),
      appVersion: options.appVersion ?? APP_VERSION
    },
    ACTIVATION_TIMEOUT_MS
  )

  if (response.network) return { ok: false, error: 'network' }
  if (response.status === 401) return { ok: false, error: 'server_error' }
  if (response.status === 429) return { ok: false, error: 'rate_limited' }

  const data = response.data
  if (!data || data.ok !== true) {
    const code = typeof data?.error === 'string' ? data.error : ''
    return { ok: false, error: ACTIVATION_ERRORS[code] ?? 'server_error' }
  }

  const licenseId = typeof data.licenseId === 'string' ? data.licenseId : ''
  const kind: CloudLicenseKind =
    data.kind === 'trial' || data.kind === 'perpetual' ? data.kind : 'annual'
  const licenseJson = JSON.stringify(data.license ?? null)

  const status = saveAndVerifyLicenseFile(options.licensePath, licenseJson)
  if (!status.allowed) {
    return { ok: false, error: 'malformed_response', status }
  }

  const nowIso = new Date().toISOString()
  writeCloudState(options.licensePath, {
    licenseId,
    kind,
    apiBase,
    activatedAt: nowIso,
    lastContactAt: nowIso,
    serverStatus: 'active',
    statusChangedAt: null,
    features: [...ALL_LICENSE_FEATURES],
    graceDays: OFFLINE_LIMIT_DAYS,
    limitedReportedAt: null
  })

  return { ok: true, status }
}

type HeartbeatOutcome = 'active' | 'suspended' | 'revoked' | 'network' | 'unknown'

async function heartbeatOnce(
  licensePath: string,
  state: CloudLicenseState,
  appVersion: string,
  now: Date = new Date()
): Promise<HeartbeatOutcome> {
  const apiBase = resolveApiBase(state)
  const response = await postJson(
    apiBase,
    '/v1/heartbeat',
    {
      licenseId: state.licenseId,
      fingerprint: getMachineFingerprint(),
      appVersion
    },
    HEARTBEAT_TIMEOUT_MS
  )

  if (response.network) return 'network'
  const nowIso = now.toISOString()

  // السيرفر مش عارف الترخيص: منقفلش العميل بسبب ده — الترخيص المحلي سليم
  // ومتوقّع، والإيقاف الحقيقي بيتم بحالة suspended مش بالحذف.
  if (response.status === 404) return 'unknown'

  if (response.status === 409) {
    writeCloudState(licensePath, {
      ...state,
      serverStatus: 'suspended',
      statusChangedAt: nowIso,
      lastContactAt: nowIso
    })
    return 'suspended'
  }

  const data = response.data
  if (!data || data.ok !== true) return 'network'

  const serverStatus =
    data.status === 'suspended' ? 'suspended' : data.status === 'revoked' ? 'revoked' : 'active'

  if (serverStatus !== 'active') {
    writeCloudState(licensePath, {
      ...state,
      serverStatus,
      statusChangedAt:
        state.serverStatus === serverStatus ? state.statusChangedAt ?? nowIso : nowIso,
      lastContactAt: nowIso
    })
    return serverStatus
  }

  if (data.license && typeof data.license === 'object') {
    saveAndVerifyLicenseFile(licensePath, JSON.stringify(data.license))
  }

  const kind: CloudLicenseKind =
    data.kind === 'trial' || data.kind === 'perpetual' ? data.kind : state.kind

  writeCloudState(licensePath, {
    ...state,
    kind,
    features: parseFeatures(data.features),
    graceDays: clampGraceDays(data.graceDays),
    limitedReportedAt: null,
    serverStatus: 'active',
    statusChangedAt: null,
    lastContactAt: nowIso
  })
  return 'active'
}

function shouldHeartbeat(
  state: CloudLicenseState,
  local: LicenseStatus,
  now: Date
): boolean {
  if (!state.lastContactAt) return true
  const last = Date.parse(state.lastContactAt)
  if (!Number.isFinite(last)) return true
  if (now.getTime() - last >= HEARTBEAT_INTERVAL_HOURS * 60 * 60 * 1000) return true
  if (local.expiresAt) {
    const expiry = Date.parse(`${local.expiresAt}T23:59:59.999Z`)
    if (Number.isFinite(expiry) && expiry - now.getTime() <= EARLY_REFRESH_DAYS * DAY_MS) {
      return true
    }
  }
  return false
}

function withCloudState(
  base: LicenseStatus,
  overrides: Partial<LicenseStatus>
): LicenseStatus {
  return {
    machineFingerprint: base.machineFingerprint,
    customerName: base.customerName,
    expiresAt: base.expiresAt,
    ...overrides
  } as LicenseStatus
}

function buildStatus(
  state: CloudLicenseState,
  local: LicenseStatus,
  now: Date
): LicenseStatus {
  return { ...buildStatusInner(state, local, now), features: state.features }
}

function buildStatusInner(
  state: CloudLicenseState,
  local: LicenseStatus,
  now: Date
): LicenseStatus {
  if (state.serverStatus === 'revoked') {
    return withCloudState(local, {
      status: 'suspended',
      allowed: false,
      messageKey: 'license.status.revoked'
    })
  }

  if (state.serverStatus === 'suspended') {
    const since = Date.parse(state.statusChangedAt ?? '')
    const graceEnd = (Number.isFinite(since) ? since : now.getTime()) + SUSPENSION_GRACE_DAYS * DAY_MS
    if (now.getTime() <= graceEnd) {
      return withCloudState(local, {
        status: 'suspended_grace',
        allowed: true,
        graceDaysRemaining: Math.max(1, Math.ceil((graceEnd - now.getTime()) / DAY_MS)),
        messageKey: 'license.status.suspendedGrace'
      })
    }
    return withCloudState(local, {
      status: 'suspended',
      allowed: false,
      messageKey: 'license.status.suspended'
    })
  }

  if (!local.allowed) return local

  // الدائم بيتحقق محليًا للأبد — مهلة الأوفلاين مش بتخصه.
  if (state.kind === 'perpetual') return local

  // فشل الاتصال بالسيرفر (نت مقطوع، السيرفر وقع، عنوان غلط) **مش** سبب للإقفال.
  // القفل بيحصل بس لما السيرفر يرد صريح إن الترخيص موقوف أو ملغي — فوق.
  // اللي بيفضل هنا: تنبيه إن الجهاز بقاله مدة طويلة من غير اتصال، والبرنامج
  // شغال عادي. العميل اللي مش بيوصل نت خالص بيشتغل للآخر — ده اختيار مقصود:
  // مصنع مش هيقف عشان سيرفر تراخيص.
  const last = state.lastContactAt ? Date.parse(state.lastContactAt) : NaN
  const offlineDays = Number.isFinite(last) ? (now.getTime() - last) / DAY_MS : 0
  const graceDays = clampGraceDays(state.graceDays)

  // خلصت مهلة الأوفلاين: وضع محدود — قراءة فقط، مش قفل. الشغل المحفوظ
  // والتقارير شغالين، وأي إدخال جديد بيترفض لحد ما الترخيص يتأكد من السيرفر.
  if (Number.isFinite(last) && offlineDays >= graceDays) {
    return withCloudState(local, {
      status: 'offline_limited',
      allowed: true,
      readOnly: true,
      messageKey: 'license.status.offlineLimited'
    })
  }

  // قربت تخلص المهلة: تنبيه والبرنامج شغال عادي.
  if (Number.isFinite(last) && offlineDays >= Math.min(OFFLINE_WARN_DAYS, graceDays)) {
    return withCloudState(local, {
      status: 'offline_warning',
      allowed: local.allowed,
      messageKey: 'license.status.offlineWarning'
    })
  }

  return local
}

/**
 * حالة الترخيص لما يكون فيه ترخيص سحابي متفعّل.
 *
 * بيرجّع null لو مفيش ترخيص سحابي على الجهاز — ساعتها البرنامج بيرجع للمسار
 * القديم بالحرف (ملف ترخيص أوفلاين أو النسخة التجريبية).
 */
export async function resolveCloudLicenseStatus(options: {
  licensePath: string
  graceDays: number
  appVersion?: string
  now?: Date
}): Promise<LicenseStatus | null> {
  const now = options.now ?? new Date()
  let state = readCloudState(options.licensePath)
  if (!state) return null

  let local = loadLicenseFromFile(options.licensePath, options.graceDays)

  // الترخيص الدائم بيتحقق محليًا للأبد ومش محتاج نت.
  if (state.kind === 'perpetual') {
    return buildStatus(state, local, now)
  }

  if (shouldHeartbeat(state, local, now)) {
    const outcome = await heartbeatOnce(
      options.licensePath,
      state,
      options.appVersion ?? APP_VERSION,
      now
    )
    if (outcome !== 'network' && outcome !== 'unknown') {
      state = readCloudState(options.licensePath) ?? state
      local = loadLicenseFromFile(options.licensePath, options.graceDays)
    }
  }

  const status = buildStatus(state, local, now)
  if (status.readOnly) {
    await reportLimitedMode(options.licensePath, state, now)
  }
  return status
}

/**
 * بلاغ «دخلت الوضع المحدود» — بيتسجل في اللوحة عشان محمد يعرف إن نت العميل
 * بيقطع. مرة واحدة كل ٢٠ ساعة، وbest-effort: مفيش نت = مفيش بلاغ، والبرنامج
 * مش بيتأثر.
 */
async function reportLimitedMode(
  licensePath: string,
  state: CloudLicenseState,
  now: Date
): Promise<void> {
  const last = state.limitedReportedAt ? Date.parse(state.limitedReportedAt) : NaN
  if (Number.isFinite(last) && now.getTime() - last < 20 * 60 * 60 * 1000) return
  const response = await postJson(
    resolveApiBase(state),
    '/v1/limited',
    {
      licenseId: state.licenseId,
      fingerprint: getMachineFingerprint(),
      lastContactAt: state.lastContactAt,
      graceDays: clampGraceDays(state.graceDays)
    },
    HEARTBEAT_TIMEOUT_MS
  )
  if (response.network || response.status === 0) return
  const fresh = readCloudState(licensePath)
  if (fresh) writeCloudState(licensePath, { ...fresh, limitedReportedAt: now.toISOString() })
}

export interface LicenseGateState {
  /** البرنامج في وضع القراءة فقط (خلصت مهلة الأوفلاين). */
  readOnly: boolean
  /** الميزات المفتوحة للترخيص. */
  features: LicenseFeature[]
}

/**
 * حالة البوابة بدون أي شبكة — بتتقرأ من ملف حالة السحابة.
 * بتستخدمها طبقة الأوامر عشان ترفض أي إدخال جديد في الوضع المحدود.
 */
export function readLicenseGate(licensePath: string, now: Date = new Date()): LicenseGateState {
  const state = readCloudState(licensePath)
  if (!state) return { readOnly: false, features: [...ALL_LICENSE_FEATURES] }
  if (state.kind === 'perpetual') return { readOnly: false, features: state.features }
  const last = state.lastContactAt ? Date.parse(state.lastContactAt) : NaN
  const offlineDays = Number.isFinite(last) ? (now.getTime() - last) / DAY_MS : 0
  return {
    readOnly: Number.isFinite(last) && offlineDays >= clampGraceDays(state.graceDays),
    features: state.features
  }
}

/** تفعيل ترخيص أوفلاين (ملف) بيلغي حالة السحابة القديمة عشان مساراته ما تتداخلش. */
export function detachCloudLicense(licensePath: string): void {
  clearCloudState(licensePath)
}


/* ==================== كتالوج الخطط والأسعار ==================== */

export interface LicensePlan {
  /** daily | monthly | quarterly | yearly | perpetual */
  key: string
  /** الاسم العربي اللي بيتعرض للعميل. */
  nameAr: string
  /** مدة الخطة بالأيام — null للدائم. */
  days: number | null
  /** السعر بالجنيه قبل الضريبة. */
  price: number
}

export interface LicensePlansPayload {
  plans: LicensePlan[]
  currency: string
  /** نسبة الضريبة (0.14 = ١٤٪). */
  vatRate: number
  /** وقت آخر جلب ناجح من السيرفر. */
  fetchedAt: string
  /** true لو الأرقام دي من كاش قديم لأن السيرفر مش متاح. */
  stale: boolean
}

let plansCache: { at: number; payload: LicensePlansPayload } | null = null

function parsePlansPayload(raw: Record<string, unknown>): LicensePlansPayload | null {
  const list = Array.isArray(raw.plans) ? raw.plans : null
  if (!list) return null
  const plans: LicensePlan[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const key = typeof row.key === 'string' ? row.key : ''
    const price = typeof row.price === 'number' ? row.price : Number(row.price)
    const daysRaw = row.days === null || row.days === undefined ? null : Number(row.days)
    if (!key || !Number.isFinite(price)) continue
    plans.push({
      key,
      nameAr: typeof row.name_ar === 'string' ? row.name_ar : key,
      days: daysRaw === null || !Number.isFinite(daysRaw) ? null : daysRaw,
      price
    })
  }
  if (!plans.length) return null
  return {
    plans,
    currency: typeof raw.currency === 'string' ? raw.currency : 'EGP',
    vatRate: typeof raw.vat_rate === 'number' ? raw.vat_rate : 0.14,
    fetchedAt: new Date().toISOString(),
    stale: false
  }
}

/**
 * أسعار الخطط من السيرفر — المصدر الوحيد عشان الأرقام ما تتكرر في مكانين.
 *
 * الكاش ٦ ساعات. لو الشبكة فشلت: بنرجّع آخر نسخة محفوظة (stale=true) لو موجودة،
 * وإلا null — والواجهة ساعتها بتستخدم الأرقام المحفوظة جواها.
 */
export async function getLicensePlans(options?: {
  apiBase?: string
  now?: Date
  force?: boolean
}): Promise<LicensePlansPayload | null> {
  const now = options?.now ?? new Date()
  const cached = plansCache
  if (!options?.force && cached && now.getTime() - cached.at < PLANS_CACHE_MS) {
    return cached.payload
  }

  const apiBase = resolveApiBase(
    options?.apiBase ? ({ apiBase: options.apiBase } as CloudLicenseState) : null
  )
  if (!apiBase) return cached?.payload ?? null

  try {
    const response = await fetch(`${apiBase}/plans`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(PLANS_TIMEOUT_MS)
    })
    if (!response.ok) throw new Error('plans_http_' + response.status)
    const raw = (await response.json()) as Record<string, unknown>
    const payload = parsePlansPayload(raw)
    if (!payload) throw new Error('plans_malformed')
    plansCache = { at: now.getTime(), payload }
    return payload
  } catch {
    if (cached) return { ...cached.payload, stale: true }
    return null
  }
}

/** مسح الكاش — للاختبارات. */
export function clearPlansCache(): void {
  plansCache = null
}
