import type { IpcHandlerDef } from '../registry'
import { command, publicCommand, publicQuery } from '../registry'
import { ChangePasswordSchema, LoginSchema, type AppSessionInfo } from '@shared/contracts'
import { APP_VERSION } from '@shared/constants'
import { authenticateUser, changeUserPassword } from '@main/modules/auth/service'
import { getLastBackupTimestamp } from '@main/services/backup'

/** أوامر auth. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function authHandlers(): IpcHandlerDef[] {
  return [
    publicCommand({
      channel: 'auth:login',
      input: LoginSchema,
      handler: ({ ctx, input }) => {
        const parsed = input
        const auth = authenticateUser(ctx.sqlite, parsed.username, parsed.password)
        const session: AppSessionInfo = {
          ...auth,
          appVersion: APP_VERSION,
          dbPath: ctx.dbPath,
          lastBackupAt: getLastBackupTimestamp(ctx.sqlite)
        }
        ctx.setSession(session)
        return session
      }
    }),
    publicQuery({
      channel: 'auth:logout',
      handler: ({ ctx }) => {
        ctx.setSession(null)
      }
    }),
    command({
      channel: 'auth:change-password',
      input: ChangePasswordSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        changeUserPassword(ctx.sqlite, session.userId, parsed.currentPassword, parsed.newPassword)
        const updated: AppSessionInfo = { ...session, mustChangePassword: false }
        ctx.setSession(updated)
        return updated
      }
    }),
  ]
}
