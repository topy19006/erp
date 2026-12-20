import { dialog } from 'electron'
import { z } from 'zod'
import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import { writeAuditLog } from '@main/services/audit'
import { buildVatReturn, buildVatReturnDocument } from '@main/modules/reports/vatReturn'
import { getCompanyBranding } from '@main/modules/system/service'
import { printDocumentToPdf } from '@main/services/documentPdf'
import { writeDocumentXlsx } from '@main/services/documentXlsx'

const VatReturnInput = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})

const VatReturnExportInput = VatReturnInput.extend({
  format: z.enum(['pdf', 'xlsx'])
})

/** إقرار ض.ق.م: قراءة البيانات للشاشة + تصدير PDF/Excel جاهز للطباعة. */
export function vatHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'tax:vat-return',
      input: VatReturnInput,
      handler: ({ ctx, input }) => buildVatReturn(ctx.sqlite, input)
    }),
    command({
      channel: 'tax:export-vat-return',
      input: VatReturnExportInput,
      handler: async ({ ctx, session, input }) => {
        const data = buildVatReturn(ctx.sqlite, input)
        const doc = buildVatReturnDocument(data)
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win ?? undefined!, {
          title: input.format === 'pdf' ? 'تصدير إقرار ض.ق.م PDF' : 'تصدير إقرار ض.ق.م Excel',
          defaultPath: `vat-return-${input.fromDate}-${input.toDate}.${input.format}`,
          filters: [
            input.format === 'pdf'
              ? { name: 'PDF Document', extensions: ['pdf'] }
              : { name: 'Excel Workbook', extensions: ['xlsx'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }

        if (input.format === 'pdf') {
          await printDocumentToPdf(ctx.sqlite, doc, res.filePath)
        } else {
          const branding = getCompanyBranding(ctx.sqlite)
          await writeDocumentXlsx(doc, res.filePath, {
            name: branding.companyName || 'اسم الشركة غير مُعرَّف في الإعدادات',
            address: branding.companyAddress,
            phone: branding.companyPhone,
            taxId: branding.companyTaxId,
            commercialReg: branding.companyCommercialReg
          })
        }

        writeAuditLog(ctx.sqlite, {
          userId: session.userId,
          action: 'EXPORT_VAT_RETURN',
          tableName: 'vat_return',
          recordId: `${input.fromDate}..${input.toDate}`,
          newValue: { format: input.format, filePath: res.filePath, netVatInt: data.totals.netVatInt }
        })

        return { canceled: false, filePath: res.filePath }
      }
    })
  ]
}
