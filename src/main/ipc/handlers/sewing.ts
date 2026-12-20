import type { IpcHandlerDef } from '../registry'
import { listEmployeeStageRates, saveEmployeeStageRate } from '@main/modules/sewing/stageRates'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { CreateMatrixSewingOrderSchema, CreateSewingOrderSchema, IssueSewingMaterialSchema, RecordCuttingLogSchema, RecordSewingDeliverySchema, RecordStageEntrySchema, SaveDefectReasonSchema, SaveOperationSchema, SavePackingCartonSchema, SaveStyleSchema, SewingCostingInputSchema, SewingPdfPrintSchema, SewingReportExportSchema, TransitionSewingOrderSchema } from '@shared/contracts'
import { SEWING_STAGES, canViewCostAndProfit } from '@shared/constants'
import { redactCostLines } from '@main/modules/production/core'
import { createSewingOrder, SewingCostingStrategy } from '@main/modules/sewing/strategy'
import { createMatrixSewingOrder, deleteSewingOrder, getSewingOrderFullDetail, issueSewingMaterial, listSewingOperations, listStyles, previewMatrixSewingOrder, saveSewingOperation, saveStyle, transitionSewingOrderStatus } from '@main/modules/sewing/service'
import { addPackingCarton, getSewingPipelineFlow, getSewingShopFloorSnapshot, listDefectReasons, recordBatchFiveStages, recordCuttingLog, recordSewingDelivery, recordStageEntry, saveDefectReason,
  getSewingWorkerCards
} from '@main/modules/sewing/shopfloor'
import { exportSewingReportToFile, printSewingPdfToFile } from '@main/services/sewingExport'
import { saveDialog } from '@main/services/saveFile'

/** مخطط تحقق لأمر SewingOrderDetailInput */
const SewingOrderDetailInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SewingDeleteOrderInput */
const SewingDeleteOrderInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SewingGetShopfloorSnapshotInput */
const SewingGetShopfloorSnapshotInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SewingRecordBatchFiveStagesInput */
const SewingRecordBatchFiveStagesInput =   z
  .object({
  productionOrderId: z.number().int().positive(),
  workDate: z.string(),
  entries: z.array(
  z.object({
  stage: z.enum(SEWING_STAGES),
  employeeId: z.number().int().positive(),
  pieceRateEgp: z.number().min(0).optional(),
  qtyGood: z.number().int().min(0),
  qtyDefect: z.number().int().min(0),
  defectReasonId: z.number().int().positive().nullable().optional(),
  deductDefects: z.boolean().optional(),
  minutesWorked: z.number().min(0).optional(),
  notes: z.string().optional()
  })
  )
  })

/** أوامر sewing. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function sewingHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'sewing:preview-cost',
      input: SewingCostingInputSchema,
      handler: ({ session, input }) => {
        const parsed = input
        const res = new SewingCostingStrategy(parsed.mode).calculate(parsed)
        const showCost = canViewCostAndProfit(session.role)
        return {
          estimatedCostInt: showCost ? res.estimatedCostInt : null,
          sellingPriceInt: res.sellingPriceInt,
          profitInt: showCost ? res.profitInt : null,
          profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
          profitability: showCost ? res.profitability : null,
          lines: redactCostLines(res.lines, session.role)
        }
      }
    }),
    command({
      channel: 'sewing:create-order',
      input: CreateSewingOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createSewingOrder(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'sewing:list-styles',
      handler: ({ ctx, session }) => {
        return listStyles(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'sewing:save-style',
      input: SaveStyleSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveStyle(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'sewing:pick-attachments',
      handler: async ({ ctx }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Images & PDF', extensions: ['png', 'jpg', 'jpeg', 'webp', 'pdf'] }]
        })
        return res.canceled ? [] : res.filePaths
      }
    }),
    query({
      channel: 'sewing:list-operations',
      handler: ({ ctx, session }) => {
        return listSewingOperations(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'sewing:save-operation',
      input: SaveOperationSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveSewingOperation(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:preview-matrix-order',
      input: CreateMatrixSewingOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return previewMatrixSewingOrder(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:create-matrix-order',
      input: CreateMatrixSewingOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createMatrixSewingOrder(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:order-detail',
      input: SewingOrderDetailInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getSewingOrderFullDetail(ctx.sqlite, session.role, parsed.orderId)
      }
    }),
    command({
      channel: 'sewing:issue-material',
      input: IssueSewingMaterialSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        issueSewingMaterial(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:transition-status',
      input: TransitionSewingOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return transitionSewingOrderStatus(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:delete-order',
      input: SewingDeleteOrderInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        deleteSewingOrder(ctx.sqlite, session.userId, parsed.orderId)
      }
    }),
    query({
      channel: 'sewing:list-defect-reasons',
      handler: ({ ctx }) => {
        return listDefectReasons(ctx.sqlite)
      }
    }),
    command({
      channel: 'sewing:save-defect-reason',
      input: SaveDefectReasonSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveDefectReason(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'sewing:get-shopfloor-snapshot',
      input: SewingGetShopfloorSnapshotInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getSewingShopFloorSnapshot(ctx.sqlite, parsed.orderId)
      }
    }),
    command({
      channel: 'sewing:record-cutting-log',
      input: RecordCuttingLogSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordCuttingLog(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:record-stage-entry',
      input: RecordStageEntrySchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordStageEntry(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'sewing:add-packing-carton',
      input: SavePackingCartonSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return addPackingCarton(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'sewing:record-delivery',
      input: RecordSewingDeliverySchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordSewingDelivery(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'sewing:print-pdf',
      input: SewingPdfPrintSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          title: 'حفظ ملف PDF',
          defaultPath: `sewing-${parsed.kind}-${parsed.orderId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await printSewingPdfToFile(ctx.sqlite, session.role, parsed.kind, parsed.orderId, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'sewing:export-report',
      input: SewingReportExportSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const ext = parsed.format === 'excel' ? 'xlsx' : parsed.format === 'word' ? 'docx' : 'pdf'
        const filterName =
          parsed.format === 'excel' ? 'Excel' : parsed.format === 'word' ? 'Word' : 'PDF'
        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          title: 'تصدير تقرير الخياطة',
          defaultPath: `sewing-report-${parsed.reportKind}.${ext}`,
          filters: [{ name: filterName, extensions: [ext] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportSewingReportToFile(ctx.sqlite, session.role, parsed.reportKind, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'sewing:pipeline-flow',
      handler: ({ ctx }) => {
        return getSewingPipelineFlow(ctx.sqlite)
      }
    }),
    command({
      channel: 'sewing:worker-cards',
      input: z.object({ workDate: z.string().min(8).max(10) }),
      handler: ({ ctx, input }) => getSewingWorkerCards(ctx.sqlite, input.workDate)
    }),
    query({
      channel: 'sewing:employee-stage-rates',
      handler: ({ ctx }) => listEmployeeStageRates(ctx.sqlite)
    }),
    command({
      channel: 'sewing:save-employee-stage-rate',
      input: z.object({
        employeeId: z.number().int().positive(),
        stage: z.enum(SEWING_STAGES),
        pieceRateEgp: z.number().min(0)
      }),
      handler: ({ ctx, session, input }) =>
        saveEmployeeStageRate(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'sewing:record-batch-five-stages',
      input: SewingRecordBatchFiveStagesInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordBatchFiveStages(ctx.sqlite, session.userId, parsed)
      }
    }),
  ]
}
