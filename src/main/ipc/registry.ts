import type { z, ZodTypeAny } from 'zod'
import type { AppSessionInfo } from '@shared/contracts'
import type { UserRole } from '@shared/constants'
import { requireRole } from '@main/modules/auth/service'
import { getChannelAccess, rolesForAccess, type IpcAccess } from './access-matrix'
import { validateIpcInput } from './validation'
import { checkLicenseGate } from './licenseGate'
import type { HandlerContext } from './types'

export type { HandlerContext }

export type IpcHandlerArgs = {
  ctx: HandlerContext
  session: AppSessionInfo
  input: unknown
}

interface HandlerBase {
  /** قناة IPC كما تناديها الواجهة. */
  channel: string
  /** الصلاحية المسجلة في المصفوفة، تُقرأ عند التعريف وترفض الأمر إن كانت مفقودة. */
  access: IpcAccess
  /** هل يستقبل الأمر مدخلات من الواجهة. */
  expectsInput: boolean
  /** هل الأمر بيكتب في الداتابيز؟ (البوابة بترفض الكتابة في الوضع المحدود) */
  mutates: boolean
  /** مخطط التحقق الملزم للأوامر التي تستقبل مدخلات. */
  schema?: ZodTypeAny
  validate: (rawInput: unknown) => unknown
  invoke: (ctx: HandlerContext, session: AppSessionInfo | null, input: unknown) => unknown
}

/** تعريف أمر IPC واحد جاهز للتسجيل. */
export type IpcHandlerDef = Readonly<HandlerBase>

function defineAccess(channel: string, kind: 'public' | 'session'): IpcAccess {
  const access = getChannelAccess(channel)
  if (kind === 'public' && access.kind !== 'public') {
    throw new Error(`الأمر ${channel} مسجل بأدوار ولا يمكن تعريفه كأمر عام`)
  }
  if (kind === 'session' && access.kind === 'public') {
    throw new Error(`الأمر ${channel} مسجل كأمر عام ويجب أن يكون عاماً أو تُحدد له أدوار`)
  }
  if (access.kind === 'roles' && access.roles.length === 0) {
    throw new Error(`الأمر ${channel} بلا أدوار: كل أمر يجب أن يحدد من ينفذه`)
  }
  return access
}

/** أمر يستقبل مدخلات من الواجهة؛ مخطط Zod إلزامي. */
export function command<S extends ZodTypeAny, R>(options: {
  channel: string
  input: S
  /** بعض الأوامر تُستدعى بلا مدخلات وتعالج {} كقيمة افتراضية. */
  emptyInputIsValid?: boolean
  handler: (args: { ctx: HandlerContext; session: AppSessionInfo; input: z.infer<S> }) => R | Promise<R>
}): IpcHandlerDef {
  const access = defineAccess(options.channel, 'session')
  return {
    channel: options.channel,
    access,
    expectsInput: true,
    mutates: true,
    schema: options.input,
    validate: (rawInput) =>
      validateIpcInput(options.input, rawInput, {
        defaultToEmptyObject: options.emptyInputIsValid === true
      }),
    invoke: (ctx, session, input) =>
      options.handler({
        ctx,
        session: session as AppSessionInfo,
        input: input as z.infer<S>
      })
  }
}

/** أمر لا يستقبل مدخلات: أي payload يُرسل إليه يُرفض. */
export function query<R>(options: {
  channel: string
  handler: (args: { ctx: HandlerContext; session: AppSessionInfo }) => R | Promise<R>
}): IpcHandlerDef {
  const access = defineAccess(options.channel, 'session')
  return {
    channel: options.channel,
    access,
    expectsInput: false,
    mutates: false,
    validate: (rawInput) => rejectUnexpectedInput(options.channel, rawInput),
    invoke: (ctx, session) => options.handler({ ctx, session: session as AppSessionInfo })
  }
}

/** أمر عام يُستدعى قبل تسجيل الدخول ويستقبل مدخلات. */
export function publicCommand<S extends ZodTypeAny, R>(options: {
  channel: string
  input: S
  emptyInputIsValid?: boolean
  handler: (args: {
    ctx: HandlerContext
    session: AppSessionInfo | null
    input: z.infer<S>
  }) => R | Promise<R>
}): IpcHandlerDef {
  const access = defineAccess(options.channel, 'public')
  return {
    channel: options.channel,
    access,
    expectsInput: true,
    mutates: true,
    schema: options.input,
    validate: (rawInput) =>
      validateIpcInput(options.input, rawInput, {
        defaultToEmptyObject: options.emptyInputIsValid === true
      }),
    invoke: (ctx, session, input) =>
      options.handler({ ctx, session, input: input as z.infer<S> })
  }
}

