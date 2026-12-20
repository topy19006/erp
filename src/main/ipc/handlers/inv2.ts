import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { approvePurchaseOrder, cancelPurchaseOrder, listPurchaseOrders, updatePurchaseOrder, archiveItem, createAndInspectReceipt, createManualPurchaseOrder, exportReorderSuggestionsToExcel, generateItemVariants, getItemAvailability, getReorderSuggestions, listInvCategories, listItemMaster, postReceipt, saveInvCategory, saveItemMaster } from '@main/modules/inventory/inv2'
import { approveCountSession, createCountSession, getCountSession, listInvBins, recordCountEntry, resolveScanBarcode, saveInvBin } from '@main/modules/inventory/inv2PartB'
import { getInv2ReportData, getInvDashboardWidgets, getStockCard } from '@main/modules/inventory/inv2Reports'
import { exportBarcodeLabelsPdf, exportInv2ReportFile } from '@main/services/inv2PrintExport'
import { Inv2CreateReceiptInputSchema, Inv2SaveItemInputSchema } from '../schemas/legacy'

const inv2RepEnum = z.enum([
  'stock_by_location_owner',
  'valuation_vs_ledger',
  'low_stock_reorder',
  'movement_summary',
  'consumption_by_item_dept',
  'slow_dead_stock',
  'stock_aging',
  'abc_by_value',
  'expiring_lots',
  'quarantine_rejected',
  'wac_history'
])

/** مخطط تحقق لأمر Inv2SaveCategoryInput */
const Inv2SaveCategoryInput =   z
  .object({ id: z.number().int().positive().optional(), name: z.string().min(1), parentId: z.number().int().positive().nullable().optional() })

/** مخطط تحقق لأمر Inv2ArchiveItemInput */
const Inv2ArchiveItemInput = z.object({ itemId: z.number().int().positive() })

/** مخطط تحقق لأمر Inv2GenerateVariantsInput */
const Inv2GenerateVariantsInput =   z
  .object({ parentItemId: z.number().int().positive(), colors: z.array(z.string()), sizes: z.array(z.string()) })

/** مخطط تحقق لأمر Inv2PostReceiptInput */
const Inv2PostReceiptInput = z.object({ receiptId: z.number().int().positive() })

/** مخطط تحقق لأمر Inv2ItemAvailabilityInput */
const Inv2ItemAvailabilityInput =   z
  .object({ itemId: z.number().int().positive(), locationId: z.number().int().positive().optional(), ownerType: z.enum(['own', 'customer']).optional() })

/** مخطط تحقق لأمر Inv2CreatePoInput */
const Inv2CreatePoInput = z.object({
  supplierId: z.number().int().positive().nullable().optional(),
  itemId: z.number().int().positive(),
  orderedQtyBase: z.number().positive(),
  unitPriceEgp: z.number().min(0).optional(),
  expectedDate: z.string().optional(),
  notes: z.string().max(500).optional()
})

/** مخطط تحقق لأمر Inv2ListBinsInput */
const Inv2ListBinsInput = z.object({ locationId: z.number().int().positive().optional() })

/** مخطط تحقق لأمر Inv2SaveBinInput */
const Inv2SaveBinInput =   z
  .object({ locationCode: z.string(), binCode: z.string().min(1), description: z.string().optional() })

/** مخطط تحقق لأمر Inv2CreateCountInput */
const Inv2CreateCountInput =   z
  .object({
  locationCode: z.string(),
  ownerType: z.enum(['own', 'customer']).optional(),
  binId: z.number().int().positive().nullable().optional(),
  isBlind: z.boolean()
  })

/** مخطط تحقق لأمر Inv2GetCountInput */
const Inv2GetCountInput = z.object({ sessionId: z.number().int().positive() })

/** مخطط تحقق لأمر Inv2RecordCountInput */
const Inv2RecordCountInput =   z
  .object({
  sessionId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  countedQty: z.number().nonnegative(),
  varianceReason: z.string().optional()
  })

/** مخطط تحقق لأمر Inv2ApproveCountInput */
const Inv2ApproveCountInput = z.object({ sessionId: z.number().int().positive() })

/** مخطط تحقق لأمر Inv2ScanBarcodeInput */
const Inv2ScanBarcodeInput = z.object({ code: z.string() })

/** مخطط تحقق لأمر Inv2StockCardInput */
const Inv2StockCardInput =   z
  .object({
  itemId: z.number().int().positive(),
  ownerType: z.enum(['own', 'customer', 'all']).optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional()
  })

/** مخطط تحقق لأمر Inv2GetReportInput */
const Inv2GetReportInput = z.object({ kind: inv2RepEnum })

/** مخطط تحقق لأمر Inv2ExportReportInput */
const Inv2ExportReportInput = z.object({ kind: inv2RepEnum, format: z.enum(['xlsx', 'pdf', 'word']) })

/** مخطط تحقق لأمر Inv2ExportLabelsPdfInput */
const Inv2ExportLabelsPdfInput =   z
  .object({
  labels: z.array(z.object({ code: z.string(), title: z.string(), subtitle: z.string().optional() })).min(1),
  layout: z.enum(['a4_grid', 'thermal'])
  })

