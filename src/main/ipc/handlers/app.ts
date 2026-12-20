import type { IpcHandlerDef } from '../registry'
import { command, publicCommand, publicQuery } from '../registry'
import { SwitchRoleSchema, type AppSessionInfo } from '@shared/contracts'
import { type UserRole } from '@shared/constants'
import { z } from 'zod'
import { getLastBackupTimestamp } from '@main/services/backup'
import { writeAuditLog } from '@main/services/audit'
import { isSessionLocked } from '@main/modules/auth/lock'

/** أوامر app. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function appHandlers(): IpcHandlerDef[] {
  return [
    publicQuery({
      channel: 'app:get-session',
      handler: ({ ctx }) => {
        const s = ctx.getSession()
        if (!s) return null
        return {
          ...s,
          lastBackupAt: getLastBackupTimestamp(ctx.sqlite),
          locked: isSessionLocked()
        }
      }
    }),
    command({
      channel: 'app:switch-role',
      input: SwitchRoleSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        const oldRole = session.role
        const updated: AppSessionInfo = { ...session, role: parsed.role as UserRole }
        ctx.setSession(updated)
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'SWITCH_ROLE',
          tableName: 'session',
          recordId: String(session.userId),
          oldValue: { role: oldRole },
          newValue: { role: parsed.role }
        })
        return updated
      }
    }),
    publicQuery({
      channel: 'app:open-log-file',
      handler: async () => {
        // الاستيراد هنا مش في أول الملف: electron-log و electron مش موجودين في بيئة الاختبار،
        // والقناة دي بتتفتح بس من شاشة الخطأ وقت التشغيل الفعلي.
        try {
          const { default: log } = await import('electron-log')
          const { shell } = await import('electron')
          const filePath = log.transports.file.getFile().path
          await shell.openPath(filePath)
          return { path: filePath, opened: true }
        } catch {
          return { path: '', opened: false }
        }
      }
    }),
    publicCommand({
      channel: 'app:log-renderer-error',
      input: z.object({
        message: z.string().min(1).max(4000),
        stack: z.string().max(8000).optional()
      }),
      handler: async ({ input }) => {
        // أخطاء الواجهة بتتكتب في نفس ملف السجل المحلي عشان تبقى قابلة للمتابعة.
        try {
          const { default: log } = await import('electron-log')
          log.error(`Renderer error: ${input.message}`, input.stack ?? '')
          return { logged: true }
        } catch {
          return { logged: false }
        }
      }
    })
  ]
}
