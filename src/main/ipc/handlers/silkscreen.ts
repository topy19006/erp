import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog, shell } from 'electron'
import { z } from 'zod'
import { getCompanyBranding } from '@main/modules/system/service'
import { loadPrintSectionOptions } from '@main/services/printSections'
import { ApplySilkCalibrationSchema, CloseSilkInkBatchSchema, CreateSilkOrderV2Schema, CreateSilkQuotationSchema, CreateSilkScreenOrderSchema, IssueSilkInvoiceSchema, IssueSilkMaterialSchema, RecordSilkInkBatchSchema, RecordSilkStageLogSchema, SaveSilkColorRecipeSchema, SaveSilkInkDepositSchema, SaveSilkInkTypeSchema, SaveSilkPressRateSchema, SaveSilkScreenSchema, SetSilkQuotationStatusSchema, SilkCalculatorPreviewSchema, SilkQuotationIdSchema, SilkScreenCostingInputSchema, TransitionSilkOrderSchema } from '@shared/contracts'
import { ApplySilkCalibrationSchema, CloseSilkInkBatchSchema, CreateSilkOrderV2Schema, CreateSilkScreenOrderSchema, DuplicateSilkOrderSchema, IssueSilkMaterialSchema, RecordSilkInkBatchSchema, RecordSilkMaintenanceSchema, RecordSilkStageLogSchema, SaveSilkColorRecipeSchema, SaveSilkInkDepositSchema, SaveSilkInkTypeSchema, SaveSilkPressRateSchema, SaveSilkScreenSchema, SearchSilkOrdersSchema, ShareSilkOrderSchema, SilkCalculatorPreviewSchema, SilkMaintenanceFilterSchema, SilkScreenCostingInputSchema, TransitionSilkOrderSchema } from '@shared/contracts'
import { canViewCostAndProfit } from '@shared/constants'
import { attachTechPack, listTechPackApprovals, recordTechPackApproval } from '@main/modules/silkscreen/techPack'
import { redactCostLines } from '@main/modules/production/core'
import { getSilkOrderSettlementSummary, issueSilkOrderInvoice, recordSilkOrderPayment } from '@main/modules/silkscreen/postings'
import {
  convertSilkQuotationToOrder,
  createSilkQuotation,
  getSilkQuotation,
  listSilkQuotations,
  setSilkQuotationStatus
} from '@main/modules/silkscreen/quotes'
import { createSilkScreenOrder, SilkScreenCostingStrategy } from '@main/modules/silkscreen/strategy'
import { buildSilkScreenEngineInputFromDb, SilkScreenEngineStrategy } from '@main/modules/silkscreen/costEngine'
import { listColorRecipes, listInkDeposits, listInkTypes, listPressRates, listScreens, saveColorRecipe, saveInkDeposit, saveInkType, savePressRate, saveScreen } from '@main/modules/silkscreen/master'
import { addSilkOrderNote, createSilkOrderV2, deleteSilkOrder, duplicateSilkOrder, getSilkOrderDetailV2, getSilkOrderVariance, issueSilkMaterial, listSilkOrdersV2, searchSilkOrdersV2, transitionSilkOrderStatus } from '@main/modules/silkscreen/orders'
import {
  getSilkMaintenanceCostByMachine,
  getSilkMaintenanceStatus,
  listSilkMaintenance,
  recordSilkMaintenance
} from '@main/modules/silkscreen/maintenance'
import { buildSilkOrderShareMessage } from '@main/modules/silkscreen/share'
import { applyCalibrationSuggestion, closeInkBatch, getSilkCalibrationSuggestions, getSilkShopFloorSnapshot, recordInkBatch, recordSilkStageLog } from '@main/modules/silkscreen/shopfloor'
import { getSilkDefectBreakdown, listSilkDefectReasons, saveSilkDefectReason } from '@main/modules/silkscreen/defects'
import { attachDesignCopyToOrder, verifyOrderDesignCopy } from '@main/modules/silkscreen/designCopy'
import { storeDesignCopy } from '@main/services/designStore'
import { SaveSilkDefectReasonSchema, SilkOrderIdOnlySchema } from '@shared/contracts'
import { buildTechnicianPrintSheetData } from '@main/modules/silkscreen/printSheet'
import { buildDailyWorkPlan } from '@main/modules/silkscreen/dailyPlan'
import {
  getSilkQualitySummary,
  listSilkQualityIssues,
  recordSilkQualityIssue
} from '@main/modules/silkscreen/quality'
import {
  printDailyPlanToPdf,
  printPaymentReceiptToPdf,
  printTechnicianSheetToPdf,
  renderTechnicianPrintSheetHtml
} from '@main/services/silkPrintExport'
import { getSilkPaymentReceipt } from '@main/modules/silkscreen/receipt'

