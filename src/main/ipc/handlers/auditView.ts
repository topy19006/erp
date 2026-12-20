import type { IpcHandlerDef } from '../registry'
import { command, readCommand } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { AUDIT_CATEGORY_KEYS, exportAuditViewExcel, queryAuditView } from '@main/modules/system/auditView'

/** مخطط فلترة سجل التدقيق المرئي */
const AuditViewInput = z.object({
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  userId: z.number().int().positive().optional(),
  category: z.enum(AUDIT_CATEGORY_KEYS).optional(),
  search: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional()
})

export function auditViewHandlers(): IpcHandlerDef[] {
  return [
    readCommand({
      channel: 'system:audit-view',
      input: AuditViewInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => queryAuditView(ctx.sqlite, input)
    }),
    command({
      channel: 'system:audit-view-export',
      input: AuditViewInput,
      emptyInputIsValid: true,
      handler: async ({ ctx, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير سجل التدقيق',
          defaultPath: `audit-log-${new Date().toISOString().slice(0, 10)}.xlsx`,
          filters: [{ name: 'Excel', extensions: ['xlsx'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const rows = await exportAuditViewExcel(ctx.sqlite, input, res.filePath)
        return { canceled: false, filePath: res.filePath, rows }
      }
    })
  ]
}
