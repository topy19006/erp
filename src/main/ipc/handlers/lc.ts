import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { AddLcRemnantSchema, CreateLcOrderSchema, CreateLcQuotationSchema, CreateLcSheetSchema, LcPreviewSchema, LcReportKindSchema, LcCommercialPriceSchema, RecordLcMaintenanceSchema, RecordLcShopfloorSchema, TransitionLcOrderSchema, SaveLcCompatibilitySchema } from '@shared/contracts'
import { canViewCostAndProfit } from '@shared/constants'
import { buildLcEngineInputFromDb, LcCostingStrategy } from '@main/modules/lc/costEngine'
import { createLcOrder, deleteLcOrder, getLcOrderDetail, issueLcOrderMaterial, listLcOrders, setLcDesignApproval, transitionLcOrderStatus } from '@main/modules/lc/orders'
import { approveLcCalibration, createLcSheetFromOrders, getLcMaintenanceStatus, recordLcMaintenanceLog, recordLcShopfloorLog, suggestLcCalibration } from '@main/modules/lc/shopfloor'
import { buildLcTechnicianSheetData } from '@main/modules/lc/printSheet'
import { printLcTechnicianSheetToPdf, renderLcTechnicianSheetHtml } from '@main/services/lcPrintExport'
import { calculateLcCommercialPrice, convertLcQuotationToOrder, createLcQuotation, listLcPricingTiers, listLcQuotations } from '@main/modules/lc/pricing'
import { getLcReportData } from '@main/modules/lc/reports'
import { exportLcQuotationPdf, exportLcReportToFile } from '@main/services/lcReportsExport'
import { addLcRemnant, listLcCompatibilityRules, listLcFinishingRates, listLcMachines, listLcMaterials, listLcProcessParams, listLcRemnants, saveLcCompatibilityRule } from '@main/modules/lc/master'

/** مخطط تحقق لأمر LcGetOrderDetailInput */
const LcGetOrderDetailInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر LcDeleteOrderInput */
const LcDeleteOrderInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر LcSetDesignApprovalInput */
const LcSetDesignApprovalInput = z.object({ orderId: z.number().int().positive(), approved: z.boolean() })

/** مخطط تحقق لأمر LcIssueMaterialInput */
const LcIssueMaterialInput =   z
  .object({
  orderId: z.number().int().positive(),
  issuedQty: z.number().nonnegative().optional(),
  overIssueReason: z.string().max(500).optional()
  })

/** مخطط تحقق لأمر LcSuggestCalibrationInput */
const LcSuggestCalibrationInput =   z
  .object({
  machineId: z.number().int().positive(),
  materialId: z.number().int().positive(),
  operation: z.enum(['cut', 'engrave', 'plotter_cut'])
  })

/** مخطط تحقق لأمر LcApproveCalibrationInput */
const LcApproveCalibrationInput = z.object({ calibrationId: z.number().int().positive() })

/** مخطط تحقق لأمر LcPreviewTechSheetInput */
const LcPreviewTechSheetInput = z.object({ orderId: z.number().int().positive() })

/** مخطط تحقق لأمر LcPrintTechSheetInput */
const LcPrintTechSheetInput =   z
  .object({
  orderId: z.number().int().positive(),
  copies: z.number().int().min(1).max(20).optional()
  })

/** مخطط تحقق لأمر LcConvertQuotationInput */
const LcConvertQuotationInput = z.object({ quotationId: z.number().int().positive() })

/** مخطط تحقق لأمر LcExportQuotationPdfInput */
const LcExportQuotationPdfInput = z.object({ quotationId: z.number().int().positive() })

/** مخطط تحقق لأمر LcGetReportInput */
const LcGetReportInput = z.object({ kind: LcReportKindSchema })

/** مخطط تحقق لأمر LcExportReportInput */
const LcExportReportInput =   z
  .object({ kind: LcReportKindSchema, format: z.enum(['xlsx', 'pdf', 'word']) })

