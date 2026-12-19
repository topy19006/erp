import { registerIpcHandlersFrom } from './ipc-main'
import { allIpcHandlers } from './handlers/index'
import type { HandlerContext } from './types'

export type { HandlerContext }

/** يسجّل كل أوامر IPC: الصلاحية ثم التحقق ثم التنفيذ. */
export function registerIpcHandlers(ctx: HandlerContext): void {
  registerIpcHandlersFrom(ctx, allIpcHandlers())
}
