import { dialog } from 'electron'
import { writeFile } from 'fs/promises'
import { z } from 'zod'
import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import { writeAuditLog } from '@main/services/audit'
import { exportTableToXlsx } from '@main/services/tablesExport'
import { buildDocument, renderDocumentDocx } from '@main/services/documentsExport'
import { renderDocumentHtml, printDocumentToPdf } from '@main/services/documentPdf'

const ExportTableInput = z.object({
  kind: z.enum(['invoices', 'production_orders', 'cost_materials', 'customers', 'cost_sheet']),
  id: z.number().int().positive().optional()
})

const ExportDocumentInput = z.object({
  kind: z.enum(['production_order', 'invoice', 'quotation', 'credit_note', 'customer_statement']),
  id: z.number().int().positive(),
  format: z.enum(['docx', 'pdf'])
})

const FILE_LABELS: Record<string, string> = {
  invoices: 'invoices',
  production_orders: 'production-orders',
  cost_materials: 'cost-materials',
  customers: 'customers',
  cost_sheet: 'cost-sheet'
}

/** تصدير الجداول والمستندات: Excel وWord وPDF + معاينة قبل الطباعة. */
export function exportHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'export:table-xlsx',
      input: ExportTableInput,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير Excel',
          defaultPath: `${FILE_LABELS[input.kind] ?? input.kind}-${new Date()
            .toISOString()
            .slice(0, 10)}.xlsx`,
          filters: [{ name: 'Excel', extensions: ['xlsx'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const result = await exportTableToXlsx(ctx.sqlite, input.kind, res.filePath, input.id)
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'EXPORT_EXCEL',
          tableName: input.kind,
          recordId: String(input.id ?? ''),
          newValue: { filePath: res.filePath, rows: result.rows }
        })
        return { canceled: false, filePath: res.filePath, rows: result.rows }
      }
    }),
    command({
      channel: 'export:document',
      input: ExportDocumentInput,
      handler: async ({ ctx, session, input }) => {
        const doc = buildDocument(ctx.sqlite, input.kind, input.id)
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: input.format === 'docx' ? 'تصدير Word' : 'تصدير PDF',
          defaultPath: `${doc.title.replace(/[\\/:*?"<>|]/g, '-')}.${input.format}`,
          filters: [
            input.format === 'docx'
              ? { name: 'Word', extensions: ['docx'] }
              : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }

        if (input.format === 'docx') {
          await writeFile(res.filePath, renderDocumentDocx(ctx.sqlite, input.kind, input.id))
        } else {
          await printDocumentToPdf(ctx.sqlite, doc, res.filePath)
        }

        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: input.format === 'docx' ? 'EXPORT_DOCX' : 'EXPORT_PDF',
          tableName: input.kind,
          recordId: String(input.id),
          newValue: { filePath: res.filePath }
        })
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'export:document-preview',
      input: z.object({
        kind: z.enum(['production_order', 'invoice', 'quotation', 'credit_note', 'customer_statement']),
        id: z.number().int().positive()
      }),
      handler: ({ ctx, input }) => {
        const doc = buildDocument(ctx.sqlite, input.kind, input.id)
        return { title: doc.title, html: renderDocumentHtml(ctx.sqlite, doc) }
      }
    })
  ]
}