/** أمر عام بلا مدخلات (جلسة التطبيق، الخروج، حالة الترخيص). */
export function publicQuery<R>(options: {
  channel: string
  handler: (args: { ctx: HandlerContext; session: AppSessionInfo | null }) => R | Promise<R>
}): IpcHandlerDef {
  const access = defineAccess(options.channel, 'public')
  return {
    channel: options.channel,
    access,
    expectsInput: false,
    mutates: false,
    validate: (rawInput) => rejectUnexpectedInput(options.channel, rawInput),
    invoke: (ctx, session) => options.handler({ ctx, session })
  }
}

function rejectUnexpectedInput(channel: string, rawInput: unknown): undefined {
  if (rawInput !== undefined) {
    throw new Error(`الأمر ${channel} لا يستقبل مدخلات`)
  }
  return undefined
}

/** يفرض الدور ثم يعيد الجلسة، ويرفض الأمر إن لم تكن الصلاحية محددة. */
export function requireSession(
  ctx: HandlerContext,
  def: IpcHandlerDef
): AppSessionInfo | null {
  if (def.access.kind === 'public') return ctx.getSession()
  const roles: readonly UserRole[] = rolesForAccess(def.access)
  if (roles.length === 0) {
    throw new Error(`الأمر ${def.channel} بلا أدوار محددة`)
  }
  return requireRole(ctx.getSession(), roles)
}

/** ينفذ أمراً واحداً كما تفعل قناة IPC: صلاحية ← تحقق ← تنفيذ. */
export function runHandlerDef(def: IpcHandlerDef, ctx: HandlerContext, rawInput: unknown): unknown {
  // بوابة الترخيص: الوضع المحدود (قراءة فقط) + ميزات الباقة.
  const blocked = checkLicenseGate(def, ctx.licensePath)
  if (blocked) throw new Error(blocked)
  const session = requireSession(ctx, def)
  const input = def.validate(rawInput)
  return def.invoke(ctx, session, input)
}

/**
 * تحقق إقلاع: لا أوامر مكررة، ولا أمر بدون دور، ولا تعريف يخالف المصفوفة.
 * أي مخالفة توقف التسجيل قبل أن تُفتح أي قناة.
 */
export function assertHandlerDefinitions(defs: readonly IpcHandlerDef[]): void {
  const seen = new Set<string>()
  for (const def of defs) {
    if (seen.has(def.channel)) {
      throw new Error(`أمر مكرر في السجل: ${def.channel}`)
    }
    seen.add(def.channel)
    const access = getChannelAccess(def.channel)
    if (access.kind !== def.access.kind) {
      throw new Error(`الأمر ${def.channel} معرّف بصلاحية تختلف عن المصفوفة`)
    }
    if (access.kind !== 'public' && rolesForAccess(access).length === 0) {
      throw new Error(`الأمر ${def.channel} بلا أدوار محددة`)
    }
  }
}

/** أسماء القنوات المسجلة — تُستخدم في الاختبارات وفي سجل الإقلاع. */
export function channelsOf(defs: readonly IpcHandlerDef[]): string[] {
  return defs.map((def) => def.channel)
}

/**
 * أمر قراءة يستقبل مدخلات (كشف، بحث، تقرير بفلتر) — من غير ما يتحسب كتابة،
 * فالوضع المحدود للترخيص مايمنعوش.
 */
export function readCommand<S extends ZodTypeAny, R>(options: {
  channel: string
  input: S
  emptyInputIsValid?: boolean
  handler: (args: { ctx: HandlerContext; session: AppSessionInfo; input: z.infer<S> }) => R | Promise<R>
}): IpcHandlerDef {
  const access = defineAccess(options.channel, 'session')
  return {
    channel: options.channel,
    access,
    expectsInput: true,
    mutates: false,
    schema: options.input,
    validate: (rawInput) =>
      validateIpcInput(options.input, rawInput, {
        defaultToEmptyObject: options.emptyInputIsValid === true
      }),
    invoke: (ctx, session, input) =>
      options.handler({
        ctx,
        session: session as AppSessionInfo,
        input: input as z.infer<S>
      })
  }
}
