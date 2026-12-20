import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { ApplyDtfCalibrationSchema, CreateDtfOrderSchema, CreateDtfOrderV2Schema, CreateDtfQuotationSchema, CreateDtfSheetSchema, DtfCommercialPriceSchema, DtfPreviewV2Schema, DtfReportKindSchema, DtfCostingInputSchema, RecordDtfMaintenanceSchema, RecordDtfSheetLogSchema, SaveDtfConsumptionRateSchema, SaveDtfPrinterSchema, SaveDtfPricingTierSchema, TransitionDtfOrderSchema } from '@shared/contracts'
import { canViewCostAndProfit } from '@shared/constants'
import { redactCostLines } from '@main/modules/production/core'
import { createDtfOrder, DtfCostingStrategy } from '@main/modules/dtf/strategy'
import { buildDtfEngineInputFromDb, DtfEngineStrategy } from '@main/modules/dtf/costEngine'
import { listDtfConsumables, listDtfConsumptionRates, listDtfPressProfiles, listDtfPrinters, saveDtfConsumptionRate, saveDtfPrinter } from '@main/modules/dtf/master'
import { createDtfOrderV2, listDtfOrdersV2, transitionDtfOrderStatus } from '@main/modules/dtf/orders'
import { applyDtfCalibration, createDtfSheetFromOrders, getDtfCalibrationSuggestions, listDtfMaintenance, listDtfSheets, recordDtfMaintenance, recordDtfSheetLog } from '@main/modules/dtf/shopfloor'
import { buildDtfTechnicianSheetData } from '@main/modules/dtf/printSheet'
import { printDtfTechnicianSheetToPdf, renderDtfTechnicianSheetHtml } from '@main/services/dtfPrintExport'
import { calculateDtfCommercialPrice, convertQuotationToDtfOrder, createDtfQuotation, listDtfPricingTiers, listDtfQuotations, saveDtfPricingTier } from '@main/modules/dtf/pricing'
import { getDtfReportData } from '@main/modules/dtf/reports'
import { exportDtfQuotationPdf, exportDtfReportToFile } from '@main/services/dtfReportsExport'

/** مخطط تحقق لأمر DtfPreviewTechSheetInput */
const DtfPreviewTechSheetInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر DtfPrintTechSheetInput */
const DtfPrintTechSheetInput =   z
  .object({
  orderId: z.number().int().positive(),
  copies: z.number().int().min(1).max(20).optional()
  })

/** مخطط تحقق لأمر DtfConvertQuotationInput */
const DtfConvertQuotationInput = z.object({ quotationId: z.number().int().positive() })

/** مخطط تحقق لأمر DtfPrintQuotationPdfInput */
const DtfPrintQuotationPdfInput = z.object({ quotationId: z.number().int().positive() })

/** مخطط تحقق لأمر DtfGetReportInput */
const DtfGetReportInput = z.object({ kind: DtfReportKindSchema })

/** مخطط تحقق لأمر DtfExportReportInput */
const DtfExportReportInput =   z
  .object({ kind: DtfReportKindSchema, format: z.enum(['excel', 'pdf', 'word']) })

