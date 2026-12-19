import type { IpcHandlerDef } from '../registry'
import { command, publicQuery } from '../registry'
import { SwitchRoleSchema, type AppSessionInfo } from '@shared/contracts'
import { type UserRole } from '@shared/constants'
import { getLastBackupTimestamp } from '@main/services/backup'
import { writeAuditLog } from '@main/services/audit'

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
          lastBackupAt: getLastBackupTimestamp(ctx.sqlite)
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
  ]
}
