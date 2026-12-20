import { request } from 'http'
import { request as requestHttps } from 'https'
import type { AppSessionInfo } from '@shared/contracts'

/**
 * عميل الشبكة (حل 29): بيبعت أوامر IPC للسيرفر ويرجع النتيجة بنفس الشكل.
 *
 * الواجهة (renderer) ما بتعرفش إنها بتكلم جهاز تاني — بتكلم نفس القنوات،
 * والعملية الرئيسية على الجهاز البعيد بتحوّل كل قناة لطلب واحد على السيرفر.
 */

export interface NetworkClientOptions {
  /** عنوان السيرفر كامل، مثال: http://192.168.1.10:47825 */
  serverUrl: string
  /** السر المشترك المضبوط على السيرفر. */
  token: string
  timeoutMs?: number
}

export interface NetworkClient {
  call: (channel: string, input?: unknown) => Promise<unknown>
  health: () => Promise<{ ok: boolean; version?: string }>
  /** آخر جلسة معروفة على الجهاز ده (مرآة لجلسة السيرفر). */
  currentSession: () => AppSessionInfo | null
  setSession: (session: AppSessionInfo | null) => void
}

interface RpcReply {
  ok?: boolean
  result?: unknown
  error?: string
  sessionToken?: string
}

export function createNetworkClient(options: NetworkClientOptions): NetworkClient {
  const baseUrl = options.serverUrl.replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('عنوان السيرفر لازم يبدأ بـ http:// أو https://')
  }
  const timeoutMs = options.timeoutMs ?? 30_000
  let sessionToken: string | null = null
  let session: AppSessionInfo | null = null

  function post(path: string, payload: unknown): Promise<RpcReply> {
    const url = new URL(`${baseUrl}${path}`)
    const body = JSON.stringify(payload)
    const isHttps = url.protocol === 'https:'
    const send = isHttps ? requestHttps : request
    return new Promise<RpcReply>((resolve, reject) => {
      const req = send(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || (isHttps ? 443 : 80),
          path: url.pathname + url.search,
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'content-length': Buffer.byteLength(body)
          },
          timeout: timeoutMs
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            try {
              resolve(JSON.parse(text) as RpcReply)
            } catch {
              reject(new Error('رد السيرفر غير مفهوم'))
            }
          })
        }
      )
      req.on('timeout', () => {
        req.destroy(new Error('السيرفر مش بيرد. اتأكد إن الجهاز الرئيسي شغال على الشبكة'))
      })
      req.on('error', (err) => {
        reject(
          new Error(
            `تعذر الاتصال بالجهاز الرئيسي (${baseUrl}): ${err instanceof Error ? err.message : String(err)}`
          )
        )
      })
      req.write(body)
      req.end()
    })
  }

  async function call(channel: string, input?: unknown): Promise<unknown> {
    const reply = await post('/rpc', {
      channel,
      input,
      token: options.token,
      sessionToken
    })
    if (reply.sessionToken) sessionToken = reply.sessionToken
    if (!reply.ok) {
      throw new Error(reply.error || 'خطأ غير متوقع من الجهاز الرئيسي')
    }
    if (channel === 'auth:login') {
      session = (reply.result as AppSessionInfo) ?? null
    }
    if (channel === 'auth:logout') {
      session = null
      sessionToken = null
    }
    if (channel === 'app:switch-role' && reply.result) {
      session = reply.result as AppSessionInfo
    }
    return reply.result
  }

  return {
    call,
    health: async () => {
      const url = new URL(`${baseUrl}/health`)
      const isHttps = url.protocol === 'https:'
      const send = isHttps ? requestHttps : request
      return new Promise((resolve, reject) => {
        const req = send(
          { hostname: url.hostname, port: url.port || (isHttps ? 443 : 80), path: '/health', method: 'GET', timeout: timeoutMs },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (chunk: Buffer) => chunks.push(chunk))
            res.on('end', () => {
              try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
              } catch {
                reject(new Error('رد السيرفر غير مفهوم'))
              }
            })
          }
        )
        req.on('timeout', () => req.destroy(new Error('السيرفر مش بيرد')))
        req.on('error', reject)
        req.end()
      })
    },
    currentSession: () => session,
    setSession: (next) => {
      session = next
    }
  }
}
