import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { z } from 'zod'
import { CreateUserSchema } from '@shared/contracts'
import { ROLES } from '@shared/constants'
import { createUser, listRoles, listUsers, resetUserPassword, softDeleteUser, unlockUserAccount, updateUser } from '@main/modules/auth/service'

/** مخطط تحقق لأمر UsersDeleteInput */
const UsersDeleteInput = z.object({ userId: z.number().int().positive() })

/** مخطط تحقق لأمر UsersUpdateInput */
const UsersUpdateInput =   z
  .object({
  id: z.number().int().positive(),
  fullName: z.string().min(2),
  role: z.enum(ROLES)
  })

/** مخطط تحقق لأمر UsersResetPasswordInput */
const UsersResetPasswordInput =   z
  .object({
  userId: z.number().int().positive(),
  newPassword: z.string().min(4)
  })

/** مخطط تحقق لأمر UsersUnlockInput */
const UsersUnlockInput = z.object({ userId: z.number().int().positive() })

/** أوامر users. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function usersHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'users:list',
      handler: ({ ctx }) => {
        return listUsers(ctx.sqlite)
      }
    }),
    command({
      channel: 'users:create',
      input: CreateUserSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createUser(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'users:delete',
      input: UsersDeleteInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        softDeleteUser(ctx.sqlite, session.userId, parsed.userId)
      }
    }),
    command({
      channel: 'users:update',
      input: UsersUpdateInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return updateUser(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'users:reset-password',
      input: UsersResetPasswordInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        resetUserPassword(ctx.sqlite, session.userId, parsed.userId, parsed.newPassword)
      }
    }),
    command({
      channel: 'users:unlock',
      input: UsersUnlockInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        unlockUserAccount(ctx.sqlite, session.userId, parsed.userId)
      }
    }),
    query({
      channel: 'roles:list',
      handler: ({ ctx }) => {
        return listRoles(ctx.sqlite)
      }
    }),
  ]
}
