import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { TransitionOrderStatusSchema, UpdateActualCostSchema } from '@shared/contracts'
import { DEPARTMENTS } from '@shared/constants'
import { getProductionOrderDetails, listProductionOrders, printProductionJobCardPdf, transitionProductionOrderStatus, updateProductionOrderActualCost } from '@main/modules/production/core'
import { resolveOrderScan } from '@main/modules/production/orderScan'
import { ScanOrderCodeSchema } from '@shared/contracts'

/** مخطط تحقق لأمر ProductionListOrdersInput */
const ProductionListOrdersInput = z.enum(DEPARTMENTS).optional()

/** مخطط تحقق لأمر ProductionGetDetailsInput */
const ProductionGetDetailsInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر ProductionPrintJobCardInput */
const ProductionPrintJobCardInput = z.object({ orderId: z.number().int().positive() })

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
  ]
}
