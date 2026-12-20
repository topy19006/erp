import { ipcMain } from 'electron'
import { ZodError } from 'zod'
import {
  assertHandlerDefinitions,
  runHandlerDef,
  type HandlerContext,
  type IpcHandlerDef
} from './registry'
import { formatZodError } from './validation'
import { createPrintJob } from '@main/services/printJob'

/** يحوّل أي خطأ إلى خطأ IPC برسالة عربية مفهومة. */
function toIpcError(err: unknown): Error {
  if (err instanceof ZodError) return new Error(formatZodError(err))
  if (err instanceof Error) return err
  return new Error('حدث خطأ غير متوقع أثناء تنفيذ العملية')
}

/**
 * نقطة التسجيل الوحيدة: تفرض الصلاحية والتحقق على كل أمر،
 * وترفض الإقلاع إن وُجد أمر بلا دور أو بلا مخطط تحقق.
 */
export function registerIpcHandlersFrom(
  /** في وضع الجهاز البعيد مفيش قاعدة بيانات محلية، فبيتبعت null. */
  ctx: HandlerContext | null,
  defs: readonly IpcHandlerDef[],
  remote?: { call: (channel: string, input?: unknown) => Promise<unknown> }
): void {
  assertHandlerDefinitions(defs)
  for (const def of defs) {
    ipcMain.handle(def.channel, async (_event, rawInput: unknown) => {
      try {
        // وضع الجهاز البعيد: نفس القناة، لكن التنفيذ على الجهاز الرئيسي.
        if (remote) return await remote.call(def.channel, rawInput)
        if (!ctx) throw new Error('مفيش اتصال بقاعدة البيانات ولا بالجهاز الرئيسي')
        // سياق لكل طلب: مهمة طباعة مستقلة (لو الأمر ده بيطلع مستند).
        const requestCtx: HandlerContext = {
          ...ctx,
          printJob: createPrintJob(() => ctx.getMainWindow())
        }
        const result = await runHandlerDef(def, requestCtx, rawInput)
        await requestCtx.printJob?.finish()
        return result
      } catch (err) {
        throw toIpcError(err)
      }
    })
  }
}

/**
 * أوامر محلية بتتنفذ على الجهاز نفسه في أي وضع (إعداد الشبكة وحالة الاتصال).
 * بتسجل بنفس السجل — نفس الصلاحية ونفس التحقق — بس بسياق محلي بدون قاعدة بيانات.
 */
export function registerLocalHandlersFrom(
  ctx: HandlerContext,
  defs: readonly IpcHandlerDef[]
): void {
  assertHandlerDefinitions(defs)
  for (const def of defs) {
    ipcMain.handle(def.channel, async (_event, rawInput: unknown) => {
      try {
        const requestCtx: HandlerContext = {
          ...ctx,
          printJob: createPrintJob(() => ctx.getMainWindow())
        }
        const result = await runHandlerDef(def, requestCtx, rawInput)
        await requestCtx.printJob?.finish()
        return result
      } catch (err) {
        throw toIpcError(err)
      }
    })
  }
}