/** أوامر dtf. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function dtfHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'dtf:preview-cost',
      input: DtfCostingInputSchema,
      handler: ({ session, input }) => {
        const parsed = input
        const res = new DtfCostingStrategy().calculate(parsed)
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
      channel: 'dtf:create-order',
      input: CreateDtfOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createDtfOrder(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'dtf:list-printers',
      handler: ({ ctx }) => {
        return listDtfPrinters(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:save-printer',
      input: SaveDtfPrinterSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveDtfPrinter(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'dtf:list-consumables',
      handler: ({ ctx }) => {
        return listDtfConsumables(ctx.sqlite)
      }
    }),
    query({
      channel: 'dtf:list-rates',
      handler: ({ ctx }) => {
        return listDtfConsumptionRates(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:save-rate',
      input: SaveDtfConsumptionRateSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveDtfConsumptionRate(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'dtf:list-press-profiles',
      handler: ({ ctx }) => {
        return listDtfPressProfiles(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:preview-v2',
      input: DtfPreviewV2Schema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        const engineInput = buildDtfEngineInputFromDb(ctx.sqlite, parsed)
        const res = new DtfEngineStrategy().calculate(engineInput)
        const showCost = canViewCostAndProfit(session.role)
        return {
          totalTransfers: res.totalTransfers,
          netFilmLengthM: res.netFilmLengthM,
          grossFilmLengthM: res.grossFilmLengthM,
          printedAreaM2: res.printedAreaM2,
          overallEfficiencyPct: res.nesting.overallEfficiencyPct,
          svgMarkup: res.nesting.svgMarkup,
          sheetsCount: res.nesting.sheets.length,
          fixedCostInt: showCost ? res.fixedCostInt : null,
          variableCostInt: showCost ? res.variableCostInt : null,
          estimatedCostInt: showCost ? res.estimatedCostInt : null,
          costPerMeterInt: showCost ? res.costPerMeterInt : null,
          costPerTransferInt: showCost ? res.costPerTransferInt : null,
          costPerPressedPieceInt: showCost ? res.costPerPressedPieceInt : null,
          costPerCm2Int: showCost ? res.costPerCm2Int : null,
          efficiencyWhatIfAt85PctTransferInt: showCost ? res.efficiencyWhatIfAt85PctTransferInt : null,
          customerBlankClaimQty: res.customerBlankClaimQty,
          sellingPriceInt: res.sellingPriceInt,
          profitInt: showCost ? res.profitInt : null,
          profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
          orderAllocations: res.orderAllocations.map((a) => ({
            ...a,
            allocatedCostInt: showCost ? a.allocatedCostInt : null
          })),
          detailedLines: res.detailedLines.map((l) => ({
            ...l,
            estimatedInt: showCost ? l.estimatedInt : null
          })),
          costCurve: res.costCurve.map((pt) => ({
            ...pt,
            totalCostInt: showCost ? pt.totalCostInt : null,
            costPerMeterInt: showCost ? pt.costPerMeterInt : null
          }))
        }
      }
    }),
    query({
      channel: 'dtf:list-orders-v2',
      handler: ({ ctx, session }) => {
        return listDtfOrdersV2(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'dtf:create-order-v2',
      input: CreateDtfOrderV2Schema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createDtfOrderV2(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'dtf:transition-order',
      input: TransitionDtfOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return transitionDtfOrderStatus(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'dtf:list-sheets',
      handler: ({ ctx }) => {
        return listDtfSheets(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:create-sheet',
      input: CreateDtfSheetSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createDtfSheetFromOrders(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'dtf:record-sheet-log',
      input: RecordDtfSheetLogSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordDtfSheetLog(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'dtf:list-maintenance',
      handler: ({ ctx }) => {
        return listDtfMaintenance(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:record-maintenance',
      input: RecordDtfMaintenanceSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordDtfMaintenance(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'dtf:get-calibration',
      handler: ({ ctx }) => {
        return getDtfCalibrationSuggestions(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:apply-calibration',
      input: ApplyDtfCalibrationSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        applyDtfCalibration(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'dtf:preview-tech-sheet',
      input: DtfPreviewTechSheetInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const data = await buildDtfTechnicianSheetData(ctx.sqlite, parsed.orderId)
        const html = renderDtfTechnicianSheetHtml(data)
        return { data, html }
      }
    }),
    command({
      channel: 'dtf:print-tech-sheet',
      input: DtfPrintTechSheetInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ أمر طباعة DTF الفني (PDF A4)',
          defaultPath: `dtf-tech-sheet-${parsed.orderId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await printDtfTechnicianSheetToPdf(
          ctx.sqlite,
          session.userId,
          parsed.orderId,
          res.filePath,
          parsed.copies ?? 1
        )
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'dtf:list-pricing-tiers',
      handler: ({ ctx }) => {
        return listDtfPricingTiers(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:save-pricing-tier',
      input: SaveDtfPricingTierSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveDtfPricingTier(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'dtf:preview-price',
      input: DtfCommercialPriceSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return calculateDtfCommercialPrice(ctx.sqlite, session.role, parsed)
      }
    }),
    query({
      channel: 'dtf:list-quotations',
      handler: ({ ctx }) => {
        return listDtfQuotations(ctx.sqlite)
      }
    }),
    command({
      channel: 'dtf:create-quotation',
      input: CreateDtfQuotationSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createDtfQuotation(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'dtf:convert-quotation',
      input: DtfConvertQuotationInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return convertQuotationToDtfOrder(ctx.sqlite, session.userId, session.role, parsed.quotationId)
      }
    }),
    command({
      channel: 'dtf:print-quotation-pdf',
      input: DtfPrintQuotationPdfInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ عرض السعر DTF (PDF)',
          defaultPath: `dtf-quotation-${parsed.quotationId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportDtfQuotationPdf(ctx.sqlite, parsed.quotationId, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'dtf:get-report',
      input: DtfGetReportInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getDtfReportData(ctx.sqlite, session.role, parsed.kind)
      }
    }),
    command({
      channel: 'dtf:export-report',
      input: DtfExportReportInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const ext = parsed.format === 'excel' ? 'xlsx' : parsed.format === 'word' ? 'docx' : 'pdf'
        const filterName =
          parsed.format === 'excel' ? 'Excel' : parsed.format === 'word' ? 'Word' : 'PDF'
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير تقرير DTF',
          defaultPath: `dtf-report-${parsed.kind}.${ext}`,
          filters: [{ name: filterName, extensions: [ext] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportDtfReportToFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
  ]
}