/** أوامر inv2. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function inv2Handlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'inv2:list-categories',
      handler: ({ ctx }) => {
        return listInvCategories(ctx.sqlite)
      }
    }),
    command({
      channel: 'inv2:save-category',
      input: Inv2SaveCategoryInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return saveInvCategory(ctx.sqlite, parsed)
      }
    }),
    query({
      channel: 'inv2:list-purchase-orders',
      handler: ({ ctx, session }) => listPurchaseOrders(ctx.sqlite, session.role)
    }),
    command({
      channel: 'inv2:update-purchase-order',
      input: z.object({
        id: z.number().int().positive(),
        supplierId: z.number().int().positive().nullable().optional(),
        orderedQtyBase: z.number().positive().optional(),
        unitPriceEgp: z.number().min(0).optional(),
        expectedDate: z.string().optional(),
        notes: z.string().optional()
      }),
      handler: ({ ctx, session, input }) => updatePurchaseOrder(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'inv2:approve-purchase-order',
      input: z.object({ id: z.number().int().positive() }),
      handler: ({ ctx, session, input }) => approvePurchaseOrder(ctx.sqlite, session.userId, input.id)
    }),
    command({
      channel: 'inv2:cancel-purchase-order',
      input: z.object({ id: z.number().int().positive() }),
      handler: ({ ctx, session, input }) => cancelPurchaseOrder(ctx.sqlite, session.userId, input.id)
    }),
    query({
      channel: 'inv2:list-items',
      handler: ({ ctx, session }) => {
        return listItemMaster(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'inv2:save-item',
      input: Inv2SaveItemInputSchema,
      handler: ({ ctx, session, input }) => {
        return saveItemMaster(
          ctx.sqlite,
          session.userId,
          input as unknown as Parameters<typeof saveItemMaster>[2]
        )
      }
    }),
    command({
      channel: 'inv2:archive-item',
      input: Inv2ArchiveItemInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        archiveItem(ctx.sqlite, session.userId, parsed.itemId)
      }
    }),
    command({
      channel: 'inv2:generate-variants',
      input: Inv2GenerateVariantsInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return generateItemVariants(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'inv2:create-receipt',
      input: Inv2CreateReceiptInputSchema,
      handler: ({ ctx, session, input }) => {
        return createAndInspectReceipt(
          ctx.sqlite,
          session.userId,
          input as unknown as Parameters<typeof createAndInspectReceipt>[2]
        )
      }
    }),
    command({
      channel: 'inv2:post-receipt',
      input: Inv2PostReceiptInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return postReceipt(ctx.sqlite, session.userId, parsed.receiptId)
      }
    }),
    command({
      channel: 'inv2:item-availability',
      input: Inv2ItemAvailabilityInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getItemAvailability(ctx.sqlite, parsed.itemId, parsed.locationId, parsed.ownerType)
      }
    }),
    query({
      channel: 'inv2:reorder-suggestions',
      handler: ({ ctx, session }) => {
        return getReorderSuggestions(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'inv2:create-po',
      input: Inv2CreatePoInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createManualPurchaseOrder(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'inv2:export-reorder-excel',
      handler: async ({ ctx, session }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير اقتراحات إعادة الطلب (Excel)',
          defaultPath: 'reorder-suggestions.xlsx',
          filters: [{ name: 'Excel', extensions: ['xlsx'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportReorderSuggestionsToExcel(ctx.sqlite, session.role, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'inv2:list-bins',
      input: Inv2ListBinsInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listInvBins(ctx.sqlite, parsed.locationId)
      }
    }),
    command({
      channel: 'inv2:save-bin',
      input: Inv2SaveBinInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveInvBin(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'inv2:create-count',
      input: Inv2CreateCountInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createCountSession(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'inv2:get-count',
      input: Inv2GetCountInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getCountSession(ctx.sqlite, parsed.sessionId)
      }
    }),
    command({
      channel: 'inv2:record-count',
      input: Inv2RecordCountInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        recordCountEntry(
          ctx.sqlite,
          parsed.sessionId,
          parsed.itemId,
          parsed.countedQty,
          parsed.varianceReason
        )
      }
    }),
    command({
      channel: 'inv2:approve-count',
      input: Inv2ApproveCountInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        approveCountSession(ctx.sqlite, session.userId, session.role, parsed.sessionId)
      }
    }),
    command({
      channel: 'inv2:scan-barcode',
      input: Inv2ScanBarcodeInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return resolveScanBarcode(ctx.sqlite, parsed.code)
      }
    }),
    command({
      channel: 'inv2:stock-card',
      input: Inv2StockCardInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getStockCard(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'inv2:get-report',
      input: Inv2GetReportInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getInv2ReportData(ctx.sqlite, session.role, parsed.kind)
      }
    }),
    command({
      channel: 'inv2:export-report',
      input: Inv2ExportReportInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير تقرير المخزون',
          defaultPath: `inv2-report-${parsed.kind}.${parsed.format === 'word' ? 'docx' : parsed.format}`,
          filters: [
            parsed.format === 'xlsx'
              ? { name: 'Excel', extensions: ['xlsx'] }
              : parsed.format === 'word'
                ? { name: 'Word', extensions: ['docx'] }
                : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportInv2ReportFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'inv2:export-labels-pdf',
      input: Inv2ExportLabelsPdfInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'طباعة ملصقات الباركود (PDF)',
          defaultPath: 'barcode-labels.pdf',
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportBarcodeLabelsPdf(ctx.sqlite, parsed.labels, parsed.layout, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'inv2:dashboard-widgets',
      handler: ({ ctx, session }) => {
        return getInvDashboardWidgets(ctx.sqlite, session.role)
      }
    }),
  ]
}
