import { existsSync, mkdirSync } from 'fs'
import { basename, extname, join } from 'path'
import { pathToFileURL } from 'url'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import { dialog, shell } from 'electron'
import type { BrowserWindow, SaveDialogOptions } from 'electron'

/**
 * الطباعة المباشرة على طابعة الجهاز اللي ضغط الزرار (حل 26).
 *
 * المستند بيتولد على الجهاز الرئيسي (نفس الـHTML اللي بيطلع الـPDF بالحرف)،
 * وبعدين:
 * - على الجهاز الرئيسي نفسه: بيتطبع من الملف اللي اتولد على طول.
 * - على جهاز عميل: الملف بيرجع للعميل الأول، وبعدين بيتطبع على طابعته هو.
 * في الحالتين حوار الطباعة بتاع ويندوز هو اللي بيظهر، والمستخدم بيختار الطابعة.
 *
 * لو الطابعة/العارض رفض الطباعة، الملف بيتفتح في العارض الافتراضي عشان
 * المستخدم يطبع من عنده بدل ما الشغل يقف.
 */

export type PrintDecision = 'print' | 'save' | 'cancel'

export interface PrintResult {
  printed: boolean
  error?: string
}

export interface PrintJob {
  /** يسأل المستخدم: طباعة ولا حفظ PDF؟ (المستندات اللي مش PDF بتتحفظ عادي) */
  decide: (options: SaveDialogOptions) => Promise<PrintDecision>
  /** مسار مؤقت للملف اللي هيتطبع بعد تنفيذ الأمر. */
  allocate: (options: SaveDialogOptions) => string
  /** بعد تنفيذ الأمر: يطبع الملف لو المستخدم اختار الطباعة. */
  finish: () => Promise<PrintResult | null>
}

/** هل الأمر ده بيطلع PDF؟ (الطباعة معناها حاجة بس للمستندات) */
export function isPrintablePdf(options: {
  defaultPath?: string
  filters?: SaveDialogOptions['filters']
}): boolean {
  const name = String(options.defaultPath ?? '').toLowerCase()
  if (name.endsWith('.pdf')) return true
  return (options.filters ?? []).some((filter) =>
    (filter.extensions ?? []).some((extension) => extension.toLowerCase() === 'pdf')
  )
}

/** سؤال المستخدم: طباعة على الطابعة ولا حفظ PDF؟ */
export async function askPrintChoice(
  getWindow: () => BrowserWindow | null,
  message = 'تحب تطبع المستند على الطابعة، ولا تحفظه PDF على الجهاز؟'
): Promise<PrintDecision> {
  const result = await dialog.showMessageBox(getWindow() ?? undefined!, {
    type: 'question',
    title: 'طباعة',
    message,
    buttons: ['طباعة', 'حفظ PDF', 'إلغاء'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  })
  if (result.response === 0) return 'print'
  if (result.response === 1) return 'save'
  return 'cancel'
}

/** مسار مؤقت لملف هيبتطبع (بيتحذف لوحده مع ملفات النظام المؤقتة). */
export function printTempPath(options: { defaultPath?: string; filters?: SaveDialogOptions['filters'] }): string {
  const dir = join(tmpdir(), 'allam-erp-print')
  mkdirSync(dir, { recursive: true })
  const suggested = basename(String(options.defaultPath ?? '')) || 'document'
  const name = extname(suggested) ? suggested : `${suggested}.pdf`
  return join(dir, `${randomUUID()}-${name}`)
}

/** بيطبع ملف PDF على طابعة الجهاز ده بحوار الطباعة العادي. */
export async function printPdfFile(
  getWindow: () => BrowserWindow | null,
  path: string
): Promise<PrintResult> {
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(pathToFileURL(path).toString())
    const result = await new Promise<PrintResult>((resolve) => {
      win.webContents.print(
        { silent: false, printBackground: true },
        (success, failureReason) =>
          resolve(success ? { printed: true } : { printed: false, error: failureReason || '' })
      )
    })
    if (result.printed) return result
    // الطابعة/العارض رفض: نفتح الملف عشان المستخدم يطبع من عنده.
    await shell.openPath(path)
    return { printed: true, error: result.error }
  } catch (err) {
    await shell.openPath(path)
    return { printed: true, error: err instanceof Error ? err.message : String(err) }
  } finally {
    win.destroy()
  }
}

export function createPrintJob(getWindow: () => BrowserWindow | null): PrintJob {
  let pending: string | null = null
  return {
    decide: async (options) => (isPrintablePdf(options) ? askPrintChoice(getWindow) : 'save'),
    allocate: (options) => {
      pending = printTempPath(options)
      return pending
    },
    finish: async () => {
      const path = pending
      pending = null
      if (!path || !existsSync(path)) return null
      return printPdfFile(getWindow, path)
    }
  }
}