/** أوامر lc. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function lcHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'lc:list-machines',
      handler: ({ ctx }) => {
        return listLcMachines(ctx.sqlite)
      }
    }),
    query({
      channel: 'lc:list-materials',
      handler: ({ ctx }) => {
        return listLcMaterials(ctx.sqlite)
      }
    }),
    query({
      channel: 'lc:list-compatibility',
      handler: ({ ctx }) => {
        return listLcCompatibilityRules(ctx.sqlite)
      }
    }),
    command({
      channel: 'lc:save-compatibility',
      input: SaveLcCompatibilitySchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveLcCompatibilityRule(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'lc:list-params',
      handler: ({ ctx }) => {
        return listLcProcessParams(ctx.sqlite)
      }
    }),
    query({
      channel: 'lc:list-remnants',
      handler: ({ ctx }) => {
        return listLcRemnants(ctx.sqlite)
      }
    }),
    command({
      channel: 'lc:add-remnant',
      input: AddLcRemnantSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return addLcRemnant(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'lc:list-finishing',
      handler: ({ ctx }) => {
        return listLcFinishingRates(ctx.sqlite)
      }
    }),
    command({
      channel: 'lc:preview-cost',
      input: LcPreviewSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        if (parsed.managerOverrideReason && session.role !== 'admin' && session.role !== 'manager') {
          throw new Error('تجاوز قواعد الأمان متاح للمدير فقط')
        }
        const engineIn = buildLcEngineInputFromDb(ctx.sqlite, parsed)
        const res = new LcCostingStrategy().calculate(engineIn)
        const showCost = canViewCostAndProfit(session.role)
        return {
          totalQty: res.totalQty,
          grossQty: res.grossQty,
          totalCutMeters: res.totalCutMeters,
          totalEngraveCm2: res.totalEngraveCm2,
          totalMachineMinutes: res.totalMachineMinutes,
          timeSource: res.timeSource,
          packingEfficiencyPct: res.packingEfficiencyPct,
          svgMarkup: res.svgMarkup,
          fixedCostInt: showCost ? res.fixedCostInt : null,
          variableCostInt: showCost ? res.variableCostInt : null,
          estimatedCostInt: showCost ? res.estimatedCostInt : null,
          costPerPieceInt: showCost ? res.costPerPieceInt : null,
          costPerMeterCutInt: showCost ? res.costPerMeterCutInt : null,
          costPerCm2EngravedInt: showCost ? res.costPerCm2EngravedInt : null,
          costPerMachineHourInt: showCost ? res.costPerMachineHourInt : null,
          remnantCreditInt: showCost ? res.remnantCreditInt : null,
          compatibilityStatus: res.compatibilityStatus,
          compatibilityNote: res.compatibilityNote,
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
            costPerPieceInt: showCost ? pt.costPerPieceInt : null
          }))
        }
      }
    }),
    query({
      channel: 'lc:list-orders',
      handler: ({ ctx, session }) => {
        return listLcOrders(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'lc:get-order-detail',
      input: LcGetOrderDetailInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getLcOrderDetail(ctx.sqlite, session.role, parsed.orderId)
      }
    }),
    command({
      channel: 'lc:create-order',
      input: CreateLcOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createLcOrder(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'lc:transition-order',
      input: TransitionLcOrderSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        transitionLcOrderStatus(ctx.sqlite, session.userId, session.role, parsed.orderId, parsed.nextStatus, {
          overrideReason: parsed.overrideReason,
          cancelReason: parsed.cancelReason
        })
      }
    }),
    command({
      channel: 'lc:delete-order',
      input: LcDeleteOrderInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        deleteLcOrder(ctx.sqlite, session.userId, parsed.orderId)
      }
    }),
    command({
      channel: 'lc:set-design-approval',
      input: LcSetDesignApprovalInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        setLcDesignApproval(ctx.sqlite, session.userId, parsed.orderId, parsed.approved)
      }
    }),
    command({
      channel: 'lc:issue-material',
      input: LcIssueMaterialInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        issueLcOrderMaterial(ctx.sqlite, session.userId, parsed.orderId, {
          issuedQty: parsed.issuedQty,
          overIssueReason: parsed.overIssueReason
        })
      }
    }),
    query({
      channel: 'lc:list-sheets',
      handler: ({ ctx }) => {
        return ctx.sqlite
          .prepare(
            `SELECT s.id, s.sheet_number AS sheetNumber, s.status, s.owner_type AS ownerType,
                    s.planned_qty_x100 / 100.0 AS plannedQty, s.issued_qty_x100 / 100.0 AS issuedQty,
                    s.packing_efficiency_pct_x100 / 100.0 AS efficiencyPct, s.created_at AS createdAt,
                    m.name AS machineName, mat.name AS materialName
             FROM lc_sheets s
             JOIN lc_machines m ON m.id = s.machine_id
             JOIN lc_materials mat ON mat.id = s.material_id
             ORDER BY s.id DESC`
          )
          .all()
      }
    }),
    command({
      channel: 'lc:create-sheet',
      input: CreateLcSheetSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createLcSheetFromOrders(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'lc:record-shopfloor',
      input: RecordLcShopfloorSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordLcShopfloorLog(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'lc:maintenance-status',
      handler: ({ ctx }) => {
        return getLcMaintenanceStatus(ctx.sqlite)
      }
    }),
    command({
      channel: 'lc:record-maintenance',
      input: RecordLcMaintenanceSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordLcMaintenanceLog(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'lc:suggest-calibration',
      input: LcSuggestCalibrationInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return suggestLcCalibration(ctx.sqlite, parsed)
      }
    }),
    command({
      channel: 'lc:approve-calibration',
      input: LcApproveCalibrationInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        approveLcCalibration(ctx.sqlite, session.userId, session.role, parsed.calibrationId)
      }
    }),
    command({
      channel: 'lc:preview-tech-sheet',
      input: LcPreviewTechSheetInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const data = await buildLcTechnicianSheetData(ctx.sqlite, parsed.orderId)
        const html = renderLcTechnicianSheetHtml(data)
        return { data, html }
      }
    }),
    command({
      channel: 'lc:print-tech-sheet',
      input: LcPrintTechSheetInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ أمر قص ونقش الفني (PDF A4)',
          defaultPath: `lc-tech-sheet-${parsed.orderId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await printLcTechnicianSheetToPdf(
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
      channel: 'lc:list-pricing-tiers',
      handler: ({ ctx }) => {
        return listLcPricingTiers(ctx.sqlite)
      }
    }),
    command({
      channel: 'lc:calculate-commercial-price',
      input: LcCommercialPriceSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return calculateLcCommercialPrice(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'lc:create-quotation',
      input: CreateLcQuotationSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createLcQuotation(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'lc:list-quotations',
      handler: ({ ctx, session }) => {
        return listLcQuotations(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'lc:convert-quotation',
      input: LcConvertQuotationInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return convertLcQuotationToOrder(ctx.sqlite, session.userId, parsed.quotationId)
      }
    }),
    command({
      channel: 'lc:export-quotation-pdf',
      input: LcExportQuotationPdfInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'حفظ عرض سعر القص والنقش (PDF)',
          defaultPath: `lc-quotation-${parsed.quotationId}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportLcQuotationPdf(ctx.sqlite, parsed.quotationId, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'lc:get-report',
      input: LcGetReportInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getLcReportData(ctx.sqlite, session.role, parsed.kind)
      }
    }),
    command({
      channel: 'lc:export-report',
      input: LcExportReportInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير تقرير القص والنقش',
          defaultPath: `lc-report-${parsed.kind}.${parsed.format === 'word' ? 'docx' : parsed.format}`,
          filters: [
            parsed.format === 'xlsx'
              ? { name: 'Excel', extensions: ['xlsx'] }
              : parsed.format === 'word'
                ? { name: 'Word', extensions: ['docx'] }
                : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportLcReportToFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
  ]
}
