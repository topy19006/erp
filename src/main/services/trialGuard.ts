import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { execFileSync } from 'child_process'
import type { LicenseStatus } from '@shared/contracts'
import { LICENSE_API_BASE, LICENSE_CLIENT_KEY } from '@shared/licenseConfig'
import { getMachineFingerprint } from './license'

/**
 * حماية النسخة التجريبية.
 *
 * الفكرة: مفيش نت إجباري، فالحماية محلية أولًا وبعدين تحقق من السيرفر لما النت
 * يبقى موجود:
 *
 * 1. التجربة ١٤ يوم، ومرتبطة ببصمة الجهاز.
 * 2. الحالة متخزنة في أكتر من مكان (userData + مجلد مشترك + الريجستري على ويندوز)،
 *    كل نسخة مشفّرة ومختومة بـHMAC بمفتاح مشتق من بصمة الجهاز. أي تعديل أو حذف
 *    لنسخة = تلاعب = التجربة تتقفل.
 * 3. لو الساعة رجعت لورا أكتر من يوم = تلاعب = التجربة تتقفل.
 * 4. السيرفر بيسجّل تجربة واحدة لكل بصمة، وأول ما النت يشتغل البرنامج بيسأله؛
 *    لو السيرفر قال انتهت، بنلتزم بيه حتى لو الملفات المحلية بتقول غير كده.
 * 5. أي محاولة تلاعب بتتبعت للسيرفر وتظهر في اللوحة.
 */

export const TRIAL_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
/** التسامح مع فرق الساعة البسيط (توقيت صيفي/تصحيح يدوي صغير). */
const CLOCK_TOLERANCE_MS = DAY_MS
const STATE_VERSION = 1
const NETWORK_TIMEOUT_MS = 5000

/** سر ثابت في البرنامج — بيمنع نقل الملف لجهاز تاني (مع بصمة الجهاز). */
const APP_SECRET = 'allam-erp-trial-guard-v1-9f2c7a41d8'

export type TamperKind =
  | 'corrupt_copy'
  | 'deleted_copy'
  | 'clock_rollback'
  | 'server_expired'
  | 'server_tampered'
  | 'unknown'

export interface TrialState {
  v: number
  fingerprint: string
  firstRunAt: string
  lastSeenAt: string
  expiresAt: string
  licenseId: string | null
  closed: boolean
  closedReason: TamperKind | null
  /** عدد الأماكن اللي اتكتبت بنجاح — عشان نعرف نسخة ناقصة يعني حذف. */
  copies: number
}

export interface TrialStorage {
  name: string
  read(): string | null
  write(value: string): void
}

export interface TrialGuardOptions {
  storages: TrialStorage[]
  now?: Date
  fingerprint?: string
  apiBase?: string
  /** لو false، البرنامج بيشتغل محلي بحت (اختبارات/تطوير). */
  allowNetwork?: boolean
  fetchImpl?: typeof fetch
  /** استدعاء بعد اكتشاف تلاعب — بيتسجل في اللوحة. */
  onTamper?: (kind: TamperKind, detail: string) => void
  /** أيام التجربة من إعدادات البرنامج — أقصى حاجة ١٤ يوم، و٠ = مفيش تجربة. */
  trialDays?: number
}

/* ---------------------------- التشفير والتوقيع ---------------------------- */

function deriveKeys(fingerprint: string): { encKey: Buffer; macKey: Buffer } {
  return {
    encKey: createHash('sha256').update(`enc|${fingerprint}|${APP_SECRET}`).digest(),
    macKey: createHash('sha256').update(`mac|${fingerprint}|${APP_SECRET}`).digest()
  }
}

export function sealTrialState(state: TrialState, fingerprint: string): string {
  const { encKey, macKey } = deriveKeys(fingerprint)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encKey, iv)
  const plain = Buffer.from(JSON.stringify(state), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  const tag = cipher.getAuthTag()
  const payload = Buffer.concat([iv, tag, ciphertext])
  const mac = createHmac('sha256', macKey).update(payload).digest()
  return `${payload.toString('base64')}.${mac.toString('hex')}`
}

