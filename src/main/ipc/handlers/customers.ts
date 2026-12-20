import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { PartyTypeSchema, SavePartySchema } from '@shared/contracts'
import { listParties, saveParty, softDeleteParty } from '@main/modules/customers/service'
import { archiveParty, checkPartyCreditLimit, exportPartiesToExcel, findDuplicateParties, listPartyMaster, listPartySpecs, lookupPartyPriceOverride, mergeParties, previewAndImportParties, savePartyMaster, savePartyPriceOverride, savePartySpec } from '@main/modules/customers/master'
import { addPartyActivityLog, addPartyDocument, getCustomer360, getCustomerReminders, searchCustomerDirectory } from '@main/modules/customers/customer360'
import { getCustomerReportData } from '@main/modules/customers/reports'
import { exportCustomerReportToFile, exportCustomerStatementFile } from '@main/services/cusReportsExport'
import { CustomersSearchDirectoryInputSchema } from '../schemas/legacy'
import { partiesMasterSaveSchema } from '@main/db/zod'

const cusReportEnum = z.enum([
  'top_customers',
  'customer_ranking_over_time',
  'receivables_by_customer',
  'dormant_customers',
  'sales_by_department',
  'custody_held_by_customer',
  'payment_behavior',
  'receivables_aging'
])

/** مخطط تحقق لأمر PartiesDeleteInput */
const PartiesDeleteInput = z.object({ partyType: PartyTypeSchema, id: z.number().int().positive() })

/** مخطط تحقق لأمر PartiesFindDuplicatesInput */
const PartiesFindDuplicatesInput =   z
  .object({
  name: z.string(),
  phone: z.string().optional(),
  taxRegNo: z.string().optional(),
  excludeId: z.number().int().positive().optional()
  })

/** مخطط تحقق لأمر PartiesCheckCreditInput */
const PartiesCheckCreditInput =   z
  .object({
  partyId: z.number().int().positive(),
  additionalAmountInt: z.number().int().nonnegative(),
  overrideReason: z.string().optional()
  })

/** مخطط تحقق لأمر PartiesArchiveInput */
const PartiesArchiveInput = z.object({ partyId: z.number().int().positive() })

/** مخطط تحقق لأمر PartiesMergeInput */
const PartiesMergeInput =   z
  .object({
  sourcePartyId: z.number().int().positive(),
  targetPartyId: z.number().int().positive(),
  confirmDifferentRoleOrStatus: z.boolean().optional()
  })

/** مخطط تحقق لأمر PartiesListSpecsInput */
const PartiesListSpecsInput = z.object({ partyId: z.number().int().positive() })

/** مخطط تحقق لأمر PartiesSaveSpecInput */
const PartiesSaveSpecInput =   z
  .object({
  partyId: z.number().int().positive(),
  department: z.enum(['sewing', 'silkscreen', 'dtf_lc', 'general']),
  specKey: z.string().min(1),
  specValue: z.string()
  })

/** مخطط تحقق لأمر PartiesSavePriceOverrideInput */
const PartiesSavePriceOverrideInput =   z
  .object({
  partyId: z.number().int().positive(),
  department: z.string().min(1),
  serviceOrItemCode: z.string().min(1),
  overrideMode: z.enum(['fixed', 'discount_pct']),
  value: z.number().nonnegative(),
  validFrom: z.string().optional(),
  validTo: z.string().optional(),
  notes: z.string().optional()
  })

/** مخطط تحقق لأمر PartiesLookupPriceOverrideInput */
const PartiesLookupPriceOverrideInput =   z
  .object({
  partyId: z.number().int().positive().optional(),
  customerId: z.number().int().positive().optional(),
  department: z.string().min(1),
  serviceOrItemCode: z.string().min(1),
  asOfDate: z.string().optional()
  })

/** مخطط تحقق لأمر PartiesImportInput */
const PartiesImportInput =   z
  .object({
  rows: z.array(
  z.object({
  name: z.string(),
  partyRole: z.enum(['customer', 'supplier', 'both']).optional(),
  partyType: z.enum(['individual', 'company', 'factory_cmt', 'internal_dept']).optional(),
  phone: z.string().optional(),
  taxRegNo: z.string().optional(),
  creditLimitEgp: z.number().optional()
  })
  ),
  commit: z.boolean()
  })

/** مخطط تحقق لأمر CustomersGet360Input */
const CustomersGet360Input =   z
  .object({
  partyId: z.number().int().positive(),
  opts: z.object({ fromDate: z.string().optional(), toDate: z.string().optional() }).optional(),
  format: z.enum(['pdf', 'word', 'xlsx']).optional()
  })

/** مخطط تحقق لأمر CustomersAddActivityInput */
const CustomersAddActivityInput =   z
  .object({
  partyId: z.number().int().positive(),
  activityType: z.enum(['call', 'visit', 'complaint', 'note']),
  summary: z.string().min(1),
  followUpDate: z.string().optional(),
  status: z.enum(['open', 'done']).optional()
  })

/** مخطط تحقق لأمر CustomersAddDocumentInput */
const CustomersAddDocumentInput =   z
  .object({
  partyId: z.number().int().positive(),
  title: z.string().min(1),
  filePath: z.string().min(1)
  })

