import { writeFileSync } from 'fs'
import { dialog } from 'electron'
import type { BrowserWindow } from 'electron'
import type { DeliveredFilePayload } from '@main/ipc/delivery'
import { askPrintChoice, isPrintablePdf, printPdfFile, printTempPath } from '@main/services/printJob'

/**
 * حفظ الملفات اللي جاية من الجهاز الرئيسي (حل 26).
 *
 * الأمر اتنفذ على السيرفر (نفس القاعدة والصلاحيات)، والملف رجع مع الرد. هنا
 * المستخدم بيختار: يطبعه على طابعة جهازه (حوار الطباعة بتاع ويندوز) ولا يحفظه
 * PDF على جهازه. النتيجة بنفس شكل الأمر الأصلي عشان الواجهة ما تفرقش بين
 * جهاز محلي وجهاز بعيد.
 */
export interface MaterializedFile {
  canceled: boolean
  filePath?: string
  /** المستخدم اختار الطباعة، فمفيش ملف محفوظ. */
  printed?: boolean
}

export async function materializeRemoteFile(
  getWindow: () => BrowserWindow | null,
  payload: DeliveredFilePayload
): Promise<MaterializedFile> {
  if (isPrintablePdf({ defaultPath: payload.defaultPath, filters: payload.filters })) {
    const decision = await askPrintChoice(getWindow)
    if (decision === 'cancel') return { canceled: true }
    if (decision === 'print') {
      const path = printTempPath({ defaultPath: payload.defaultPath })
      writeFileSync(path, Buffer.from(payload.base64, 'base64'))
      await printPdfFile(getWindow, path)
      return { canceled: false, printed: true }
    }
  }

  const result = await dialog.showSaveDialog(getWindow() ?? undefined!, {
    title: payload.title || 'حفظ الملف',
    defaultPath: payload.defaultPath,
    filters: payload.filters
  })
  if (result.canceled || !result.filePath) return { canceled: true }
  writeFileSync(result.filePath, Buffer.from(payload.base64, 'base64'))
  return { canceled: false, filePath: result.filePath }
}

/** بيحط مسار الملف اللي المستخدم اختاره على جهازه في نتيجة الأمر. */
export function withLocalFilePath(result: unknown, filePath: string): unknown {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const record = result as Record<string, unknown>
    if ('filePath' in record || 'canceled' in record) {
      return { ...record, canceled: false, filePath }
    }
  }
  return result
}
