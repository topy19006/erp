/**
 * صيغة الترخيص الموقّع — لازم تطابق حرف بحرف اللي في البرنامج
 * (src/main/services/license.ts → canonicalLicensePayload).
 *
 * أي اختلاف في الترتيب أو الحقول هيكسر التحقق عند العميل، فالتوقيع هنا
 * بيتم على نفس السلسلة اللي العميل بيبنيها بالحرف.
 */

export const DEFAULT_GRACE_DAYS = 7

/** الترخيص الدائم بياخد تاريخ بعيد جدًا، والبرنامج بيقرأه كسريان مفتوح. */
export const PERPETUAL_EXPIRES_AT = '2099-12-31'

export interface LicensePayload {
  customerName: string
  machineFingerprint: string
  issuedAt: string
  expiresAt: string
  graceDays: number
  edition: string
}

export interface SignedLicenseFile {
  payload: LicensePayload
  signatureBase64: string
}

export function canonicalLicensePayload(payload: LicensePayload): string {
  return JSON.stringify({
    customerName: payload.customerName,
    machineFingerprint: payload.machineFingerprint,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    graceDays: payload.graceDays ?? DEFAULT_GRACE_DAYS,
    edition: payload.edition ?? 'standard'
  })
}

const ED25519 = { name: 'Ed25519' } as unknown as AlgorithmIdentifier

function pemToBytes(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] as number)
  return btoa(binary)
}

/** يوقّع الترخيص بالمفتاح الخاص (PKCS#8 PEM) ويرجّع الملف اللي البرنامج بيقرأه. */
export async function signLicense(
  payload: LicensePayload,
  privateKeyPem: string
): Promise<SignedLicenseFile> {
  const privateKeyDer = pemToBytes(privateKeyPem).buffer as ArrayBuffer
  const key = await crypto.subtle.importKey('pkcs8', privateKeyDer, ED25519, false, ['sign'])
  const data = new TextEncoder().encode(canonicalLicensePayload(payload))
  const signature = await crypto.subtle.sign(ED25519, key, data)
  return { payload, signatureBase64: bytesToBase64(new Uint8Array(signature)) }
}

/** فحص التوقيع — مستخدم في الاختبارات وللتشخيص، مش في مسار التفعيل. */
export async function verifyLicense(
  signed: SignedLicenseFile,
  publicKeyPem: string
): Promise<boolean> {
  try {
    const publicKeyDer = pemToBytes(publicKeyPem).buffer as ArrayBuffer
    const key = await crypto.subtle.importKey('spki', publicKeyDer, ED25519, false, ['verify'])
    const data = new TextEncoder().encode(canonicalLicensePayload(signed.payload))
    const raw = atob(signed.signatureBase64)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
    return await crypto.subtle.verify(ED25519, key, bytes, data)
  } catch {
    return false
  }
}
