import { registerIpcHandlersFrom, registerLocalHandlersFrom } from './ipc-main'
import { allIpcHandlers } from './handlers/index'
import { localHandlers } from './handlers/local'
import type { HandlerContext } from './types'

export type { HandlerContext }

/**
 * يسجّل كل أوامر IPC: الصلاحية ثم التحقق ثم التنفيذ.
 *
 * `remote` بيتحط في وضع «جهاز بعيد» (حل 26): ساعتها كل قناة بتتحول لطلب واحد
 * على الجهاز الرئيسي، والصلاحية والتحقق بيتنفذوا هناك بنفس السجل — فمفيش
 * نسخة تانية من قواعد الصلاحية على الأجهزة التانية.
 */
export function registerIpcHandlers(
  ctx: HandlerContext | null,
  remote?: { call: (channel: string, input?: unknown) => Promise<unknown> }
): void {
  registerIpcHandlersFrom(ctx, allIpcHandlers(), remote)
}

/** أوامر الشبكة المحلية (إعداد الجهاز وحالة الاتصال) — بتتسجل في كل الأوضاع. */
export function registerNetworkLocalHandlers(ctx: HandlerContext): void {
  registerLocalHandlersFrom(ctx, localHandlers())
}

/**
 * وضع جهاز العميل: أوامر الشبكة المحلية بتتنفذ على الجهاز ده، وكل أوامر الشغل
 * بتتبعت للجهاز الرئيسي. مفيش قاعدة بيانات محلية خالص.
 */
export function registerClientIpcHandlers(
  ctx: HandlerContext,
  remote: { call: (channel: string, input?: unknown) => Promise<unknown> }
): void {
  registerLocalHandlersFrom(ctx, localHandlers())
  registerIpcHandlersFrom(null, allIpcHandlers(), remote)
}
