import { ipcMain } from 'electron'
import { ZodError } from 'zod'
import {
  assertHandlerDefinitions,
  runHandlerDef,
  type HandlerContext,
  type IpcHandlerDef
} from './registry'
import { formatZodError } from './validation'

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
        return await runHandlerDef(def, ctx, rawInput)
      } catch (err) {
        throw toIpcError(err)
      }
    })
  }
}
