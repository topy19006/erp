import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { LaborEfficiencyRangeSchema, ProductionLogInputSchema, SaveLaborStandardSchema, TransitionOrderStatusSchema, UpdateActualCostSchema } from '@shared/contracts'
import { addProductionLog, listProductionLogs } from '@main/modules/production/logs'
import { DEPARTMENTS } from '@shared/constants'
import { getProductionOrderDetails, listProductionOrders, printProductionJobCardPdf, transitionProductionOrderStatus, updateProductionOrderActualCost } from '@main/modules/production/core'
import { archiveOldOrders, previewArchivableOrders, unarchiveOrder } from '@main/modules/production/archive'
import { getLaborEfficiencyReport, listLaborStandards, saveLaborStandard } from '@main/modules/production/efficiency'
import { resolveOrderScan } from '@main/modules/production/orderScan'
import { ScanOrderCodeSchema } from '@shared/contracts'
import { ProductionEntryDefaultsSchema } from '@shared/contracts'
import { getEntryDefaults } from '@main/modules/production/shiftDefaults'

/** مخطط تحقق لأمر ProductionListOrdersInput */
const ProductionListOrdersInput = z.enum(DEPARTMENTS).optional()

/** مخطط تحقق لأمر ProductionGetDetailsInput */
const ProductionGetDetailsInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر ProductionPrintJobCardInput */
const ProductionPrintJobCardInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأوامر الأرشفة: الشهور من الشاشة أو الإعداد */
const ProductionArchiveMonthsInput = z.object({
  months: z.number().int().min(1).max(120).optional()
})

/** أوامر production. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function productionHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'production:list-orders',
      input: ProductionListOrdersInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listProductionOrders(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'production:get-details',
      input: ProductionGetDetailsInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getProductionOrderDetails(ctx.sqlite, session.role, parsed.orderId)
      }
    }),
    command({
      channel: 'production:update-actual-cost',
      input: UpdateActualCostSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return updateProductionOrderActualCost(
          ctx.sqlite,
          session.userId,
          session.role,
          parsed.orderId,
          parsed.actualCost
        )
      }
    }),
    command({
      channel: 'production:print-job-card',
      input: ProductionPrintJobCardInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const saveRes = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'حفظ بطاقة التشغيل PDF',
          defaultPath: `job-card-${parsed.orderId}.pdf`,
          filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
        })
        if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
        await printProductionJobCardPdf(ctx.sqlite, parsed.orderId, saveRes.filePath)
        return { canceled: false, filePath: saveRes.filePath }
      }
    }),
    command({
      channel: 'production:scan-order',
      input: ScanOrderCodeSchema,
      handler: ({ ctx, input }) => resolveOrderScan(ctx.sqlite, input.code)
    }),
    command({
      channel: 'production:transition-status',
      input: TransitionOrderStatusSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return transitionProductionOrderStatus(
          ctx.sqlite,
          session.userId,
          session.role,
          parsed.orderId,
          parsed.nextStatus
        )
      }
    }),
    command({
      channel: 'production:log-output',
      input: ProductionLogInputSchema,
      handler: ({ ctx, session, input }) =>
        addProductionLog(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'production:list-logs',
      input: z.object({ orderId: z.number().int().positive() }),
      handler: ({ ctx, session, input }) =>
        listProductionLogs(ctx.sqlite, session.role, input.orderId)
    }),
    command({
      channel: 'production:archive-preview',
      input: ProductionArchiveMonthsInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => previewArchivableOrders(ctx.sqlite, input.months)
    }),
    command({
      channel: 'production:archive-orders',
      input: z.object({ months: z.number().int().min(1).max(120) }),
      handler: ({ ctx, session, input }) =>
        archiveOldOrders(ctx.sqlite, session.userId, input.months)
    }),
    command({
      channel: 'production:unarchive-order',
      input: ProductionGetDetailsInput,
      handler: ({ ctx, session, input }) =>
        unarchiveOrder(ctx.sqlite, session.userId, input.orderId)
    }),
    query({
      channel: 'production:labor-standards',
      handler: ({ ctx }) => listLaborStandards(ctx.sqlite)
    }),
    command({
      channel: 'production:save-labor-standard',
      input: SaveLaborStandardSchema,
      handler: ({ ctx, session, input }) => saveLaborStandard(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'production:labor-efficiency',
      input: LaborEfficiencyRangeSchema,
      handler: ({ ctx, session, input }) => getLaborEfficiencyReport(ctx.sqlite, session.role, input)
    }),
    // الماكينة والوردية المقترحين لشاشة تسجيل الإنتاج (آخر ماكينة للعامل +
    // وردية الوقت الحالي) — الافتراضي بيوفر إدخال، ومش إجباري على العامل.
    command({
      channel: 'production:entry-defaults',
      input: ProductionEntryDefaultsSchema,
      handler: ({ ctx, input }) => getEntryDefaults(ctx.sqlite, input)
    })
  ]
}