/** مخطط تحقق لأمر SilkscreenGetOrderV2Input */
const SilkscreenGetOrderV2Input = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SilkscreenDeleteOrderInput */
const SilkscreenDeleteOrderInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SilkscreenAddOrderNoteInput */
const SilkscreenAddOrderNoteInput =   z
  .object({ orderId: z.number().int().positive(), noteText: z.string().min(1) })

/** مخطط تحقق لأمر SilkscreenGetVarianceInput */
const SilkscreenGetVarianceInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SilkscreenGetShopfloorInput */
const SilkscreenGetShopfloorInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر SilkscreenPreviewTechSheetInput */
const SilkscreenPreviewTechSheetInput = z.object({
  orderId: z.number().int().positive(),
  includeTechnical: z.boolean().optional()
})

/** مخطط تحقق لأمر SilkscreenPrintTechSheetInput */
const SilkscreenPrintTechSheetInput =   z
  .object({
  orderId: z.number().int().positive(),
  copies: z.number().int().min(1).max(20).optional(),
  includeTechnical: z.boolean().optional()
  })

/** مخطط تحقق لأمر SilkSettlementSummaryInput */
const SilkSettlementSummaryInput = z.object({ productionOrderId: z.number().int().positive() })

/** مخطط تحقق لأمر SilkRecordPaymentInput */
const SilkRecordPaymentInput =   z
  .object({
  productionOrderId: z.number().int().positive(),
  cashBoxId: z.number().int().positive(),
  amountEgp: z.number().positive(),
  paymentMethod: z.enum(['cash', 'bank', 'transfer']),
  paymentDate: z.string(),
  notes: z.string().optional()
  })

