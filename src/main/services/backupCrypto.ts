import { createCipheriv, createDecipheriv, randomBytes, type CipherGCM, type DecipherGCM } from 'crypto'
import {
  chmodSync,
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import { dirname, join } from 'path'
import { pipeline } from 'stream/promises'

/**
 * تشفير النسخ الاحتياطية (AES-256-GCM).
 *
 * المفتاح بيتحفظ برّه مجلد النسخ (في <بيانات البرنامج>/keys/backup.key بصلاحية 600)،
 * فالنسخة اللي بتتنسخ على فلاشة أو هارد خارجي تبقى بلا قيمة لوحدها.
 * لو المفتاح ضاع مفيش طريقة لفك النسخ المشفّرة، عشان كده البرنامج بيسمح بتصدير
 * نسخة من المفتاح لمكان آمن يختاره صاحب المصنع.
 */

/** بصمة أول الملف بتقول إنه مشفّر بالبرنامج ده. */
export const ENCRYPTED_MAGIC = Buffer.from('ALLAMENC1', 'utf8')
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const HEADER_BYTES = ENCRYPTED_MAGIC.length + IV_BYTES + TAG_BYTES

export function getBackupKeyPath(baseDir: string): string {
  return join(baseDir, 'keys', 'backup.key')
}

/** يقرأ المفتاح الموجود أو ينشئ واحد جديد بصلاحية مقفولة. */
export function ensureBackupKey(keyPath: string): { key: Buffer; created: boolean } {
  const existing = readBackupKey(keyPath)
  if (existing) return { key: existing, created: false }
  mkdirSync(dirname(keyPath), { recursive: true })
  const key = randomBytes(KEY_BYTES)
  writeFileSync(keyPath, key, { mode: 0o600 })
  try {
    chmodSync(keyPath, 0o600)
  } catch {
    // ويندوز مش بيدعم chmod بنفس الطريقة؛ الملف بيبقى جوه مجلد بيانات البرنامج.
  }
  return { key, created: true }
}

export function readBackupKey(keyPath: string): Buffer | null {
  try {
    const raw = readFileSync(keyPath)
    return raw.length === KEY_BYTES ? raw : null
  } catch {
    return null
  }
}

export function isEncryptedBackupFile(filePath: string): boolean {
  if (!existsSync(filePath)) return false
  if (statSync(filePath).size < ENCRYPTED_MAGIC.length) return false
  const fd = openSync(filePath, 'r')
  try {
    const head = Buffer.alloc(ENCRYPTED_MAGIC.length)
    readSync(fd, head, 0, head.length, 0)
    return head.equals(ENCRYPTED_MAGIC)
  } catch {
    return false
  } finally {
    closeSync(fd)
  }
}

/** يشفر ملف قاعدة بيانات كامل إلى ملف واحد: بصمة + iv + tag + محتوى مشفّر. */
export async function encryptFileTo(plainPath: string, outPath: string, key: Buffer): Promise<void> {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv) as CipherGCM
  const bodyPath = `${outPath}.body`
  await pipeline(createReadStream(plainPath), cipher, createWriteStream(bodyPath))
  const tag = cipher.getAuthTag()
  const header = Buffer.concat([ENCRYPTED_MAGIC, iv, tag])
  writeFileSync(outPath, header)
  try {
    await pipeline(createReadStream(bodyPath), createWriteStream(outPath, { flags: 'a' }))
  } finally {
    if (existsSync(bodyPath)) unlinkSync(bodyPath)
  }
}

/** يفك نسخة مشفّرة إلى ملف قاعدة بيانات عادي. بيرمي لو الملف تالف أو المفتاح غلط. */
export async function decryptFileTo(encPath: string, outPath: string, key: Buffer): Promise<void> {
  const size = statSync(encPath).size
  if (size <= HEADER_BYTES) {
    throw new Error('ملف النسخة المشفّرة تالف أو غير مكتمل')
  }
  const header = Buffer.alloc(HEADER_BYTES)
  const fd = openSync(encPath, 'r')
  try {
    readSync(fd, header, 0, HEADER_BYTES, 0)
  } finally {
    closeSync(fd)
  }
  if (!header.subarray(0, ENCRYPTED_MAGIC.length).equals(ENCRYPTED_MAGIC)) {
    throw new Error('الملف ليس نسخة مشفّرة من هذا البرنامج')
  }
  const iv = header.subarray(ENCRYPTED_MAGIC.length, ENCRYPTED_MAGIC.length + IV_BYTES)
  const tag = header.subarray(ENCRYPTED_MAGIC.length + IV_BYTES, HEADER_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', key, iv) as DecipherGCM
  decipher.setAuthTag(tag)
  await pipeline(
    createReadStream(encPath, { start: HEADER_BYTES }),
    decipher,
    createWriteStream(outPath)
  )
}