export function openTrialState(sealed: string, fingerprint: string): TrialState | null {
  try {
    const [payloadB64, macHex] = sealed.trim().split('.')
    if (!payloadB64 || !macHex) return null
    const payload = Buffer.from(payloadB64, 'base64')
    const { encKey, macKey } = deriveKeys(fingerprint)
    const expected = createHmac('sha256', macKey).update(payload).digest('hex')
    if (expected.length !== macHex.length) return null
    // مقارنة ثابتة الزمن
    let diff = 0
    for (let i = 0; i < expected.length; i += 1) {
      diff |= expected.charCodeAt(i) ^ macHex.charCodeAt(i)
    }
    if (diff !== 0) return null
    const iv = payload.subarray(0, 12)
    const tag = payload.subarray(12, 28)
    const ciphertext = payload.subarray(28)
    const decipher = createDecipheriv('aes-256-gcm', encKey, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    const parsed = JSON.parse(plain.toString('utf8')) as TrialState
    if (!parsed || parsed.v !== STATE_VERSION || parsed.fingerprint !== fingerprint) return null
    return parsed
  } catch {
    return null
  }
}

/* ------------------------------- أماكن التخزين ------------------------------- */

export function fileTrialStorage(path: string): TrialStorage {
  return {
    name: path,
    read: () => {
      try {
        return existsSync(path) ? readFileSync(path, 'utf8') : null
      } catch {
        return null
      }
    },
    write: (value: string) => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, value, 'utf8')
    }
  }
}

/** نسخة في الريجستري على ويندوز (HKCU) — محتاجة `reg.exe`. */
export function registryTrialStorage(): TrialStorage | null {
  if (process.platform !== 'win32') return null
  const key = 'HKCU\\Software\\ALLAM\\License'
  return {
    name: 'registry:HKCU\\Software\\ALLAM\\License',
    read: () => {
      try {
        const out = execFileSync('reg', ['query', key, '/v', 'Trial'], { encoding: 'utf8' })
        const match = /Trial\s+REG_SZ\s+(.+)/.exec(out)
        return match?.[1]?.trim() ?? null
      } catch {
        return null
      }
    },
    write: (value: string) => {
      execFileSync('reg', ['add', key, '/v', 'Trial', '/t', 'REG_SZ', '/d', value, '/f'])
    }
  }
}

/**
 * الأماكن الافتراضية: بيانات المستخدم + مجلد مشترك (PROGRAMDATA) + الريجستري.
 * أي مكان مش قابل للكتابة بيتشال من القائمة بدل ما يبقى «نسخة ناقصة».
 */
export function defaultTrialStorages(userDataDir: string): TrialStorage[] {
  const storages: TrialStorage[] = []
  const sharedRoot =
    process.platform === 'win32'
      ? process.env.PROGRAMDATA || 'C:\\ProgramData'
      : process.env.ALLAM_SHARED_DIR || '/var/lib/allam'
  storages.push(fileTrialStorage(join(userDataDir, 'trial-guard.dat')))
  storages.push(fileTrialStorage(join(sharedRoot, 'ALLAM', 'trial-guard.dat')))
  const registry = registryTrialStorage()
  if (registry) storages.push(registry)
  return storages
}

/* --------------------------------- المنطق --------------------------------- */

function readCopies(
  storages: TrialStorage[],
  fingerprint: string
): { states: TrialState[]; present: number; corrupt: boolean } {
  let present = 0
  let corrupt = false
  const states: TrialState[] = []
  for (const storage of storages) {
    const raw = storage.read()
    if (raw === null) continue
    present += 1
    const state = openTrialState(raw, fingerprint)
    if (!state) {
      corrupt = true
      continue
    }
    states.push(state)
  }
  return { states, present, corrupt }
}