/** أوامر silkscreen. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function silkscreenHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'silkscreen:preview-cost',
      input: SilkScreenCostingInputSchema,
      handler: ({ session, input }) => {
        const parsed = input
        const res = new SilkScreenCostingStrategy().calculate(parsed)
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
      channel: 'silkscreen:create-order',
      input: CreateSilkScreenOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createSilkScreenOrder(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'silkscreen:list-ink-types',
      handler: ({ ctx }) => {
        return listInkTypes(ctx.sqlite)
      }
    }),
    command({
      channel: 'silkscreen:save-ink-type',
      input: SaveSilkInkTypeSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveInkType(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'silkscreen:list-ink-deposits',
      handler: ({ ctx }) => {
        return listInkDeposits(ctx.sqlite)
      }
    }),
    command({
      channel: 'silkscreen:save-ink-deposit',
      input: SaveSilkInkDepositSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveInkDeposit(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'silkscreen:list-press-rates',
      handler: ({ ctx }) => {
        return listPressRates(ctx.sqlite)
      }
    }),
    command({
      channel: 'silkscreen:save-press-rate',
      input: SaveSilkPressRateSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return savePressRate(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'silkscreen:list-screens',
      handler: ({ ctx }) => {
        return listScreens(ctx.sqlite)
      }
    }),
    command({
      channel: 'silkscreen:save-screen',
      input: SaveSilkScreenSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveScreen(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'silkscreen:list-recipes',
      handler: ({ ctx }) => {
        return listColorRecipes(ctx.sqlite)
      }
    }),
    command({
      channel: 'silkscreen:save-recipe',
      input: SaveSilkColorRecipeSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveColorRecipe(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'silkscreen:preview-v2',
      input: SilkCalculatorPreviewSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        const engineInput = buildSilkScreenEngineInputFromDb(ctx.sqlite, parsed)
        const res = new SilkScreenEngineStrategy().calculate(engineInput)
        const showCost = canViewCostAndProfit(session.role)
        return {
          goodQty: res.goodQty,
          grossQty: res.grossQty,
          spoiledQty: res.spoiledQty,
          fixedCostInt: showCost ? res.fixedCostInt : null,
          variableCostInt: showCost ? res.variableCostInt : null,
          estimatedCostInt: showCost ? res.estimatedCostInt : null,
          costPerGoodPieceInt: showCost ? res.costPerGoodPieceInt : null,
          setupCostPerPieceInt: showCost ? res.setupCostPerPieceInt : null,
          customerBlankClaimQty: res.customerBlankClaimQty,
          breakEvenPiecesAtPrice: showCost ? res.breakEvenPiecesAtPrice : null,
          sellingPriceInt: res.sellingPriceInt,
          profitInt: showCost ? res.profitInt : null,
          profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
          detailedLines: res.detailedLines.map((l) => ({
            ...l,
            estimatedInt: showCost ? l.estimatedInt : null
          })),
          costCurve: res.costCurve.map((pt) => ({
            ...pt,
            totalCostInt: showCost ? pt.totalCostInt : null,
            costPerGoodPieceInt: showCost ? pt.costPerGoodPieceInt : null,
            fixedPerPieceInt: showCost ? pt.fixedPerPieceInt : null,
            variablePerPieceInt: showCost ? pt.variablePerPieceInt : null
          }))
        }
      }
    }),
    query({
      channel: 'silkscreen:list-orders-v2',
      handler: ({ ctx, session }) => {
        return listSilkOrdersV2(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'silkscreen:search-orders',
      input: SearchSilkOrdersSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, session, input }) => {
        return searchSilkOrdersV2(ctx.sqlite, session.role, input)
      }
    }),
    command({
      channel: 'silkscreen:duplicate-order',
      input: DuplicateSilkOrderSchema,
      handler: ({ ctx, session, input }) => {
        return duplicateSilkOrder(ctx.sqlite, session.userId, session.role, input)
      }
    }),
    command({
      channel: 'silkscreen:list-maintenance',
      input: SilkMaintenanceFilterSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => ({
        rows: listSilkMaintenance(ctx.sqlite, input),
        status: getSilkMaintenanceStatus(ctx.sqlite),
        costByMachine: getSilkMaintenanceCostByMachine(ctx.sqlite)
      })
    }),
    command({
      channel: 'silkscreen:record-maintenance',
      input: RecordSilkMaintenanceSchema,
      handler: ({ ctx, session, input }) => {
        return recordSilkMaintenance(ctx.sqlite, session.userId, input)
      }
    }),
    command({
      channel: 'silkscreen:share-order-message',
      input: z.object({ orderId: z.number().int().positive() }),
      handler: ({ ctx, input }) => buildSilkOrderShareMessage(ctx.sqlite, input.orderId)
    }),
    command({
      channel: 'silkscreen:share-order-whatsapp',
      input: ShareSilkOrderSchema,
      handler: async ({ ctx, session, input }) => {
        const share = buildSilkOrderShareMessage(ctx.sqlite, input.orderId)
        let filePath: string | undefined

        // الوضع «pdf»: بيصدّر أمر التشغيل الأول ويفتح مجلد الملف، وبعدين يفتح واتساب
        // عشان المستخدم يرفق الملف في المحادثة (واتساب مش بياخد مرفقات من رابط).
        if (input.mode === 'pdf') {
          const win = ctx.getMainWindow()
          const res = await dialog.showSaveDialog(win!, {
            title: 'حفظ أمر التشغيل للمشاركة (PDF A4)',
            defaultPath: `silk-order-${share.orderNumber}.pdf`,
            filters: [{ name: 'PDF', extensions: ['pdf'] }]
          })
          if (res.canceled || !res.filePath) {
            return { opened: false, canceled: true, phone: share.phone }
          }
          await printTechnicianSheetToPdf(
            ctx.sqlite,
            session.userId,
            input.orderId,
            res.filePath,
            1,
            {
              includeTechnical: true,
              logoDataUrl: getCompanyBranding(ctx.sqlite).logoDataUrl,
              sections: loadPrintSectionOptions(ctx.sqlite, 'silk_workshop_card')
            }
          )
          filePath = res.filePath
          shell.showItemInFolder(res.filePath)
        }

        // النص المعدّل من المستخدم (لو عدّل الرسالة قبل الإرسال) بيتبني عليه الرابط
        const text = (input.text ?? '').trim() || share.text
        const url = share.phone
          ? `https://wa.me/${share.phone}?text=${encodeURIComponent(text)}`
          : ''
        if (!url) return { opened: false, phone: share.phone, filePath }
        await shell.openExternal(url)
        return { opened: true, phone: share.phone, filePath }
      }
    }),
    command({
      channel: 'silkscreen:get-order-v2',
      input: SilkscreenGetOrderV2Input,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getSilkOrderDetailV2(ctx.sqlite, session.role, parsed.orderId)
      }
    }),
    command({
      channel: 'silkscreen:create-order-v2',
      input: CreateSilkOrderV2Schema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createSilkOrderV2(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'silkscreen:transition-order',
      input: TransitionSilkOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return transitionSilkOrderStatus(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'silkscreen:delete-order',
      input: SilkscreenDeleteOrderInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        deleteSilkOrder(ctx.sqlite, session.userId, parsed.orderId)
      }
    }),
    command({
      channel: 'silkscreen:add-order-note',
      input: SilkscreenAddOrderNoteInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return addSilkOrderNote(ctx.sqlite, session.userId, parsed.orderId, parsed.noteText)
      }
    }),
    command({
      channel: 'silkscreen:issue-material',
      input: IssueSilkMaterialSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        issueSilkMaterial(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'silkscreen:get-variance',
      input: SilkscreenGetVarianceInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getSilkOrderVariance(ctx.sqlite, parsed.orderId)
      }
    }),
    command({
      channel: 'silkscreen:get-shopfloor',
      input: SilkscreenGetShopfloorInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getSilkShopFloorSnapshot(ctx.sqlite, parsed.orderId)
      }
    }),
    command({
      channel: 'silkscreen:record-stage-log',
      input: RecordSilkStageLogSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordSilkStageLog(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'silkscreen:record-ink-batch',
      input: RecordSilkInkBatchSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordInkBatch(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'silkscreen:close-ink-batch',
      input: CloseSilkInkBatchSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        closeInkBatch(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'silkscreen:get-calibration',
      handler: ({ ctx }) => {
        return getSilkCalibrationSuggestions(ctx.sqlite)
      }
    }),
    command({
      channel: 'silkscreen:apply-calibration',
      input: ApplySilkCalibrationSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        applyCalibrationSuggestion(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'silkscreen:preview-tech-sheet',
      input: SilkscreenPreviewTechSheetInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const data = await buildTechnicianPrintSheetData(ctx.sqlite, parsed.orderId)
        const html = renderTechnicianPrintSheetHtml(data, {
          includeTechnical: parsed.includeTechnical === true,
          logoDataUrl: getCompanyBranding(ctx.sqlite).logoDataUrl,
          sections: loadPrintSectionOptions(ctx.sqlite, 'silk_workshop_card')
        })
        return { data, html }
      }
    }),
    command({
      channel: 'silkscreen:print-tech-sheet',
      input: SilkscreenPrintTechSheetInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ أمر الطباعة الفني (PDF A4)',
          defaultPath: `silk-tech-sheet-${parsed.orderId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await printTechnicianSheetToPdf(
          ctx.sqlite,
          session.userId,
          parsed.orderId,
          res.filePath,
          parsed.copies ?? 1,
          {
            includeTechnical: parsed.includeTechnical === true,
            logoDataUrl: getCompanyBranding(ctx.sqlite).logoDataUrl,
            sections: loadPrintSectionOptions(ctx.sqlite, 'silk_workshop_card')
          }
        )
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'silkscreen:payment-receipt',
      input: z.object({ paymentId: z.number().int().positive() }),
      handler: async ({ ctx, input }) => {
        const parsed = input
        return getSilkPaymentReceipt(ctx.sqlite, parsed.paymentId)
      }
    }),
    command({
      channel: 'silkscreen:payment-receipt-pdf',
      input: z.object({ paymentId: z.number().int().positive() }),
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ سند التحصيل (PDF A4)',
          defaultPath: `payment-receipt-${input.paymentId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const receipt = await printPaymentReceiptToPdf(
          ctx.sqlite,
          session.userId,
          input.paymentId,
          res.filePath,
          getCompanyBranding(ctx.sqlite).companyName
        )
        return { canceled: false, filePath: res.filePath, receiptNumber: receipt.receiptNumber }
      }
    }),
    query({
      channel: 'silkscreen:pick-design-image',
      handler: async ({ ctx }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'اختيار صورة التصميم / ملف الطباعة',
          properties: ['openFile'],
          filters: [{ name: 'Design Files', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'pdf', 'ai', 'psd', 'tif', 'tiff'] }]
        })
        if (res.canceled || res.filePaths.length === 0) return null
        return res.filePaths[0] ?? null
      }
    }),
    query({
      channel: 'silkscreen:pick-design-file',
      handler: async ({ ctx }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'اختيار صورة التصميم — سيتم نسخها داخل البرنامج',
          properties: ['openFile'],
          filters: [{ name: 'Design Files', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'pdf', 'ai', 'psd', 'tif', 'tiff'] }]
        })
        if (res.canceled || res.filePaths.length === 0) return null
        const stored = await storeDesignCopy(res.filePaths[0]!)
        return {
          storedPath: stored.storedPath,
          hash: stored.hash,
          bytes: stored.bytes,
          fileName: stored.fileName,
          status: 'ok' as const
        }
      }
    }),
    command({
      channel: 'silkscreen:attach-design-copy',
      input: SilkOrderIdOnlySchema,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'اختيار ملف التصميم لأمر موجود',
          properties: ['openFile'],
          filters: [{ name: 'Design Files', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'pdf', 'ai', 'psd', 'tif', 'tiff'] }]
        })
        if (res.canceled || res.filePaths.length === 0) return { canceled: true }
        const copy = await attachDesignCopyToOrder(
          ctx.sqlite,
          session.userId,
          input.orderId,
          res.filePaths[0]!
        )
        return { canceled: false, copy }
      }
    }),
    command({
      channel: 'silkscreen:verify-design-copy',
      input: SilkOrderIdOnlySchema,
      handler: ({ ctx, input }) => verifyOrderDesignCopy(ctx.sqlite, input.orderId)
    }),
    command({
      channel: 'silkscreen:list-defect-reasons',
      input: z.object({ activeOnly: z.boolean().optional() }),
      emptyInputIsValid: true,
      handler: ({ ctx, input }) =>
        listSilkDefectReasons(ctx.sqlite, { activeOnly: input.activeOnly === true })
    }),
    command({
      channel: 'silkscreen:save-defect-reason',
      input: SaveSilkDefectReasonSchema,
      handler: ({ ctx, session, input }) =>
        saveSilkDefectReason(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'silkscreen:defect-breakdown',
      input: z.object({ orderId: z.number().int().positive().optional() }),
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => getSilkDefectBreakdown(ctx.sqlite, input.orderId)
    }),
    command({
      channel: 'silk:settlement-summary',
      input: SilkSettlementSummaryInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getSilkOrderSettlementSummary(ctx.sqlite, parsed.productionOrderId)
      }
    }),
    command({
      channel: 'silk:issue-invoice',
      input: IssueSilkInvoiceSchema,
      handler: ({ ctx, session, input }) => issueSilkOrderInvoice(ctx.sqlite, session.userId, input)
    }),
    query({
      channel: 'silkscreen:list-quotes',
      handler: ({ ctx }) => listSilkQuotations(ctx.sqlite)
    }),
    command({
      channel: 'silkscreen:create-quote',
      input: CreateSilkQuotationSchema,
      handler: ({ ctx, session, input }) => createSilkQuotation(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'silkscreen:get-quote',
      input: SilkQuotationIdSchema,
      handler: ({ ctx, input }) => getSilkQuotation(ctx.sqlite, input.quotationId)
    }),
    command({
      channel: 'silkscreen:set-quote-status',
      input: SetSilkQuotationStatusSchema,
      handler: ({ ctx, session, input }) => setSilkQuotationStatus(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'silkscreen:convert-quote',
      input: SilkQuotationIdSchema,
      handler: ({ ctx, session, input }) =>
        convertSilkQuotationToOrder(ctx.sqlite, session.userId, session.role, input.quotationId)
    }),
    command({
      channel: 'silk:record-payment',
      input: SilkRecordPaymentInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordSilkOrderPayment(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'silkscreen:tech-pack-approvals',
      input: z.object({ orderId: z.number().int().positive() }),
      handler: ({ ctx, input }) => listTechPackApprovals(ctx.sqlite, input.orderId)
    }),
    command({
      channel: 'silkscreen:attach-tech-pack',
      input: z.object({ orderId: z.number().int().positive() }),
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'اختيار ملف Tech Pack',
          properties: ['openFile'],
          filters: [{ name: 'Tech Pack', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'ai', 'svg', 'zip'] }]
        })
        if (res.canceled || res.filePaths.length === 0) return { canceled: true }
        const stored = await attachTechPack(ctx.sqlite, session.userId, {
          orderId: input.orderId,
          sourcePath: res.filePaths[0]!
        })
        return { canceled: false, filePath: stored.storedPath, hash: stored.hash }
      }
    }),
    command({
      channel: 'silkscreen:approve-tech-pack',
      input: z.object({
        orderId: z.number().int().positive(),
        kind: z.enum(['customer', 'production']),
        note: z.string().max(500).optional()
      }),
      handler: async ({ ctx, session, input }) => {
        const user = ctx.sqlite
          .prepare(`SELECT username, full_name AS fullName FROM users WHERE id = ?`)
          .get(session.userId) as { username: string; fullName: string | null } | undefined
        return recordTechPackApproval(
          ctx.sqlite,
          {
            userId: session.userId,
            name: user?.fullName || user?.username || '',
            role: session.role
          },
          { orderId: input.orderId, kind: input.kind, note: input.note }
        )
      }
    })
    ,
    command({
      channel: 'silkscreen:daily-plan',
      input: z.object({ workDate: z.string().min(1) }),
      handler: ({ ctx, input }) => buildDailyWorkPlan(ctx.sqlite, input.workDate)
    }),
    command({
      channel: 'silkscreen:print-daily-plan',
      input: z.object({ workDate: z.string().min(1) }),
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ خطة التشغيل اليومية (PDF A4)',
          defaultPath: `silk-daily-plan-${input.workDate}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const branding = getCompanyBranding(ctx.sqlite)
        const plan = await printDailyPlanToPdf(
          ctx.sqlite,
          session.userId,
          input.workDate,
          res.filePath,
          {
            name: branding.companyName,
            address: branding.companyAddress,
            phone: branding.companyPhone,
            footerNote: branding.printFooterNote,
            logoDataUrl: branding.logoDataUrl
          }
        )
        return { canceled: false, filePath: res.filePath, orders: plan.totals.orders }
      }
    }),
    command({
      channel: 'silkscreen:record-quality-issue',
      input: z.object({
        productionOrderId: z.number().int().positive(),
        kind: z.enum(['rework', 'complaint']),
        issueDate: z.string().min(1),
        reason: z.string().max(300).optional(),
        qty: z.number().int().min(0),
        costInt: z.number().int().min(0),
        chargedTo: z.enum(['shop', 'customer']),
        note: z.string().max(500).optional()
      }),
      handler: ({ ctx, session, input }) =>
        recordSilkQualityIssue(ctx.sqlite, session.userId, {
          productionOrderId: input.productionOrderId,
          kind: input.kind,
          issueDate: input.issueDate,
          reason: input.reason ?? '',
          qty: input.qty,
          costInt: input.costInt,
          chargedTo: input.chargedTo,
          note: input.note ?? ''
        })
    }),
    command({
      channel: 'silkscreen:list-quality-issues',
      input: z.object({ orderId: z.number().int().positive() }),
      handler: ({ ctx, input }) => listSilkQualityIssues(ctx.sqlite, input.orderId)
    }),
    command({
      channel: 'silkscreen:quality-summary',
      input: z.object({ fromDate: z.string().min(1), toDate: z.string().min(1) }),
      handler: ({ ctx, input }) =>
        getSilkQualitySummary(ctx.sqlite, { fromDate: input.fromDate, toDate: input.toDate })
    })

  ]
}
