import type { DeliveredFilePayload } from '@main/ipc/delivery'
import {
  createNetworkClient,
  NetworkRpcError,
  NetworkTransportError,
  type NetworkClient
} from './client'

/**
 * حالة الاتصال بالجهاز الرئيسي (حل 26).
 *
 * الجهاز الرئيسي ممكن يتقفل، أو الشبكة تقطع، أو البرنامج عليه يتقفل. العميل في
 * الحالات دي لازم:
 * - يقول للمستخدم بالعربي الواضح إن «الجهاز الرئيسي مش متاح» (مش «خطأ في الاتصال»)،
 * - يعيد المحاولة لوحده كل شوية من غير ما المستخدم يقفل ويفتح البرنامج،
 * - يرجع يشتغل أول ما الاتصال يرجع،
 * - ولو السيرفر اتقفل وفتح (فالجلسة ضاعت) يقول إنه لازم تسجيل دخول تاني.
 */

export type ConnectionState = 'connecting' | 'online' | 'offline' | 'session-expired'

export interface ConnectionStatus {
  state: ConnectionState
  serverUrl: string
  attempt: number
  lastError: string | null
  nextRetryAt: string | null
}

export const MAIN_UNAVAILABLE_MESSAGE =
  'الجهاز الرئيسي مش متاح دلوقتي. اتأكد إن الجهاز الرئيسي شغال ومتصل بالشبكة، والبرنامج بيحاول يتصل تاني لوحده.'

export const SESSION_EXPIRED_MESSAGE = 'الجلسة انتهت، سجّل دخول تاني'

/** تباعد المحاولات: بسرعة في الأول، وبعدين كل ١٠ ثواني على الأطول. */
const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 10000]

export interface NetworkConnection {
  /** بيبعت أمر للسيرفر ويرجع النتيجة (ومعاها الملف لو الأمر كتب واحد). */
  call: (channel: string, input?: unknown) => Promise<{
    result: unknown
    file?: DeliveredFilePayload
  }>
  status: () => ConnectionStatus
  /** محاولة اتصال فورية (زر «جرب دلوقتي»). */
  retryNow: () => Promise<ConnectionStatus>
  /** أول فحص صحة في الخلفية. */
  start: () => void
  /** إيقاف المؤقت (عند إغلاق البرنامج). */
  stop: () => void
}

export interface NetworkConnectionOptions {
  serverUrl: string
  token: string
  onStatus?: (status: ConnectionStatus) => void
  client?: NetworkClient
  retryDelaysMs?: number[]
}

export function createNetworkConnection(options: NetworkConnectionOptions): NetworkConnection {
  const client =
    options.client ??
    createNetworkClient({ serverUrl: options.serverUrl, token: options.token })
  const retryDelays = options.retryDelaysMs?.length
    ? options.retryDelaysMs
    : DEFAULT_RETRY_DELAYS_MS
  let state: ConnectionState = 'connecting'
  let attempt = 0
  let lastError: string | null = null
  let nextRetryAt: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  function snapshot(): ConnectionStatus {
    return { state, serverUrl: options.serverUrl, attempt, lastError, nextRetryAt }
  }

  function notify(): void {
    options.onStatus?.(snapshot())
  }

  function clearTimer(): void {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function markOnline(): void {
    attempt = 0
    lastError = null
    nextRetryAt = null
    clearTimer()
    if (state === 'online') return
    state = 'online'
    notify()
  }

  function markOffline(message: string): void {
    lastError = message
    if (state !== 'offline') {
      state = 'offline'
      notify()
    }
  }

  function markSessionExpired(): void {
    clearTimer()
    if (state === 'session-expired') return
    state = 'session-expired'
    lastError = SESSION_EXPIRED_MESSAGE
    notify()
  }

  function scheduleRetry(): void {
    if (stopped) return
    clearTimer()
    const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)] ?? 10000
    attempt += 1
    nextRetryAt = new Date(Date.now() + delay).toISOString()
    timer = setTimeout(() => {
      timer = null
      void probe()
    }, delay)
    notify()
  }

  async function probe(): Promise<void> {
    try {
      await client.health()
      markOnline()
    } catch (err) {
      markOffline(err instanceof Error ? err.message : 'الجهاز الرئيسي مش متاح')
      scheduleRetry()
    }
  }

  async function call(
    channel: string,
    input?: unknown
  ): Promise<{ result: unknown; file?: DeliveredFilePayload }> {
    try {
      const outcome = await client.callWithFile(channel, input)
      markOnline()
      return outcome
    } catch (err) {
      if (err instanceof NetworkTransportError) {
        markOffline(err.message)
        scheduleRetry()
        throw new Error(MAIN_UNAVAILABLE_MESSAGE)
      }
      if (err instanceof NetworkRpcError && err.code === 'session-required') {
        client.setSession(null)
        markSessionExpired()
        throw new Error(SESSION_EXPIRED_MESSAGE)
      }
      // السيرفر رد برسالة عمل (صلاحية، تحقق، ...) — يعني الاتصال شغال.
      markOnline()
      throw err
    }
  }

  return {
    call,
    status: snapshot,
    retryNow: async () => {
      stopped = false
      clearTimer()
      attempt = 0
      await probe()
      return snapshot()
    },
    start: () => {
      stopped = false
      if (state === 'online') return
      void probe()
    },
    stop: () => {
      stopped = true
      clearTimer()
    }
  }
}
