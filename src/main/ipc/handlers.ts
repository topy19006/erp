import { registerIpcHandlersFrom } from './ipc-main'
import { allIpcHandlers } from './handlers/index'
import type { HandlerContext } from './types'

export type { HandlerContext }

/**
 * يسجّل كل أوامر IPC: الصلاحية ثم التحقق ثم التنفيذ.
 *
 * `remote` بيتحط في وضع «جهاز بعيد» (حل 29): ساعتها كل قناة بتتحول لطلب واحد
 * على الجهاز الرئيسي، والصلاحية والتحقق بيتنفذوا هناك بنفس السجل — فمفيش
 * نسخة تانية من قواعد الصلاحية على الأجهزة التانية.
 */
export function registerIpcHandlers(
  ctx: HandlerContext | null,
  remote?: { call: (channel: string, input?: unknown) => Promise<unknown> }
): void {
  registerIpcHandlersFrom(ctx, allIpcHandlers(), remote)
}
