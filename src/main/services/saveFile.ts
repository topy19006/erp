import { dialog } from 'electron'
import type { BrowserWindow, SaveDialogOptions } from 'electron'
import type { HandlerContext } from '@main/ipc/types'

export interface SaveDialogResult {
  canceled: boolean
  filePath?: string
}

/**
 * مربع «حفظ باسم» اللي كل أوامر التصدير والطباعة بتستخدمه (حل 26).
 *
 * على الجهاز الرئيسي أو الجهاز المحلي: نفس السلوك القديم بالحرف — مربع حفظ على
 * شاشة المستخدم والملف بيتكتب على جهازه.
 *
 * لما الطلب جاي من جهاز بعيد على الشبكة: مفيش نافذة على السيرفر، فبندّي الأمر
 * مسار مؤقت، وبعد ما يخلص السيرفر بيرجّع الملف نفسه للعميل عشان يحفظه على جهازه.
 */
export async function saveDialog(
  ctx: HandlerContext,
  win: BrowserWindow | null | undefined,
  options: SaveDialogOptions
): Promise<SaveDialogResult> {
  if (ctx.delivery) {
    return { canceled: false, filePath: ctx.delivery.allocate(options) }
  }
  // طباعة مباشرة: بنسأل المستخدم يطبع ولا يحفظ، وبعد ما الأمر يكتب الملف
  // الـipc-main بيطبع على طابعة الجهاز ده (شوف services/printJob.ts).
  if (ctx.printJob) {
    const decision = await ctx.printJob.decide(options)
    if (decision === 'cancel') return { canceled: true }
    if (decision === 'print') return { canceled: false, filePath: ctx.printJob.allocate(options) }
  }
  return dialog.showSaveDialog(win ?? undefined!, options)
}