/** مخطط تحقق لأمر CustomersGetReportInput */
const CustomersGetReportInput = z.object({ kind: cusReportEnum })

/** مخطط تحقق لأمر CustomersExportReportInput */
const CustomersExportReportInput = z.object({ kind: cusReportEnum, format: z.enum(['xlsx', 'pdf']) })

/** مخطط تحقق لأمر CustomersExportStatementPdfInput */
const CustomersExportStatementPdfInput = z.object({
  partyId: z.number().int().positive(),
  format: z.enum(['pdf', 'word', 'xlsx']).optional(),
  opts: z.object({ fromDate: z.string().optional(), toDate: z.string().optional() }).optional()
})

/** أوامر customers. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function customersHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'parties:list',
      input: PartyTypeSchema,
      handler: ({ ctx, input }) => {
        const partyType = input
        return listParties(ctx.sqlite, partyType)
      }
    }),
    command({
      channel: 'parties:save',
      input: SavePartySchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveParty(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'parties:delete',
      input: PartiesDeleteInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        softDeleteParty(ctx.sqlite, session.userId, parsed.partyType, parsed.id)
      }
    }),
    query({
      channel: 'parties:master-list',
      handler: ({ ctx, session }) => {
        return listPartyMaster(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'parties:master-save',
      input: partiesMasterSaveSchema,
      handler: ({ ctx, session, input }) => {
        return savePartyMaster(ctx.sqlite, session.userId, input)
      }
    }),
    command({
      channel: 'parties:find-duplicates',
      input: PartiesFindDuplicatesInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return findDuplicateParties(ctx.sqlite, parsed)
      }
    }),
    command({
      channel: 'parties:check-credit',
      input: PartiesCheckCreditInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return checkPartyCreditLimit(
          ctx.sqlite,
          session.userId,
          session.role,
          parsed.partyId,
          parsed.additionalAmountInt,
          parsed.overrideReason
        )
      }
    }),
    command({
      channel: 'parties:archive',
      input: PartiesArchiveInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        archiveParty(ctx.sqlite, session.userId, parsed.partyId)
      }
    }),
    command({
      channel: 'parties:merge',
      input: PartiesMergeInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        mergeParties(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'parties:list-specs',
      input: PartiesListSpecsInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listPartySpecs(ctx.sqlite, parsed.partyId)
      }
    }),
    command({
      channel: 'parties:save-spec',
      input: PartiesSaveSpecInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        savePartySpec(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'parties:save-price-override',
      input: PartiesSavePriceOverrideInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return savePartyPriceOverride(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'parties:lookup-price-override',
      input: PartiesLookupPriceOverrideInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return lookupPartyPriceOverride(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'parties:import',
      input: PartiesImportInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return previewAndImportParties(ctx.sqlite, session.userId, parsed.rows, parsed.commit)
      }
    }),
    query({
      channel: 'parties:export-excel',
      handler: async ({ ctx, session }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير دليل الأطراف (Excel)',
          defaultPath: 'parties-master.xlsx',
          filters: [{ name: 'Excel', extensions: ['xlsx'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportPartiesToExcel(ctx.sqlite, session.role, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'customers:search-directory',
      input: CustomersSearchDirectoryInputSchema,
      handler: ({ ctx, session, input }) => {
        return searchCustomerDirectory(
          ctx.sqlite,
          session.role,
          (input ?? {}) as Parameters<typeof searchCustomerDirectory>[2]
        )
      }
    }),
    command({
      channel: 'customers:get-360',
      input: CustomersGet360Input,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getCustomer360(ctx.sqlite, session.role, parsed.partyId, parsed.opts)
      }
    }),
    command({
      channel: 'customers:add-activity',
      input: CustomersAddActivityInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return addPartyActivityLog(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'customers:add-document',
      input: CustomersAddDocumentInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return addPartyDocument(ctx.sqlite, session.userId, parsed)
      }
    }),
    query({
      channel: 'customers:reminders',
      handler: ({ ctx }) => {
        return getCustomerReminders(ctx.sqlite)
      }
    }),
    command({
      channel: 'customers:get-report',
      input: CustomersGetReportInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getCustomerReportData(ctx.sqlite, session.role, parsed.kind)
      }
    }),
    command({
      channel: 'customers:export-report',
      input: CustomersExportReportInput,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: 'تصدير تقرير العملاء',
          defaultPath: `customer-report-${parsed.kind}.${parsed.format}`,
          filters: [
            parsed.format === 'xlsx'
              ? { name: 'Excel', extensions: ['xlsx'] }
              : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportCustomerReportToFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'customers:export-statement-pdf',
      input: CustomersExportStatementPdfInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const format = parsed.format ?? 'pdf'
        const ext = format === 'word' ? 'docx' : format
        const filterName = format === 'word' ? 'Word' : format === 'xlsx' ? 'Excel' : 'PDF'
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          title: `حفظ كشف حساب العميل (${filterName} A4)`,
          defaultPath: `customer-statement-${parsed.partyId}.${ext}`,
          filters: [{ name: filterName, extensions: [ext] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportCustomerStatementFile(ctx.sqlite, parsed.partyId, format, res.filePath, parsed.opts)
        return { canceled: false, filePath: res.filePath }
      }
    }),
  ]
}
