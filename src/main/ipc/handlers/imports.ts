import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import type { ExcelImportKind } from '@shared/contracts'
import { commitImport, previewImportFile } from '@main/modules/system/excelImport'

const ImportKindSchema = z.enum(['parties', 'items', 'opening_balances'])

const ExcelImportCommitSchema = z.object({
  kind: ImportKindSchema,
  parties: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        phone: z.string().max(60).default(''),
        taxRegNo: z.string().max(60).default(''),
        partyRole: z.enum(['customer', 'supplier', 'both']).default('customer'),
        partyType: z.enum(['company', 'individual']).default('company'),
        creditLimitEgp: z.number().min(0).max(1_000_000_000).default(0)
      })
    )
    .max(5000)
    .optional(),
  items: z
    .array(
      z.object({
        sku: z.string().trim().min(1).max(80),
        name: z.string().trim().min(1).max(200),
        unit: z.string().trim().min(1).max(40),
        minQty: z.number().min(0).max(1_000_000).default(0),
        maxQty: z.number().min(0).max(1_000_000).default(0),
        openingQty: z.number().min(0).max(1_000_000).default(0),
        openingUnitCostEgp: z.number().min(0).max(1_000_000).default(0)
      })
    )
    .max(5000)
    .optional(),
  openingBalances: z
    .array(
      z.object({
        partyCode: z.string().max(80).default(''),
        partyName: z.string().max(200).default(''),
        balanceEgp: z.number().min(-1_000_000_000).max(1_000_000_000),
        balanceType: z.enum(['debit', 'credit']).default('debit'),
        balanceDate: z.string().max(10).default('')
      })
    )
    .max(5000)
    .optional()
})

/** أوامر الاستيراد من Excel: معاينة بلا كتابة، وبعدين تنفيذ للصفوف السليمة. */
export function importHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'import:excel-preview',
      input: z.object({ kind: ImportKindSchema }),
      handler: async ({ ctx, input }) => {
        const win = ctx.getMainWindow()
        const picked = await dialog.showOpenDialog(win ?? undefined!, {
          title: 'اختر ملف Excel للاستيراد',
          filters: [{ name: 'Excel', extensions: ['xlsx', 'xlsm'] }],
          properties: ['openFile']
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        return previewImportFile(ctx.sqlite, picked.filePaths[0], input.kind as ExcelImportKind)
      }
    }),
    command({
      channel: 'import:excel-commit',
      input: ExcelImportCommitSchema,
      handler: ({ ctx, session, input }) =>
        commitImport(ctx.sqlite, session.userId, session.role, input.kind, {
          parties: input.parties,
          items: input.items,
          openingBalances: input.openingBalances
        })
    })
  ]
}
