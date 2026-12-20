import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { timingSafeEqual } from 'crypto'
import type Database from 'better-sqlite3'
import type { AppSessionInfo } from '@shared/contracts'
import { runHandlerDef, type HandlerContext, type IpcHandlerDef } from '@main/ipc/registry'
import { createDeliveryCollector, type DeliveryCollector } from '@main/ipc/delivery'
import { LOCAL_ONLY_CHANNELS } from './localOnly'

/**
 * سيرفر الشبكة المحلية (حل 29 — الخطوة الأولى).
 *
 * الجهاز الرئيسي بيفتح قاعدة البيانات زي ما هو، وبيشغّل المستمع ده جنبه.
 * المستمع بيعرض نفس أوامر IPC الموجودة بالظبط: نفس السجل، نفس مصفوفة الصلاحيات،
 * نفس التحقق (Zod)، ونفس التنفيذ. يعني المحاسب على جهاز تاني بياخد نفس
 * الصلاحيات اللي ليه على الجهاز الرئيسي — مفيش نسخة تانية من قواعد الصلاحية.
 *
 * الأمان في الخطوة دي:
 * - سر مشترك (token) لكل جهاز: من غيره مفيش أي أمر بيتنفذ.
 * - جلسة لكل مستخدم: تسجيل الدخول بيحصل على السيرفر، والسيرفر بيرجع رمز جلسة
 *   بيتغير مع كل دخول، والصلاحيات بتتحسب من الجلسة دي مش من الجهاز.
 * - قفل مؤقت بعد محاولات دخول فاشلة متكررة من نفس العنوان.
 * - أوامر الملفات والطباعة (اللي بتفتح مربع حفظ على جهاز المستخدم) مرفوضة على
 *   الأجهزة البعيدة، لأن الملف هيتكتب على الجهاز الرئيسي مش عند اللي طلبه.
 *
 * النقل HTTP بدون TLS — مقبول على شبكة محلية موثوقة فقط، والتصميم الكامل
 * في docs/network-second-workstation.md.
 */

const MAX_BODY_BYTES = 32 * 1024 * 1024
const LOGIN_WINDOW_MS = 5 * 60 * 1000
const LOGIN_MAX_FAILURES = 10

export interface NetworkServerOptions {
  sqlite: Database.Database
  defs: readonly IpcHandlerDef[]
  host: string
  port: number
  token: string
  dbPath: string
  backupDir: string
  licensePath: string
  appVersion?: string
}

export interface NetworkServerStats {
  requests: number
  activeSessions: number
  lastError: string | null
  startedAt: string
}

export interface NetworkServerHandle {
  port: number
  url: string
  close: () => Promise<void>
  stats: () => NetworkServerStats
}

