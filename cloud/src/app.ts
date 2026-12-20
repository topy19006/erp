import {
  activate,
  deactivate,
  heartbeat,
  reportLimited,
  reportTamper,
  startTrial,
  trialStatus,
  type Env,
  type RequestMeta
} from './handlers'
import {
  adminAttention,
  adminCreateLicense,
  adminLicenseFile,
  adminDeactivateDevice,
  adminExtend,
  adminLicenseDetail,
  adminListLicenses,
  adminLogin,
  adminLog,
  adminSetFeatures,
  adminSetFingerprint,
  adminSetStatus,
  adminStats
} from './admin'
import { createSessionToken, readCookie, timingSafeEqual, verifySessionToken } from './auth'
import { hitRateLimit, listPlans, logRequest, pruneLog, pruneRateLimits } from './db'

const SESSION_COOKIE = 'allam_admin'

/** ترويسات CORS للـendpoints العامة (قراءة فقط). */
const PUBLIC_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type'
}
const SESSION_TTL_SECONDS = 12 * 60 * 60
const MAX_BODY_BYTES = 8 * 1024

export const SERVER_VERSION = '1.0.0'

interface RateRule {
  limit: number
  windowSeconds: number
}

const RATE_RULES: Record<string, RateRule> = {
  activate: { limit: 20, windowSeconds: 60 },
  trial: { limit: 10, windowSeconds: 60 },
  'trial-status': { limit: 60, windowSeconds: 60 },
  tamper: { limit: 30, windowSeconds: 60 },
  limited: { limit: 30, windowSeconds: 60 },
  heartbeat: { limit: 60, windowSeconds: 60 },
  deactivate: { limit: 10, windowSeconds: 60 },
  login: { limit: 5, windowSeconds: 60 },
  admin: { limit: 120, windowSeconds: 60 }
}

export interface AppOptions {
  panelHtml: string
}

export interface App {
  handle(request: Request, env: Env): Promise<Response>
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers
    }
  })
}

function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for') ?? 'local'
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get('content-length') ?? '0')
  if (length > MAX_BODY_BYTES) return null
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) return null
    if (!text.trim()) return {}
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

async function rateLimited(
  env: Env,
  name: keyof typeof RATE_RULES,
  ip: string,
  now: Date
): Promise<boolean> {
  const rule = RATE_RULES[name]
  if (!rule) return false
  const windowStart = Math.floor(now.getTime() / (rule.windowSeconds * 1000))
  const count = await hitRateLimit(env.DB, `${name}:${ip}:${windowStart}`, windowStart)
  return count > rule.limit
}