function writeCopies(storages: TrialStorage[], state: TrialState): TrialState {
  // بنكتب الأول بعدد كل الأماكن، وبعدين لو مكان فشل بنعيد الكتابة على اللي نجح
  // بعددهم — عشان المكان اللي مش قابل للكتابة ميتحسبش «نسخة ناقصة».
  const total = storages.length
  const written: TrialStorage[] = []
  for (const storage of storages) {
    try {
      storage.write(sealTrialState({ ...state, copies: total }, state.fingerprint))
      written.push(storage)
    } catch {
      // مكان مش قابل للكتابة — بيتجاهل ومش بيتحسب
    }
  }
  if (written.length !== total) {
    for (const storage of written) {
      try {
        storage.write(sealTrialState({ ...state, copies: written.length }, state.fingerprint))
      } catch {
        // تجاهل
      }
    }
  }
  return { ...state, copies: written.length }
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function buildStatus(
  state: TrialState | null,
  fingerprint: string,
  now: Date
): LicenseStatus {
  const base = { machineFingerprint: fingerprint }
  if (!state) {
    return { ...base, status: 'missing', allowed: false, messageKey: 'license.status.missing' }
  }
  if (state.closed) {
    return {
      ...base,
      status: 'expired',
      allowed: false,
      expiresAt: state.expiresAt.slice(0, 10),
      messageKey: 'license.status.trialTampered'
    }
  }
  const endsAt = Date.parse(state.expiresAt)
  if (!Number.isFinite(endsAt) || now.getTime() >= endsAt) {
    return {
      ...base,
      status: 'missing',
      allowed: false,
      expiresAt: state.expiresAt.slice(0, 10),
      messageKey: 'license.status.missing'
    }
  }
  const remaining = Math.ceil((endsAt - now.getTime()) / DAY_MS)
  return {
    ...base,
    status: 'trial',
    allowed: true,
    trialDaysRemaining: remaining,
    expiresAt: state.expiresAt.slice(0, 10),
    messageKey: 'license.status.trial'
  }
}

interface ServerTrialResponse {
  status: number
  data: Record<string, unknown> | null
}

async function postToServer(
  apiBase: string,
  path: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch
): Promise<ServerTrialResponse> {
  try {
    const response = await fetchImpl(`${apiBase}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': LICENSE_CLIENT_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS)
    })
    let data: Record<string, unknown> | null = null
    try {
      data = (await response.json()) as Record<string, unknown>
    } catch {
      data = null
    }
    return { status: response.status, data }
  } catch {
    return { status: 0, data: null }
  }
}

/**
 * حالة الترخيص لما مفيش ملف ترخيص: بتدير التجربة المحلية + التحقق من السيرفر.
 * بترجّع null لو الحالة مش معروفة ومفيش تجربة (عشان البرنامج يروح للمسار القديم).
 */
export async function resolveTrialStatus(options: TrialGuardOptions): Promise<LicenseStatus | null> {
  // ٠ = التجربة مقفولة من الإعدادات — بنرجع للمسار القديم اللي بيطلب ترخيص.
  if (options.trialDays === 0) return null
  const trialDays = Math.min(
    Math.max(Math.floor(options.trialDays ?? TRIAL_DAYS), 1),
    TRIAL_DAYS
  )
  const now = options.now ?? new Date()
  const fingerprint = options.fingerprint ?? getMachineFingerprint()
  const storages = options.storages
  const reportTamper = (kind: TamperKind, detail: string): void => {
    try {
      options.onTamper?.(kind, detail)
    } catch {
      // التسجيل مش هيوقف البرنامج
    }
  }

  const { states, present, corrupt } = readCopies(storages, fingerprint)

  // نسخة موجودة ومعدّلة = تلاعب
  if (corrupt) {
    const closed: TrialState = {
      v: STATE_VERSION,
      fingerprint,
      firstRunAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: now.toISOString(),
      licenseId: null,
      closed: true,
      closedReason: 'corrupt_copy',
      copies: present
    }
    writeCopies(storages, closed)
    reportTamper('corrupt_copy', 'نسخة من بيانات التجربة مش صالحة')
    return buildStatus(closed, fingerprint, now)
  }

  if (!states.length) {
    // أول تشغيل: تجربة جديدة
    const started = now.getTime()
    let licenseId: string | null = null
    let expiresAt = iso(started + trialDays * DAY_MS)
    let closed = false
    let closedReason: TamperKind | null = null

    if (options.allowNetwork) {
      const apiBase = (options.apiBase ?? LICENSE_API_BASE).replace(/\/+$/, '')
      const fetchImpl = options.fetchImpl ?? fetch
      const response = await postToServer(
        apiBase,
        '/v1/trial',
        { fingerprint, machineName: process.env.COMPUTERNAME ?? '', appVersion: '' },
        fetchImpl
      )
      const data = response.data
      if (response.status === 200 && data?.ok === true) {
        licenseId = typeof data.licenseId === 'string' ? data.licenseId : null
        if (typeof data.expiresAt === 'string') {
          expiresAt = `${data.expiresAt}T23:59:59.999Z`
        }
      } else if (response.status === 409) {
        // السيرفر عارف الجهاز ده: التجربة استُخدمت قبل كده أو انتهت
        closed = true
        closedReason = 'server_expired'
        if (typeof data?.expiresAt === 'string') {
          expiresAt = `${data.expiresAt}T23:59:59.999Z`
        }
        reportTamper('server_expired', 'السيرفر رفض تجربة جديدة لنفس البصمة')
      }
      // فشل الشبكة (status 0): بنكمل بتجربة محلية، والتحقق هيحصل بعدين
    }

    const state: TrialState = {
      v: STATE_VERSION,
      fingerprint,
      firstRunAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt,
      licenseId,
      closed,
      closedReason,
      copies: 0
    }
    const written = writeCopies(storages, state)
    return buildStatus(written, fingerprint, now)
  }

  // أكتر من نسخة: بناخد الأحدث (عشان استرجاع نسخة قديمة ميرجّعش التجربة)
  const latest = states.reduce((acc, item) =>
    Date.parse(item.lastSeenAt) > Date.parse(acc.lastSeenAt) ? item : acc
  )

  // نسخة ناقصة = حذف متعمّد
  if (latest.copies > 0 && present < latest.copies) {
    const closed: TrialState = {
      ...latest,
      closed: true,
      closedReason: 'deleted_copy',
      lastSeenAt: now.toISOString()
    }
    writeCopies(storages, closed)
    reportTamper('deleted_copy', `نسخة ناقصة: ${present}/${latest.copies}`)
    return buildStatus(closed, fingerprint, now)
  }

  // الساعة رجعت لورا
  const lastSeen = Date.parse(latest.lastSeenAt)
  if (Number.isFinite(lastSeen) && now.getTime() + CLOCK_TOLERANCE_MS < lastSeen) {
    const closed: TrialState = {
      ...latest,
      closed: true,
      closedReason: 'clock_rollback',
      lastSeenAt: now.toISOString()
    }
    writeCopies(storages, closed)
    reportTamper('clock_rollback', `آخر وقت ${latest.lastSeenAt} والساعة دلوقتي ${now.toISOString()}`)
    return buildStatus(closed, fingerprint, now)
  }

  if (latest.closed) {
    return buildStatus(latest, fingerprint, now)
  }

  // تحقق من السيرفر لما النت يبقى موجود
  let state = latest
  if (options.allowNetwork) {
    const apiBase = (options.apiBase ?? LICENSE_API_BASE).replace(/\/+$/, '')
    const fetchImpl = options.fetchImpl ?? fetch
    const response = await postToServer(apiBase, '/v1/trial-status', { fingerprint }, fetchImpl)
    const data = response.data
    if (response.status === 200 && data?.ok === true && data.known === true) {
      const serverStatus = typeof data.status === 'string' ? data.status : ''
      if (serverStatus === 'expired' || serverStatus === 'tampered') {
        state = {
          ...state,
          closed: true,
          closedReason: serverStatus === 'tampered' ? 'server_tampered' : 'server_expired',
          lastSeenAt: now.toISOString()
        }
        writeCopies(storages, state)
        reportTamper(state.closedReason as TamperKind, 'السيرفر قال إن التجربة منتهية')
        return buildStatus(state, fingerprint, now)
      }
      if (typeof data.expiresAt === 'string') {
        state = { ...state, expiresAt: `${data.expiresAt}T23:59:59.999Z` }
      }
    }
  }

  const updated = writeCopies(storages, { ...state, lastSeenAt: now.toISOString() })
  return buildStatus(updated, fingerprint, now)
}
