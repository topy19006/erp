import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { SetCompanyLogoSchema, UpdateSettingSchema } from '@shared/contracts'
import { listSettings, markAllSettingsReviewed, updateSetting } from '@main/modules/settings/service'
import { optimizeImageDataUrl } from '@main/services/imageOptimize'
import { z } from 'zod'
import {
  getApprovalLimit,
  listApprovalLimits,
  setApprovalLimit
} from '@main/modules/system/approvalLimits'
import { checkDiscountApproval } from '@shared/discountApproval'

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
    command({
      channel: 'settings:set-logo',
      input: SetCompanyLogoSchema,
      handler: async ({ ctx, session, input }) => {
        // التحسين قبل التخزين: الشعار بيتحفظ مرة واحدة وبيتطبع في كل مستند،
        // فميجيش معقول نخزّن صورة موبايل 3 ميجا.
        const optimized = await optimizeImageDataUrl(input.dataUrl)
        updateSetting(ctx.sqlite, session.userId, 'company_logo_data_url', optimized.dataUrl)
        return {
          bytesBefore: optimized.bytesBefore,
          bytesAfter: optimized.bytesAfter,
          width: optimized.width,
          height: optimized.height,
          changed: optimized.changed
        }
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
    query({
      channel: 'settings:pick-secondary-backup-folder',
      handler: async ({ ctx, session }) => {
        const win = ctx.getMainWindow()
        const picked = await dialog.showOpenDialog(win ?? undefined!, {
          title: 'اختر مسار النسخة التانية (فلاشة أو هارد خارجي)',
          properties: ['openDirectory', 'createDirectory']
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        updateSetting(ctx.sqlite, session.userId, 'backup_secondary_folder', picked.filePaths[0])
        return picked.filePaths[0]
      }
    }),
    query({
      channel: 'settings:approval-limits',
      handler: ({ ctx }) => listApprovalLimits(ctx.sqlite)
    }),
    command({
      channel: 'settings:set-approval-limit',
      input: z.object({
        role: z.string().min(1),
        maxDiscountAmountEgp: z.number().min(0),
        maxDiscountPct: z.number().min(0)
      }),
      handler: ({ ctx, session, input }) => setApprovalLimit(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'settings:check-discount',
      input: z.object({ amountInt: z.number().int().min(0), pctBp: z.number().int().min(0) }),
      handler: ({ ctx, session, input }) => {
        const decision = checkDiscountApproval(input, getApprovalLimit(ctx.sqlite, session.role))
        return { allowed: decision.allowed, reason: decision.reason }
      }
    })

  ]
}
