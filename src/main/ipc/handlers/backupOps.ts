import { dialog } from 'electron'
import { z } from 'zod'
import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import {
  BackupDestinationPickSchema,
  BackupScheduleInputSchema,
  UpdatePrefsSchema
} from '@shared/contracts'
import {
  backupScheduleDto,
  detectGoogleDriveFolders,
  saveBackupSchedule,
  testBackupDestination,
  writeBackupSetting
} from '@main/services/backupSchedule'
import {
  checkForUpdates,
  downloadAvailableUpdate,
  getUpdateState,
  installDownloadedUpdate,
  saveAutoUpdatePrefs
} from '@main/services/autoUpdate'
import { writeAuditLog } from '@main/services/audit'

const DestinationTestInput = z.object({
  folder: z.string().max(500).optional()
})

const EmptyInput = z.object({})

const DESTINATION_TITLES: Record<string, string> = {
  local: 'اختر مجلد النسخ الاحتياطي على الجهاز',
  network: 'اختر مجلد النسخ الاحتياطي على الشبكة',
  google_drive: 'اختر مجلد Google Drive المتزامن'
}

/**
 * أوامر النسخ الاحتياطي المجدول والتحديث التلقائي.
 * الصلاحية والتحقق مفروضان مركزياً من السجل، والنسخ نفسها بتتنفذ في
 * services/backup.ts (SQLite backup API) عشان النسخة تبقى متسقة.
 */
export function backupOpsHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'backup:schedule',
      handler: ({ ctx }) => backupScheduleDto(ctx.sqlite, ctx.backupDir)
    }),
    command({
      channel: 'backup:save-schedule',
      input: BackupScheduleInputSchema,
      handler: ({ ctx, session, input }) => {
        const before = backupScheduleDto(ctx.sqlite, ctx.backupDir)
        saveBackupSchedule(ctx.sqlite, input)
        const after = backupScheduleDto(ctx.sqlite, ctx.backupDir)
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'SAVE_BACKUP_SCHEDULE',
          tableName: 'app_settings',
          recordId: 'backup_schedule',
          oldValue: {
            enabled: before.enabled,
            frequency: before.frequency,
            timeOfDay: before.timeOfDay,
            retentionCount: before.retentionCount,
            destinationKind: before.destinationKind,
            destinationFolder: before.destinationFolder
          },
          newValue: {
            enabled: after.enabled,
            frequency: after.frequency,
            timeOfDay: after.timeOfDay,
            retentionCount: after.retentionCount,
            destinationKind: after.destinationKind,
            destinationFolder: after.destinationFolder
          }
        })
        return after
      }
    }),
    command({
      channel: 'backup:pick-destination',
      input: BackupDestinationPickSchema,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const detected = input.kind === 'google_drive' ? detectGoogleDriveFolders() : []
        const picked = await dialog.showOpenDialog(win ?? undefined!, {
          title: DESTINATION_TITLES[input.kind] ?? DESTINATION_TITLES.local,
          defaultPath: detected[0],
          properties: ['openDirectory', 'createDirectory']
        })
        if (picked.canceled || !picked.filePaths[0]) return null

        const folder = picked.filePaths[0]
        const check = testBackupDestination(folder)
        if (!check.ok) throw new Error(check.error ?? 'المسار غير صالح')

        writeBackupSetting(ctx.sqlite, 'backup_folder', folder)
        writeBackupSetting(ctx.sqlite, 'backup_destination_kind', input.kind)
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'PICK_BACKUP_DESTINATION',
          tableName: 'app_settings',
          recordId: 'backup_folder',
          newValue: { kind: input.kind, folder }
        })
        return backupScheduleDto(ctx.sqlite, ctx.backupDir)
      }
    }),
    command({
      channel: 'backup:test-destination',
      input: DestinationTestInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const folder =
          input.folder?.trim() || backupScheduleDto(ctx.sqlite, ctx.backupDir).destinationFolder
        return testBackupDestination(folder)
      }
    }),
    query({
      channel: 'backup:detect-drive',
      handler: () => detectGoogleDriveFolders()
    }),

    // التحديث التلقائي: الفحص والتنزيل والتركيب — كلها لمدير النظام فقط.
    query({
      channel: 'update:state',
      handler: () => getUpdateState()
    }),
    command({
      channel: 'update:check',
      input: EmptyInput,
      emptyInputIsValid: true,
      handler: async () => checkForUpdates()
    }),
    command({
      channel: 'update:download',
      input: EmptyInput,
      emptyInputIsValid: true,
      handler: async () => downloadAvailableUpdate()
    }),
    command({
      channel: 'update:install',
      input: EmptyInput,
      emptyInputIsValid: true,
      handler: ({ ctx, session }) => {
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'INSTALL_UPDATE',
          tableName: 'system',
          recordId: getUpdateState().availableVersion ?? ''
        })
        installDownloadedUpdate()
        return getUpdateState()
      }
    }),
    command({
      channel: 'update:save-prefs',
      input: UpdatePrefsSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        saveAutoUpdatePrefs(ctx.sqlite, input)
        return getUpdateState()
      }
    })
  ]
}
