import type { IpcHandlerDef } from '../registry'
import { command, publicCommand, publicQuery, query } from '../registry'
import { ChangePasswordSchema, LoginSchema, type AppSessionInfo } from '@shared/contracts'
import { APP_VERSION } from '@shared/constants'
import { z } from 'zod'
import { authenticateUser, changeUserPassword } from '@main/modules/auth/service'
import {
  getLockedAt,
  isSessionLocked,
  lockSession,
  resetLockState,
  unlockSession
} from '@main/modules/auth/lock'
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
        resetLockState()
        const session: AppSessionInfo = {
          ...auth,
          appVersion: APP_VERSION,
          dbPath: ctx.dbPath,
          lastBackupAt: getLastBackupTimestamp(ctx.sqlite),
          locked: false
        }
        ctx.setSession(session)
        return session
      }
    }),
    publicQuery({
      channel: 'auth:logout',
      handler: ({ ctx }) => {
        resetLockState()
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
    query({
      channel: 'auth:lock',
      handler: ({ ctx, session }) => {
        lockSession(ctx.sqlite, session)
        ctx.setSession({ ...session, locked: true })
        return { locked: true, lockedAt: getLockedAt() }
      }
    }),
    command({
      channel: 'auth:unlock',
      input: z.object({ password: z.string().min(1).max(200) }),
      handler: ({ ctx, session, input }) => {
        if (!isSessionLocked()) {
          ctx.setSession({ ...session, locked: false })
          return { locked: false }
        }
        const res = unlockSession(ctx.sqlite, session, input.password)
        if (res.forcedLogout) {
          ctx.setSession(null)
          return { locked: false, forcedLogout: true }
        }
        ctx.setSession({ ...session, locked: false })
        return { locked: false, forcedLogout: false }
      }
    })
  ]
}