export function createApp(options: AppOptions): App {
  async function handle(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const now = new Date()
    const ip = clientIp(request)
    const meta: RequestMeta = { now, ip }

    try {
      if (request.method === 'GET' && (path === '/' || path === '/admin')) {
        return new Response(options.panelHtml, {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-frame-options': 'DENY',
            'referrer-policy': 'no-referrer',
            'content-security-policy':
              "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
          }
        })
      }

      // كتالوج الخطط — عام بدون auth، عشان البرنامج يعرض الأسعار الحقيقية.
      if (path === '/plans') {
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: PUBLIC_CORS })
        }
        if (request.method === 'GET') {
          const rows = await listPlans(env.DB)
          return new Response(
            JSON.stringify({
              plans: rows.map((row) => ({
                key: row.key === 'annual' ? 'yearly' : row.key,
                name_ar: row.name_ar,
                days: row.days,
                price: row.price_egp
              })),
              currency: 'EGP',
              vat_rate: 0.14,
              serverTime: now.toISOString()
            }),
            {
              status: 200,
              headers: {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'public, max-age=300',
                ...PUBLIC_CORS
              }
            }
          )
        }
        return json({ ok: false, error: 'method_not_allowed', message: 'GET فقط' }, 405)
      }

      if (request.method === 'GET' && path === '/health') {
        return json({ ok: true, service: 'allam-license', version: SERVER_VERSION, time: now.toISOString() })
      }

      if (!path.startsWith('/v1/')) {
        return json({ ok: false, error: 'not_found', message: 'المسار غير موجود' }, 404)
      }

      const isAdminPath = path.startsWith('/v1/admin/')

      if (isAdminPath) {
        return await handleAdmin(request, env, path, meta)
      }

      return await handleClientApi(request, env, path, meta)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown'
      return json({ ok: false, error: 'server_error', message }, 500)
    }
  }

  async function handleClientApi(
    request: Request,
    env: Env,
    path: string,
    meta: RequestMeta
  ): Promise<Response> {
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'method_not_allowed', message: 'POST فقط' }, 405)
    }

    const apiKey = request.headers.get('x-api-key') ?? ''
    if (!env.API_KEY || !timingSafeEqual(apiKey, env.API_KEY)) {
      return json({ ok: false, error: 'unauthorized', message: 'مفتاح غير صالح' }, 401)
    }

    const route = path.replace('/v1/', '')
    if (
      !['activate', 'heartbeat', 'deactivate', 'trial', 'trial-status', 'tamper', 'limited'].includes(
        route
      )
    ) {
      return json({ ok: false, error: 'not_found', message: 'المسار غير موجود' }, 404)
    }

    if (await rateLimited(env, route as keyof typeof RATE_RULES, meta.ip, meta.now)) {
      return json(
        { ok: false, error: 'rate_limited', message: 'طلبات كثيرة — جرّب بعد دقيقة' },
        429,
        { 'retry-after': '60' }
      )
    }

    const body = await readJson(request)
    if (!body) {
      return json({ ok: false, error: 'bad_request', message: 'صيغة الطلب غير صحيحة' }, 400)
    }

    const result =
      route === 'activate'
        ? await activate(env, body, meta)
        : route === 'heartbeat'
          ? await heartbeat(env, body, meta)
          : route === 'trial'
            ? await startTrial(env, body, meta)
            : route === 'trial-status'
              ? await trialStatus(env, body, meta)
              : route === 'tamper'
                ? await reportTamper(env, body, meta)
                : route === 'limited'
                  ? await reportLimited(env, body, meta)
                  : await deactivate(env, body, meta)

    return json(result.body, result.status)
  }

  async function handleAdmin(
    request: Request,
    env: Env,
    path: string,
    meta: RequestMeta
  ): Promise<Response> {
    const route = path.replace('/v1/admin/', '')

    if (route === 'login') {
      if (request.method !== 'POST') {
        return json({ ok: false, error: 'method_not_allowed', message: 'POST فقط' }, 405)
      }
      if (await rateLimited(env, 'login', meta.ip, meta.now)) {
        return json({ ok: false, error: 'rate_limited', message: 'محاولات كثيرة — جرّب بعد دقيقة' }, 429, {
          'retry-after': '60'
        })
      }
      const body = await readJson(request)
      if (!body) return json({ ok: false, error: 'bad_request', message: 'صيغة الطلب غير صحيحة' }, 400)
      const result = await adminLogin(env, body, meta)
      if (result.status !== 200) return json(result.body, result.status)
      const token = await createSessionToken(env.SESSION_SECRET, SESSION_TTL_SECONDS)
      const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
      return json(result.body, 200, {
        'set-cookie': `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${secure}`
      })
    }

    if (route === 'logout') {
      return json({ ok: true }, 200, {
        'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`
      })
    }

    const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE)
    const authorized = await verifySessionToken(env.SESSION_SECRET, token)
    if (!authorized) {
      return json({ ok: false, error: 'unauthorized', message: 'الجلسة انتهت — سجّل الدخول تاني' }, 401)
    }

    if (request.method !== 'GET' && request.headers.get('x-csrf') !== '1') {
      return json({ ok: false, error: 'csrf', message: 'طلب غير موثوق' }, 403)
    }

    if (await rateLimited(env, 'admin', meta.ip, meta.now)) {
      return json({ ok: false, error: 'rate_limited', message: 'طلبات كثيرة — جرّب بعد دقيقة' }, 429)
    }

    if (route === 'session' && request.method === 'GET') {
      return json({ ok: true })
    }

    if (route === 'stats' && request.method === 'GET') {
      const result = await adminStats(env, meta)
      return json(result.body, result.status)
    }

    if (route === 'attention' && request.method === 'GET') {
      const result = await adminAttention(env, 50)
      return json(result.body, result.status)
    }

    if (route === 'log' && request.method === 'GET') {
      const result = await adminLog(env, 50)
      return json(result.body, result.status)
    }

    if (route === 'license-file' && request.method === 'POST') {
      const body = await readJson(request)
      if (!body) return json({ ok: false, error: 'bad_request', message: 'صيغة الطلب غير صحيحة' }, 400)
      const result = await adminLicenseFile(env, body, meta)
      return json(result.body, result.status)
    }

    if (route === 'licenses') {
      if (request.method === 'GET') {
        const result = await adminListLicenses(env, {
          q: new URL(request.url).searchParams.get('q'),
          status: new URL(request.url).searchParams.get('status')
        })
        return json(result.body, result.status)
      }
      if (request.method === 'POST') {
        const body = await readJson(request)
        if (!body) return json({ ok: false, error: 'bad_request', message: 'صيغة الطلب غير صحيحة' }, 400)
        const result = await adminCreateLicense(env, body, meta)
        return json(result.body, result.status)
      }
    }

    const detailMatch = /^licenses\/([^/]+)$/.exec(route)
    if (detailMatch && request.method === 'GET') {
      const result = await adminLicenseDetail(env, decodeURIComponent(detailMatch[1] as string))
      return json(result.body, result.status)
    }

    const actionMatch = /^licenses\/([^/]+)\/(extend|status|fingerprint|features)$/.exec(route)
    if (actionMatch && request.method === 'POST') {
      const id = decodeURIComponent(actionMatch[1] as string)
      const body = await readJson(request)
      if (!body) return json({ ok: false, error: 'bad_request', message: 'صيغة الطلب غير صحيحة' }, 400)
      const result =
        actionMatch[2] === 'extend'
          ? await adminExtend(env, { id, days: body.days, plan: body.plan }, meta)
          : actionMatch[2] === 'fingerprint'
            ? await adminSetFingerprint(
                env,
                { id, expectedFingerprint: body.expectedFingerprint },
                meta
              )
            : actionMatch[2] === 'features'
              ? await adminSetFeatures(env, { id, features: body.features }, meta)
              : await adminSetStatus(env, { id, status: body.status }, meta)
      return json(result.body, result.status)
    }

    const deviceMatch = /^devices\/([^/]+)\/deactivate$/.exec(route)
    if (deviceMatch && request.method === 'POST') {
      const result = await adminDeactivateDevice(
        env,
        { deviceId: decodeURIComponent(deviceMatch[1] as string) },
        meta
      )
      return json(result.body, result.status)
    }

    return json({ ok: false, error: 'not_found', message: 'المسار غير موجود' }, 404)
  }

  return { handle }
}

/** تنظيف دوري لسجلات قديمة — بيتنادى من index.ts بعد الرد (ctx.waitUntil). */
export async function runMaintenance(env: Env, now: Date): Promise<void> {
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString()
  const hourAgo = Math.floor(now.getTime() / 1000) - 3600
  await pruneLog(env.DB, ninetyDaysAgo)
  await pruneRateLimits(env.DB, hourAgo)
}

/** تسجيل طلب إداري في السجل — مفيد لتشخيص أي تعديل حصل من اللوحة. */
export async function logAdminAction(
  env: Env,
  meta: RequestMeta,
  endpoint: string,
  detail: string
): Promise<void> {
  await logRequest(env.DB, {
    ts: meta.now.toISOString(),
    endpoint,
    ip: meta.ip,
    status: 200,
    reason: detail.slice(0, 200)
  })
}
