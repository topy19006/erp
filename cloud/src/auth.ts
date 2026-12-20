/** التحقق من مفاتيح الوصول وجلسة لوحة الإدارة. */

const encoder = new TextEncoder()

export function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** مقارنة بزمن ثابت — مش بتسرّب طول الفرق. */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a)
  const right = encoder.encode(b)
  const length = Math.max(left.length, right.length)
  let diff = left.length ^ right.length
  for (let i = 0; i < length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0)
  }
  return diff === 0
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)))
}

/** كلمة سر المالك متخزنة كـ `salt:sha256(salt:password)` في سر الوركر. */
export async function verifyAdminPassword(
  storedHash: string,
  password: string
): Promise<boolean> {
  const [salt, expected] = storedHash.split(':')
  if (!salt || !expected) return false
  const actual = await sha256Hex(`${salt}:${password}`)
  return timingSafeEqual(actual, expected)
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const trimmed = part.trim()
    const index = trimmed.indexOf('=')
    if (index === -1) continue
    if (trimmed.slice(0, index) === name) return decodeURIComponent(trimmed.slice(index + 1))
  }
  return null
}

export interface SessionPayload {
  exp: number
}

/** جلسة موقعة بـ HMAC — مفيش حالة على السيرفر. */
export async function createSessionToken(secret: string, ttlSeconds: number): Promise<string> {
  const payload: SessionPayload = { exp: Math.floor(Date.now() / 1000) + ttlSeconds }
  const body = btoa(JSON.stringify(payload))
  const signature = await hmacHex(secret, body)
  return `${body}.${signature}`
}

export async function verifySessionToken(
  secret: string,
  token: string | null,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!token) return false
  const [body, signature] = token.split('.')
  if (!body || !signature) return false
  const expected = await hmacHex(secret, body)
  if (!timingSafeEqual(expected, signature)) return false
  try {
    const payload = JSON.parse(atob(body)) as SessionPayload
    return typeof payload.exp === 'number' && payload.exp > nowSeconds
  } catch {
    return false
  }
}
