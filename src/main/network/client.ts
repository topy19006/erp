import type { AppSessionInfo } from '@shared/contracts'
import type { DeliveredFilePayload } from '@main/ipc/delivery'
import { createHttpTransport, NetworkTransportError, type HttpTransport } from './transport'

/**
 * عميل الشبكة (حل 26): بيبعت أوامر IPC للسيرفر ويرجع النتيجة بنفس الشكل.
 *
 * الواجهة (renderer) ما بتعرفش إنها بتكلم جهاز تاني — بتكلم نفس القنوات،
 * والعملية الرئيسية على الجهاز البعيد بتحوّل كل قناة لطلب واحد على السيرفر.
 * إعادة المحاولة وحالة الاتصال في connection.ts.
 */

export { NetworkTransportError }

/** رد السيرفر نفسه (مش خطأ شبكة): رسالة عمل + كود لو موجود. */
export class NetworkRpcError extends Error {
  readonly code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'NetworkRpcError'
    this.code = code
  }
}

export interface NetworkClientOptions {
  /** عنوان السيرفر كامل، مثال: http://192.168.1.10:47825 */
  serverUrl: string
  /** السر المشترك المضبوط على السيرفر. */
  token: string
  timeoutMs?: number
  transport?: HttpTransport
}

export interface RpcOutcome {
  result: unknown
  /** ملف كتبه الأمر على الجهاز الرئيسي (تصدير/طباعة) لازم يتحفظ على جهاز العميل. */
  file?: DeliveredFilePayload
}

export interface NetworkClient {
  call: (channel: string, input?: unknown) => Promise<unknown>
  callWithFile: (channel: string, input?: unknown) => Promise<RpcOutcome>
  health: () => Promise<{ ok: boolean; version?: string }>
  /** آخر جلسة معروفة على الجهاز ده (مرآة لجلسة السيرفر). */
  currentSession: () => AppSessionInfo | null
  setSession: (session: AppSessionInfo | null) => void
}

interface RpcReply {
  ok?: boolean
  result?: unknown
  error?: string
  code?: string
  sessionToken?: string
  file?: DeliveredFilePayload
}

export function createNetworkClient(options: NetworkClientOptions): NetworkClient {
  const baseUrl = options.serverUrl.replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new NetworkTransportError('عنوان السيرفر لازم يبدأ بـ http:// أو https://')
  }
  const timeoutMs = options.timeoutMs ?? 30_000
  const transport = options.transport ?? createHttpTransport()
  let sessionToken: string | null = null
  let session: AppSessionInfo | null = null

  function parseReply(text: string): RpcReply {
    try {
      return JSON.parse(text) as RpcReply
    } catch {
      throw new NetworkTransportError('رد الجهاز الرئيسي غير مفهوم')
    }
  }

  async function post(payload: unknown): Promise<RpcReply> {
    const response = await transport.send({
      url: `${baseUrl}/rpc`,
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs
    })
    return parseReply(response.body)
  }

  async function callWithFile(channel: string, input?: unknown): Promise<RpcOutcome> {
    const reply = await post({
      channel,
      input,
      token: options.token,
      sessionToken
    })
    if (reply.sessionToken) sessionToken = reply.sessionToken
    if (!reply.ok) {
      throw new NetworkRpcError(reply.error || 'خطأ غير متوقع من الجهاز الرئيسي', reply.code)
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
    return { result: reply.result, file: reply.file }
  }

  return {
    call: async (channel, input) => (await callWithFile(channel, input)).result,
    callWithFile,
    health: async () => {
      const response = await transport.send({
        url: `${baseUrl}/health`,
        method: 'GET',
        timeoutMs
      })
      const reply = parseReply(response.body)
      if (reply.ok !== true) throw new NetworkTransportError('الجهاز الرئيسي مش بيرد')
      return reply as { ok: boolean; version?: string }
    },
    currentSession: () => session,
    setSession: (next) => {
      session = next
    }
  }
}
