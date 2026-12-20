import { dialog } from 'electron'
import { writeFile } from 'fs/promises'
import { z } from 'zod'
import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import { writeAuditLog } from '@main/services/audit'
import { exportTableToPdf, exportTableToWord, exportTableToXlsx } from '@main/services/tablesExport'
import { buildDocument, renderDocumentDocx } from '@main/services/documentsExport'
import { renderDocumentHtml, printDocumentToPdf } from '@main/services/documentPdf'
import { writeDocumentXlsx } from '@main/services/documentXlsx'
import { exportDataset } from '@main/services/datasetExport'

const ExportTableInput = z.object({
  kind: z.enum(['invoices', 'production_orders', 'cost_materials', 'customers', 'cost_sheet']),
  id: z.number().int().positive().optional()
})

const ExportTableDocInput = ExportTableInput.extend({
  format: z.enum(['pdf', 'word'])
})

const DOCUMENT_KINDS = [
  'production_order',
  'invoice',
  'quotation',
  'credit_note',
  'customer_statement',
  'job_card',
  'packing_list',
  'issue_voucher'
] as const

const ExportDocumentInput = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  id: z.number().int().positive(),
  format: z.enum(['docx', 'pdf', 'xlsx'])
})

const ExportDatasetInput = z.object({
  title: z.string().min(1).max(120),
  subtitle: z.string().max(300).optional(),
  columns: z.array(z.string().max(120)).max(40),
  rows: z.array(z.array(z.union([z.string().max(500), z.number()]))).max(20000),
  format: z.enum(['pdf', 'xlsx', 'docx'])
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
      channel: 'export:table-doc',
      input: ExportTableDocInput,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const ext = input.format === 'word' ? 'docx' : 'pdf'
        const res = await dialog.showSaveDialog(win!, {
          title: input.format === 'word' ? 'تصدير Word' : 'تصدير PDF',
          defaultPath: `${FILE_LABELS[input.kind] ?? input.kind}-${new Date()
            .toISOString()
            .slice(0, 10)}.${ext}`,
          filters: [
            input.format === 'word'
              ? { name: 'Word', extensions: ['docx'] }
              : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const result =
          input.format === 'word'
            ? await exportTableToWord(ctx.sqlite, input.kind, res.filePath, input.id)
            : await exportTableToPdf(ctx.sqlite, input.kind, res.filePath, input.id)
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: input.format === 'word' ? 'EXPORT_DOCX' : 'EXPORT_PDF',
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
        const FORMAT_TITLES: Record<string, string> = {
          docx: 'تصدير Word',
          pdf: 'تصدير PDF',
          xlsx: 'تصدير Excel'
        }
        const FORMAT_FILTERS: Record<string, { name: string; extensions: string[] }> = {
          docx: { name: 'Word', extensions: ['docx'] },
          pdf: { name: 'PDF', extensions: ['pdf'] },
          xlsx: { name: 'Excel', extensions: ['xlsx'] }
        }
        const res = await dialog.showSaveDialog(win!, {
          title: FORMAT_TITLES[input.format] ?? 'تصدير',
          defaultPath: `${doc.title.replace(/[\\/:*?"<>|]/g, '-')}.${input.format}`,
          filters: [FORMAT_FILTERS[input.format]!]
        })
        if (res.canceled || !res.filePath) return { canceled: true }

        if (input.format === 'docx') {
          await writeFile(res.filePath, renderDocumentDocx(ctx.sqlite, input.kind, input.id))
        } else if (input.format === 'xlsx') {
          await writeDocumentXlsx(doc, res.filePath)
        } else {
          await printDocumentToPdf(ctx.sqlite, doc, res.filePath)
        }

        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action:
            input.format === 'docx'
              ? 'EXPORT_DOCX'
              : input.format === 'xlsx'
                ? 'EXPORT_XLSX'
                : 'EXPORT_PDF',
          tableName: input.kind,
          recordId: String(input.id),
          newValue: { filePath: res.filePath }
        })
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'export:dataset',
      input: ExportDatasetInput,
      handler: async ({ ctx, session, input }) => {
        const FORMAT_TITLES: Record<string, string> = {
          docx: 'تصدير Word',
          pdf: 'تصدير PDF',
          xlsx: 'تصدير Excel'
        }
        const FORMAT_FILTERS: Record<string, { name: string; extensions: string[] }> = {
          docx: { name: 'Word', extensions: ['docx'] },
          pdf: { name: 'PDF', extensions: ['pdf'] },
          xlsx: { name: 'Excel', extensions: ['xlsx'] }
        }
        const win = ctx.getMainWindow()
        const safeName = input.title.replace(/[\\/:*?"<>|]/g, '-')
        const res = await dialog.showSaveDialog(win!, {
          title: FORMAT_TITLES[input.format] ?? 'تصدير',
          defaultPath: `${safeName}-${new Date().toISOString().slice(0, 10)}.${input.format}`,
          filters: [FORMAT_FILTERS[input.format]!]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        const result = await exportDataset(ctx.sqlite, input, res.filePath)
        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'EXPORT_DATASET',
          tableName: input.title,
          recordId: '',
          newValue: { filePath: res.filePath, rows: result.rows, format: input.format }
        })
        return { canceled: false, filePath: res.filePath, rows: result.rows }
      }
    }),
    command({
      channel: 'export:document-preview',
      input: z.object({
        kind: z.enum(DOCUMENT_KINDS),
        id: z.number().int().positive()
      }),
      handler: ({ ctx, input }) => {
        const doc = buildDocument(ctx.sqlite, input.kind, input.id)
        return { title: doc.title, html: renderDocumentHtml(ctx.sqlite, doc) }
      }
    })
  ]
}