interface RpcBody {
  channel?: unknown
  input?: unknown
  token?: unknown
  sessionToken?: unknown
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body)
  })
  res.end(body)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('حجم الطلب أكبر من المسموح'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function startNetworkServer(options: NetworkServerOptions): Promise<NetworkServerHandle> {
  const defs = new Map(options.defs.map((def) => [def.channel, def]))
  const sessions = new Map<string, AppSessionInfo>()
  const loginFailures = new Map<string, { count: number; firstAt: number }>()
  const startedAt = new Date().toISOString()
  let requests = 0
  let lastError: string | null = null
  let sessionCounter = 0

  function newSessionToken(): string {
    sessionCounter += 1
    return `${Date.now().toString(36)}-${sessionCounter}-${Math.random().toString(36).slice(2, 12)}`
  }

  function clientKey(req: IncomingMessage): string {
    const addr = req.socket.remoteAddress ?? 'unknown'
    return addr
  }

  function isLockedOut(key: string): boolean {
    const record = loginFailures.get(key)
    if (!record) return false
    if (Date.now() - record.firstAt > LOGIN_WINDOW_MS) {
      loginFailures.delete(key)
      return false
    }
    return record.count >= LOGIN_MAX_FAILURES
  }

  function noteLoginFailure(key: string): void {
    const record = loginFailures.get(key)
    if (!record || Date.now() - record.firstAt > LOGIN_WINDOW_MS) {
      loginFailures.set(key, { count: 1, firstAt: Date.now() })
      return
    }
    record.count += 1
  }

  function contextFor(sessionToken: string | null, delivery: DeliveryCollector): HandlerContext {
    return {
      sqlite: options.sqlite,
      remote: true,
      delivery,
      dbPath: options.dbPath,
      backupDir: options.backupDir,
      licensePath: options.licensePath,
      // مفيش نافذة على السيرفر لطلب بعيد: أي أمر محتاج واجهة بيترفض قبل التنفيذ.
      getMainWindow: () => null,
      getSession: () => (sessionToken ? (sessions.get(sessionToken) ?? null) : null),
      setSession: (session) => {
        if (!sessionToken) return
        if (session) sessions.set(sessionToken, session)
        else sessions.delete(sessionToken)
      }
    }
  }

  async function handleRpc(req: IncomingMessage, res: ServerResponse): Promise<void> {
    requests += 1
    const key = clientKey(req)
    let body: RpcBody
    try {
      body = JSON.parse(await readBody(req)) as RpcBody
    } catch {
      sendJson(res, 400, { ok: false, error: 'طلب غير صالح' })
      return
    }

    if (typeof body.token !== 'string' || !safeEqual(body.token, options.token)) {
      lastError = 'محاولة اتصال بسر غلط'
      sendJson(res, 401, { ok: false, error: 'سر الاتصال غلط أو ناقص' })
      return
    }

    const channel = typeof body.channel === 'string' ? body.channel : ''
    const def = defs.get(channel)
    if (!def) {
      sendJson(res, 404, { ok: false, error: `أمر غير معروف: ${channel}` })
      return
    }

    if (LOCAL_ONLY_CHANNELS.has(channel)) {
      sendJson(res, 409, {
        ok: false,
        error: 'الأمر ده بيفتح ملف أو بيطبع على الجهاز، ومسموح على الجهاز الرئيسي بس'
      })
      return
    }

    if (channel === 'auth:login' && isLockedOut(key)) {
      sendJson(res, 429, {
        ok: false,
        error: 'محاولات دخول كثيرة من الجهاز ده. استنى ٥ دقايق وجرب تاني'
      })
      return
    }

    const sessionToken =
      typeof body.sessionToken === 'string' && body.sessionToken ? body.sessionToken : null
    const delivery = createDeliveryCollector()
    const ctx = contextFor(sessionToken, delivery)

    // أمر محمي وجلسة الجهاز دي مش موجودة (السيرفر اتقفل وفتح مثلاً): رسالة صريحة
    // عشان العميل يعرف إنه لازم يسجّل دخول تاني بدل ما يشوف خطأ صلاحية غامض.
    if (def.access.kind !== 'public' && !ctx.getSession()) {
      delivery.dispose()
      sendJson(res, 200, {
        ok: false,
        code: 'session-required',
        error: 'الجلسة انتهت، سجّل دخول تاني'
      })
      return
    }

    try {
      const result = await runHandlerDef(def, ctx, body.input)
      let issuedSession: string | undefined
      if (channel === 'auth:login') {
        const session = result as AppSessionInfo
        if (session && typeof session === 'object' && 'userId' in session) {
          issuedSession = newSessionToken()
          sessions.set(issuedSession, session)
          loginFailures.delete(key)
        }
      }
      if (channel === 'auth:logout' && sessionToken) sessions.delete(sessionToken)
      // الملف اللي الأمر ده كتبه (تصدير/طباعة) بيتحوّل للعميل عشان يحفظه على جهازه.
      const file = delivery.finish()
      sendJson(res, 200, { ok: true, result, sessionToken: issuedSession, file: file ?? undefined })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطأ غير متوقع'
      lastError = message
      if (channel === 'auth:login') noteLoginFailure(key)
      sendJson(res, 200, { ok: false, error: message })
    } finally {
      delivery.dispose()
    }
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      try {
        const url = req.url ?? '/'
        if (req.method === 'GET' && (url === '/health' || url === '/')) {
          sendJson(res, 200, {
            ok: true,
            app: 'allam-textile-erp',
            version: options.appVersion ?? '',
            startedAt,
            requests
          })
          return
        }
        if (req.method === 'POST' && url === '/rpc') {
          await handleRpc(req, res)
          return
        }
        sendJson(res, 404, { ok: false, error: 'مسار غير معروف' })
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        try {
          sendJson(res, 500, { ok: false, error: lastError })
        } catch {
          // الرد ممكن يكون اتقفل بالفعل — مفيش حاجة نعملها.
        }
      }
    })()
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, options.host, () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : options.port
      resolve({
        port,
        url: `http://${options.host === '0.0.0.0' ? '127.0.0.1' : options.host}:${port}`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done())
          }),
        stats: () => ({
          requests,
          activeSessions: sessions.size,
          lastError,
          startedAt
        })
      })
    })
  })
}
