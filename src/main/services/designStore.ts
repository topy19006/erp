import { copyFile, mkdir, stat } from 'fs/promises'
import { existsSync } from 'fs'
import { basename, extname, join } from 'path'
import { app } from 'electron'
import { fileHash } from '@main/modules/silkscreen/techPack'

/**
 * نسخة ملفات التصميم جوه مجلد البرنامج (حل 5).
 *
 * المشكلة: صورة التصميم كانت بتتخزن كمسار ملف على الفلاشة أو الديسك الخارجي.
 * لو الفلاشة اتشالت أو الملف اتحرك، الأمر بيفضل بلا تصميم — والورقة الفنية
 * بتطلع فاضية والورشة مش عارفة تطبع إيه.
 *
 * الحل: أول ما المستخدم يختار ملف، بناخد نسخة جوه مجلد بيانات البرنامج
 * (`userData/designs`) وبنسجّل بصمة SHA-256. البصمة هي اللي بتثبت إن النسخة
 * اللي في الأمر هي نفسها اللي اتوافق عليها، وإنها ما اتغيّرتش بعد كده.
 */

/** أقصى حجم ملف تصميم بناخده (بايت). أكبر من كده غالبًا ملف طباعة ضخم مش صورة. */
export const MAX_DESIGN_FILE_BYTES = 25 * 1024 * 1024

/** الامتدادات المقبولة — نفس اللي بيسألها مربع اختيار الملف. */
export const DESIGN_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.pdf', '.ai', '.psd', '.tif', '.tiff']

export type DesignCopyStatus = 'ok' | 'missing' | 'changed'

export interface StoredDesign {
  /** المسار جوه مجلد البرنامج — ده اللي بيتخزن في الأمر. */
  storedPath: string
  /** بصمة SHA-256 للملف. */
  hash: string
  bytes: number
  fileName: string
  /** النسخة كانت موجودة قبل كده بنفس البصمة فما اتعملتش نسخة تانية. */
  deduped: boolean
}

/** مجلد نسخ التصميمات جوه بيانات البرنامج. */
export function designStoreDir(): string {
  return join(app.getPath('userData'), 'designs')
}

function safeBaseName(sourcePath: string): string {
  const name = basename(sourcePath).replace(/[\\/:*?"<>|\s]+/g, '_')
  return name.length > 0 ? name.slice(0, 120) : 'design'
}

function assertDesignSource(sourcePath: string, sizeBytes: number): void {
  const ext = extname(sourcePath).toLowerCase()
  if (!DESIGN_EXTENSIONS.includes(ext)) {
    throw new Error(`صيغة ملف التصميم مش مدعومة (${ext || 'بدون امتداد'})`)
  }
  if (sizeBytes <= 0) throw new Error('ملف التصميم فاضي')
  if (sizeBytes > MAX_DESIGN_FILE_BYTES) {
    throw new Error('ملف التصميم أكبر من المسموح (٢٥ ميجا) — صغّره أو صدّره PDF')
  }
}

/**
 * نسخ ملف التصميم جوه البرنامج.
 *
 * نفس الملف لو اتختار تاني (نفس البصمة) مش بيتنسخش تاني — بنرجّع النسخة
 * الموجودة. كده نفس التصميم المستخدم في ١٠ أوامر مالوش ١٠ نسخ على الديسك.
 */
export async function storeDesignCopy(sourcePath: string): Promise<StoredDesign> {
  if (!sourcePath || !existsSync(sourcePath)) {
    throw new Error('ملف التصميم غير موجود في المسار ده')
  }
  const info = await stat(sourcePath)
  if (!info.isFile()) throw new Error('المسار المختار مش ملف')
  assertDesignSource(sourcePath, info.size)

  const hash = await fileHash(sourcePath)
  const dir = designStoreDir()
  await mkdir(dir, { recursive: true })
  const fileName = `${hash.slice(0, 16)}-${safeBaseName(sourcePath)}`
  const storedPath = join(dir, fileName)

  if (existsSync(storedPath)) {
    const existing = await stat(storedPath)
    if (existing.size === info.size) {
      return { storedPath, hash, bytes: existing.size, fileName, deduped: true }
    }
  }

  await copyFile(sourcePath, storedPath)
  const copied = await stat(storedPath)
  return { storedPath, hash, bytes: copied.size, fileName, deduped: false }
}

/**
 * فحص نسخة التصميم المخزّنة: موجودة؟ ونفس البصمة؟
 * «changed» معناها الملف اللي جوه البرنامج اتغيّر أو اتبدّل بعد ما الأمر اتسجل.
 */
export async function verifyDesignCopy(
  storedPath: string,
  expectedHash: string
): Promise<{ status: DesignCopyStatus; actualHash: string | null }> {
  if (!storedPath || !existsSync(storedPath)) return { status: 'missing', actualHash: null }
  const actualHash = await fileHash(storedPath)
  if (!expectedHash) return { status: 'ok', actualHash }
  return { status: actualHash === expectedHash ? 'ok' : 'changed', actualHash }
}
