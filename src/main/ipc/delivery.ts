import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'fs'
import { basename, extname, join } from 'path'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import type { FileFilter, SaveDialogOptions } from 'electron'

/**
 * تسليم الملفات من الجهاز الرئيسي للجهاز البعيد (حل 26).
 *
 * المطبعة فيها أكتر من جهاز: المحاسب على جهازه لازم يطبع فاتورة أو يصدّر تقرير،
 * والملف لازم ينزل على جهازه هو — مش على الجهاز الرئيسي.
 *
 * الطريقة: الأمر بيتنفذ على الجهاز الرئيسي زي ما هو (نفس القاعدة ونفس الصلاحية)،
 * لكن بدل ما يفتح مربع حفظ على شاشة السيرفر، بياخد مسار مؤقت. بعد ما الأمر يخلص،
 * السيرفر بيقرأ الملف المؤقت ويرجعه للعميل مع الرد، والعميل بيسأل المستخدم فين
 * يحفظه على جهازه ويكتبه. يعني كل جهاز بيطبع ويحفظ على جهازه، والقاعدة فضلت في
 * مكان واحد.
 */

/** أقصى حجم ملف ممكن يعدّي على الشبكة في رد واحد (بعد ترميز base64). */
export const MAX_DELIVERED_FILE_BYTES = 18 * 1024 * 1024

export interface DeliveredFilePayload {
  /** محتوى الملف بترميز base64. */
  base64: string
  /** الاسم المقترح اللي المستخدم هيشوفه في مربع الحفظ على جهازه. */
  defaultPath: string
  title: string
  filters?: FileFilter[]
  byteSize: number
}

interface PendingDelivery {
  path: string
  defaultPath: string
  title: string
  filters?: FileFilter[]
}

export interface DeliveryCollector {
  /** بترجع مسار مؤقت بيتكتب فيه الملف بدل مربع الحفظ على السيرفر. */
  allocate: (options: SaveDialogOptions) => string
  /** آخر ملف اتكتب (أو null لو الأمر ما كتبش ملف) بعد تنفيذ الأمر. */
  finish: () => DeliveredFilePayload | null
  /** تنظيف الملفات المؤقتة بعد الرد. */
  dispose: () => void
}

function extensionOf(options: SaveDialogOptions): string {
  const fromName = extname(String(options.defaultPath ?? ''))
  if (fromName) return fromName
  const first = options.filters?.[0]?.extensions?.[0]
  return first ? `.${first}` : ''
}

export function createDeliveryCollector(): DeliveryCollector {
  let dir: string | null = null
  const pending: PendingDelivery[] = []

  function ensureDir(): string {
    if (!dir) {
      dir = join(tmpdir(), 'allam-erp-out', randomUUID())
      mkdirSync(dir, { recursive: true })
    }
    return dir
  }

  return {
    allocate(options) {
      const suggested = basename(String(options.defaultPath ?? '')) || 'ملف'
      const name = extname(suggested) ? suggested : `${suggested}${extensionOf(options)}`
      const path = join(ensureDir(), `${randomUUID()}-${name}`)
      pending.push({
        path,
        defaultPath: name,
        title: String(options.title ?? ''),
        filters: options.filters
      })
      return path
    },
    finish() {
      const last = pending.pop()
      if (!last) return null
      if (!existsSync(last.path)) return null
      const size = statSync(last.path).size
      if (size > MAX_DELIVERED_FILE_BYTES) {
        throw new Error(
          'الملف أكبر من المسموح نقله على الشبكة، اعمل التصدير ده على الجهاز الرئيسي'
        )
      }
      const bytes = readFileSync(last.path)
      return {
        base64: bytes.toString('base64'),
        defaultPath: last.defaultPath,
        title: last.title,
        filters: last.filters,
        byteSize: size
      }
    },
    dispose() {
      pending.length = 0
      if (dir) {
        rmSync(dir, { recursive: true, force: true })
        dir = null
      }
    }
  }
}
