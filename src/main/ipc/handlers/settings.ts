import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { UpdateSettingSchema } from '@shared/contracts'
import { listSettings, markAllSettingsReviewed, updateSetting } from '@main/modules/settings/service'

/** أوامر settings. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function settingsHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'settings:list',
      handler: ({ ctx }) => {
        return listSettings(ctx.sqlite)
      }
    }),
    command({
      channel: 'settings:update',
      input: UpdateSettingSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return updateSetting(ctx.sqlite, session.userId, parsed.key, parsed.value)
      }
    }),
    query({
      channel: 'settings:mark-reviewed',
      handler: ({ ctx, session }) => {
        return markAllSettingsReviewed(ctx.sqlite, session.userId)
      }
    }),
    query({
      channel: 'settings:pick-backup-folder',
      handler: async ({ ctx, session }) => {
        const win = ctx.getMainWindow()
        const picked = await dialog.showOpenDialog(win ?? undefined!, {
          title: 'اختر مجلد النسخ الاحتياطي',
          properties: ['openDirectory', 'createDirectory']
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        updateSetting(ctx.sqlite, session.userId, 'backup_folder', picked.filePaths[0])
        return picked.filePaths[0]
      }
    }),
  ]
}
