import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { getSmartAlerts } from '../../services/alerts'
import { DashboardRequestSchema, ExportReportSchema, ReportRequestSchema } from '@shared/contracts'
import { getDashboardData } from '@main/modules/dashboard/service'
import { generateReport } from '@main/modules/reports/service'
import { exportExecutiveExcelPack, exportUnifiedReportFile, getDepartmentOrdersDrilldown, getUnifiedExecutiveReport } from '@main/modules/reports/unified'
import { exportReportToExcel, exportReportToPdf } from '@main/services/export'
import { writeAuditLog } from '@main/services/audit'
import { getCompanyBranding } from '@main/modules/system/service'
import { WasteReportExportSchema, WasteReportInputSchema } from '@shared/wasteReport'
import { getWasteReport } from '@main/modules/reports/waste'
import { exportWasteReportToFile } from '@main/services/wasteReportExport'

/** مخطط تحقق لأمر ReportsUnifiedExecutiveInput */
const ReportsUnifiedExecutiveInput =   z
  .object({
  fromDate: z.string(),
  toDate: z.string(),
  department: z.string().optional(),
  includeElimination: z.boolean().optional()
  })

/** مخطط تحقق لأمر ReportsExportUnifiedInput */
const ReportsExportUnifiedInput =   z
  .object({
  input: z.object({
  fromDate: z.string(),
  toDate: z.string(),
  department: z.string().optional(),
  includeElimination: z.boolean().optional()
  }),
  format: z.enum(['xlsx', 'pdf', 'word'])
  })

/** مخطط تحقق لأمر ReportsDepartmentDrilldownInput */
const ReportsDepartmentDrilldownInput =   z
  .object({
  department: z.string(),
  fromDate: z.string(),
  toDate: z.string()
  })

/** مخطط تحقق لأمر ReportsExportExecutivePackInput */
const ReportsExportExecutivePackInput =   z
  .object({
  fromDate: z.string(),
  toDate: z.string(),
  department: z.string().optional(),
  includeElimination: z.boolean().optional()
  })

/** أوامر reports. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function reportsHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'reports:unified-executive',
      input: ReportsUnifiedExecutiveInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getUnifiedExecutiveReport(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'reports:export-unified',
      input: ReportsExportUnifiedInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير التقرير التنفيذي الموحد',
          defaultPath: `executive-report-${parsed.input.toDate}.${parsed.format === 'word' ? 'docx' : parsed.format}`,
          filters: [
            parsed.format === 'xlsx'
              ? { name: 'Excel', extensions: ['xlsx'] }
              : parsed.format === 'word'
                ? { name: 'Word', extensions: ['docx'] }
                : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportUnifiedReportFile(ctx.sqlite, session.role, parsed.input, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'reports:department-drilldown',
      input: ReportsDepartmentDrilldownInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getDepartmentOrdersDrilldown(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'reports:export-executive-pack',
      input: ReportsExportExecutivePackInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير حزمة التقارير التنفيذية الشاملة',
          defaultPath: `executive-pack-${parsed.toDate}.xlsx`,
          filters: [{ name: 'Excel', extensions: ['xlsx'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportExecutiveExcelPack(ctx.sqlite, session.role, parsed, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'dashboard:get',
      input: DashboardRequestSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getDashboardData(ctx.sqlite, session.role, parsed.months)
      }
    }),
    query({
      channel: 'alerts:list',
      handler: ({ ctx }) => {
        return getSmartAlerts(ctx.sqlite)
      }
    }),
    command({
      channel: 'reports:get',
      input: ReportRequestSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return generateReport(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'reports:export',
      input: ExportReportSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const report = generateReport(ctx.sqlite, session.role, parsed)
        const win = ctx.getMainWindow()
        const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'

        const saveResult = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'حفظ التقرير',
          defaultPath: `report-${parsed.reportType}-${parsed.from}.${ext}`,
          filters: [
            parsed.format === 'excel'
              ? { name: 'Excel Workbook', extensions: ['xlsx'] }
              : { name: 'PDF Document', extensions: ['pdf'] }
          ]
        })

        if (saveResult.canceled || !saveResult.filePath) {
          return { canceled: true }
        }

        const title = `تقرير ${parsed.reportType}`
        if (parsed.format === 'excel') {
          await exportReportToExcel(report, saveResult.filePath, title)
        } else {
          const branding = getCompanyBranding(ctx.sqlite)
          await exportReportToPdf(
            report,
            saveResult.filePath,
            title,
            `${parsed.from} → ${parsed.to}`,
            branding.companyName.trim() || 'اسم الشركة غير مُعرَّف في الإعدادات'
          )
        }

        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'EXPORT_REPORT',
          tableName: 'reports',
          recordId: parsed.reportType,
          newValue: { format: parsed.format, filePath: saveResult.filePath }
        })

        return { canceled: false, filePath: saveResult.filePath }
      }
    }),
    // ── تقرير الهالك لكل ماكينة ووردية (بند 8) ────────────────────────────
    command({
      channel: 'reports:waste',
      input: WasteReportInputSchema,
      handler: ({ ctx, session, input }) => {
        return getWasteReport(ctx.sqlite, session.role, input)
      }
    }),
    command({
      channel: 'reports:export-waste',
      input: WasteReportExportSchema,
      handler: async ({ ctx, session, input }) => {
        const { format, ...reportInput } = input
        const win = ctx.getMainWindow()
        const saveResult = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'حفظ تقرير الهالك',
          defaultPath: `waste-report-${reportInput.from}_${reportInput.to}.${
            format === 'excel' ? 'xlsx' : 'pdf'
          }`,
          filters: [
            format === 'excel'
              ? { name: 'Excel Workbook', extensions: ['xlsx'] }
              : { name: 'PDF Document', extensions: ['pdf'] }
          ]
        })
        if (saveResult.canceled || !saveResult.filePath) return { canceled: true }

        await exportWasteReportToFile(
          ctx.sqlite,
          session.role,
          reportInput,
          format,
          saveResult.filePath
        )

        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'EXPORT_WASTE_REPORT',
          tableName: 'reports',
          recordId: 'waste_report',
          newValue: {
            format,
            from: reportInput.from,
            to: reportInput.to,
            department: reportInput.department ?? null,
            filePath: saveResult.filePath
          }
        })

        return { canceled: false, filePath: saveResult.filePath }
      }
    })
  ]
}
