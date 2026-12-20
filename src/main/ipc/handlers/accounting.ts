import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { CreateInvoiceSchema, CreateManualJournalSchema, RecordInvoicePaymentSchema } from '@shared/contracts'
import { listAccountMapping, listAccountTree, listFiscalPeriods, reverseJournalEntryHardened, setFiscalPeriodStatus } from '@main/modules/accounting/accCore'
import { createCheque, createVoucher, listCashBoxes, transitionChequeStatus } from '@main/modules/accounting/accTreasury'
import { getPeriodTaxSummary, registerFixedAsset, runMonthlyDepreciation } from '@main/modules/accounting/accAssetsTax'
import { getMonthEndCloseChecklist, lockPeriodWithChecklist, runYearEndClose } from '@main/modules/accounting/accClosing'
import { getAccountingControlsReport, getBalanceSheet, getFullTrialBalance, getGeneralLedger, getIncomeStatement, runAccountingIntegrityCheck } from '@main/modules/accounting/accStatements'
import { getCashFlowStatement } from '@main/modules/accounting/cashFlow'
import {
  archiveCostCenter,
  getCostCenterLines,
  getCostCenterReport,
  listCostCenters,
  saveCostCenter
} from '@main/modules/accounting/costCenters'
import {
  autoMatchReconciliation,
  getReconciliationSummary,
  importBankStatement,
  listBookCandidates,
  listReconciliationLines,
  listReconciliations,
  matchStatementLine,
  parseBankStatementFile,
  postReconciliationAdjustment,
  unmatchStatementLine
} from '@main/modules/accounting/bankReconciliation'
import { exportFinancialStatementsPdf } from '@main/services/accPrintExport'
import { createCreditNote, listCreditNotes, printCreditNoteToPdf } from '@main/modules/accounting/creditNotes'
import { getCompanyBranding } from '@main/modules/system/service'
import { createAndIssueInvoice, createManualJournal, getAccountLedger, getAccountingSummary, getTrialBalance, listAccounts, listInvoices, listJournalEntryLines, listJournalEntries, printInvoiceToPdf, recordInvoicePayment, reverseInvoice } from '@main/modules/accounting/service'
import { AccCreateChequeInputSchema, AccCreateVoucherInputSchema, AccRegisterAssetInputSchema, AccTransitionChequeInputSchema } from '../schemas/legacy'
import { saveDialog } from '@main/services/saveFile'

/** مخطط تحقق لأمر AccSetPeriodStatusInput */
const AccSetPeriodStatusInput =   z
  .object({
  periodId: z.number().int().positive(),
  nextStatus: z.enum(['open', 'closed', 'locked']),
  reason: z.string().optional()
  })

/** مخطط تحقق لأمر AccReverseJournalInput */
const AccReverseJournalInput =   z
  .object({
  entryId: z.number().int().positive(),
  entryDate: z.string(),
  reason: z.string().min(1)
  })

/** مخطط تحقق لأمر AccTaxSummaryInput */
const AccTaxSummaryInput = z.object({ fromDate: z.string(), toDate: z.string() })

/** مخطط تحقق لأمر AccRunDepreciationInput */
const AccRunDepreciationInput = z.object({ entryDate: z.string() })

/** مخطط تحقق لأمر AccCloseChecklistInput */
const AccCloseChecklistInput = z.object({ periodId: z.number().int().positive() })

/** مخطط تحقق لأمر AccLockPeriodInput */
const AccLockPeriodInput = z.object({ periodId: z.number().int().positive() })

/** مخطط تحقق لأمر AccYearEndCloseInput */
const AccYearEndCloseInput = z.object({ yearCode: z.number().int().positive() })

/** مخطط تحقق لأمر AccFullTrialBalanceInput */
const AccFullTrialBalanceInput = z.object({ fromDate: z.string(), toDate: z.string() })

/** مخطط تحقق لأمر AccIncomeStatementInput */
const AccIncomeStatementInput =   z
  .object({
  fromDate: z.string(),
  toDate: z.string(),
  opts: z.object({ department: z.string().optional(), includeElimination: z.boolean().optional() }).optional()
  })

/** مخطط تحقق لأمر AccBalanceSheetInput */
const AccBalanceSheetInput = z.object({ asOfDate: z.string() })

/** مخطط تحقق لأمر AccExportStatementsPdfInput */
const AccExportStatementsPdfInput = z.object({ fromDate: z.string(), toDate: z.string() })

/** مخطط تحقق لأمر AccountingReverseInvoiceInput */
const AccountingReverseInvoiceInput = z.object({ invoiceId: z.number().int().positive() })

/** مخطط تحقق لأمر AccountingPrintInvoiceInput */
const AccountingPrintInvoiceInput = z.object({ invoiceId: z.number().int().positive() })
const AccountingCreateCreditNoteInput = z.object({
  invoiceId: z.number().int().positive(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3),
  amount: z.number().positive().optional()
})
const AccountingPrintCreditNoteInput = z.object({ creditNoteId: z.number().int().positive() })

/** مخطط تحقق لأمر AccountingListJournalLinesInput */
const AccountingListJournalLinesInput = z.object({ journalEntryId: z.number().int().positive() })

/** مخطط تحقق لأمر AccountingGetLedgerInput */
const AccountingGetLedgerInput = z.object({ accountId: z.number().int().positive() })

/** مخططات تحقق أوامر المطابقة البنكية والتدفقات ومراكز التكلفة ودفتر الأستاذ */
const AccBankImportInput = z.object({
  bankAccountCode: z.string().min(1).max(24),
  periodFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  statementOpeningEgp: z.number().min(-1_000_000_000).max(1_000_000_000),
  statementClosingEgp: z.number().min(-1_000_000_000).max(1_000_000_000),
  fileName: z.string().max(260).optional(),
  rows: z
    .array(
      z.object({
        txDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        description: z.string().max(500).default(''),
        reference: z.string().max(200).default(''),
        amountEgp: z.number().min(-1_000_000_000).max(1_000_000_000)
      })
    )
    .min(1)
    .max(20000)
})
const AccBankDetailInput = z.object({ reconciliationId: z.number().int().positive() })
const AccBankLineInput = z.object({ lineId: z.number().int().positive() })
const AccBankMatchInput = z.object({
  lineId: z.number().int().positive(),
  journalEntryId: z.number().int().positive()
})
const AccBankAdjustmentInput = z.object({
  lineId: z.number().int().positive(),
  accountCode: z.string().min(2).max(24),
  description: z.string().max(300).default('')
})
const AccCashFlowInput = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})
const AccGeneralLedgerInput = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  opts: z
    .object({ accountCode: z.string().max(24).optional(), department: z.string().max(40).optional() })
    .optional()
})
const AccCostCenterSaveInput = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  isActive: z.boolean().optional(),
  notes: z.string().max(300).optional()
})
const AccCostCenterIdInput = z.object({ id: z.number().int().positive() })
const AccCostCenterPeriodInput = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})
const AccCostCenterLinesInput = z.object({
  code: z.string().max(40),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})

/** أوامر accounting. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function accountingHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'acc:list-account-tree',
      handler: ({ ctx }) => {
        return listAccountTree(ctx.sqlite)
      }
    }),
    query({
      channel: 'acc:list-mapping',
      handler: ({ ctx }) => {
        return listAccountMapping(ctx.sqlite)
      }
    }),
    query({
      channel: 'acc:list-periods',
      handler: ({ ctx }) => {
        return listFiscalPeriods(ctx.sqlite)
      }
    }),
    command({
      channel: 'acc:set-period-status',
      input: AccSetPeriodStatusInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        setFiscalPeriodStatus(
          ctx.sqlite,
          session.userId,
          session.role,
          parsed.periodId,
          parsed.nextStatus,
          parsed.reason
        )
      }
    }),
    command({
      channel: 'acc:reverse-journal',
      input: AccReverseJournalInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return reverseJournalEntryHardened(
          ctx.sqlite,
          session.userId,
          session.role,
          parsed.entryId,
          parsed.entryDate,
          parsed.reason
        )
      }
    }),
    query({
      channel: 'acc:list-cash-boxes',
      handler: ({ ctx }) => {
        return listCashBoxes(ctx.sqlite)
      }
    }),
    command({
      channel: 'acc:create-voucher',
      input: AccCreateVoucherInputSchema,
      handler: ({ ctx, session, input }) => {
        return createVoucher(
          ctx.sqlite,
          session.userId,
          session.role,
          input as unknown as Parameters<typeof createVoucher>[3]
        )
      }
    }),
    command({
      channel: 'acc:create-cheque',
      input: AccCreateChequeInputSchema,
      handler: ({ ctx, session, input }) => {
        return createCheque(
          ctx.sqlite,
          session.userId,
          session.role,
          input as unknown as Parameters<typeof createCheque>[3]
        )
      }
    }),
    command({
      channel: 'acc:transition-cheque',
      input: AccTransitionChequeInputSchema,
      handler: ({ ctx, session, input }) => {
        transitionChequeStatus(
          ctx.sqlite,
          session.userId,
          session.role,
          input as unknown as Parameters<typeof transitionChequeStatus>[3]
        )
      }
    }),
    command({
      channel: 'acc:tax-summary',
      input: AccTaxSummaryInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getPeriodTaxSummary(ctx.sqlite, parsed.fromDate, parsed.toDate)
      }
    }),
    command({
      channel: 'acc:register-asset',
      input: AccRegisterAssetInputSchema,
      handler: ({ ctx, session, input }) => {
        return registerFixedAsset(
          ctx.sqlite,
          session.userId,
          session.role,
          input as unknown as Parameters<typeof registerFixedAsset>[3]
        )
      }
    }),
    command({
      channel: 'acc:run-depreciation',
      input: AccRunDepreciationInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return runMonthlyDepreciation(ctx.sqlite, session.userId, session.role, parsed.entryDate)
      }
    }),
    command({
      channel: 'acc:close-checklist',
      input: AccCloseChecklistInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getMonthEndCloseChecklist(ctx.sqlite, parsed.periodId)
      }
    }),
    command({
      channel: 'acc:lock-period',
      input: AccLockPeriodInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        lockPeriodWithChecklist(ctx.sqlite, session.userId, session.role, parsed.periodId)
      }
    }),
    command({
      channel: 'acc:year-end-close',
      input: AccYearEndCloseInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return runYearEndClose(ctx.sqlite, session.userId, session.role, parsed.yearCode)
      }
    }),
    command({
      channel: 'acc:full-trial-balance',
      input: AccFullTrialBalanceInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getFullTrialBalance(ctx.sqlite, parsed.fromDate, parsed.toDate)
      }
    }),
    command({
      channel: 'acc:income-statement',
      input: AccIncomeStatementInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getIncomeStatement(ctx.sqlite, parsed.fromDate, parsed.toDate, parsed.opts)
      }
    }),
    command({
      channel: 'acc:balance-sheet',
      input: AccBalanceSheetInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getBalanceSheet(ctx.sqlite, parsed.asOfDate)
      }
    }),
    query({
      channel: 'acc:integrity-check',
      handler: ({ ctx }) => {
        return runAccountingIntegrityCheck(ctx.sqlite)
      }
    }),
    query({
      channel: 'acc:controls-report',
      handler: ({ ctx }) => {
        return getAccountingControlsReport(ctx.sqlite)
      }
    }),
    command({
      channel: 'acc:export-statements-pdf',
      input: AccExportStatementsPdfInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          title: 'حفظ القوائم المالية (PDF)',
          defaultPath: `financial-statements-${parsed.toDate}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportFinancialStatementsPdf(ctx.sqlite, parsed.fromDate, parsed.toDate, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'accounting:list-accounts',
      handler: ({ ctx }) => {
        return listAccounts(ctx.sqlite)
      }
    }),
    query({
      channel: 'accounting:list-invoices',
      handler: ({ ctx }) => {
        return listInvoices(ctx.sqlite)
      }
    }),
    command({
      channel: 'accounting:create-invoice',
      input: CreateInvoiceSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createAndIssueInvoice(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'accounting:record-payment',
      input: RecordInvoicePaymentSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordInvoicePayment(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'accounting:reverse-invoice',
      input: AccountingReverseInvoiceInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return reverseInvoice(ctx.sqlite, session.userId, parsed.invoiceId)
      }
    }),
    command({
      channel: 'accounting:print-invoice',
      input: AccountingPrintInvoiceInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const inv = listInvoices(ctx.sqlite).find((i) => i.id === parsed.invoiceId)
        if (!inv) throw new Error('الفاتورة غير موجودة')
        const win = ctx.getMainWindow()
        const saveRes = await saveDialog(ctx, win, {
          title: 'حفظ الفاتورة PDF',
          defaultPath: `${inv.invoiceNumber}.pdf`,
          filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
        })
        if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
        // إعداد: إجمالي السطر يشمل توزيع خصم الفاتورة والإضافات (افتراضي: نعم)
        const lineMode = (
          ctx.sqlite
            .prepare(`SELECT value FROM app_settings WHERE key = 'invoice_line_total_mode'`)
            .get() as { value: string } | undefined
        )?.value
        await printInvoiceToPdf(inv, saveRes.filePath, getCompanyBranding(ctx.sqlite), {
          lineTotalsIncludeAdjustments: lineMode !== 'gross'
        })
        return { canceled: false, filePath: saveRes.filePath }
      }
    }),
    query({
      channel: 'accounting:list-credit-notes',
      handler: ({ ctx }) => listCreditNotes(ctx.sqlite)
    }),
    command({
      channel: 'accounting:create-credit-note',
      input: AccountingCreateCreditNoteInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createCreditNote(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'accounting:print-credit-note',
      input: AccountingPrintCreditNoteInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const note = listCreditNotes(ctx.sqlite).find((row) => row.id === parsed.creditNoteId)
        if (!note) throw new Error('إشعار الدائن غير موجود')
        const win = ctx.getMainWindow()
        const saveRes = await saveDialog(ctx, win, {
          title: 'حفظ إشعار الدائن PDF',
          defaultPath: `${note.noteNumber}.pdf`,
          filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
        })
        if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
        await printCreditNoteToPdf(note, saveRes.filePath, getCompanyBranding(ctx.sqlite))
        return { canceled: false, filePath: saveRes.filePath }
      }
    }),
    query({
      channel: 'accounting:list-journals',
      handler: ({ ctx }) => {
        return listJournalEntries(ctx.sqlite)
      }
    }),
    command({
      channel: 'accounting:list-journal-lines',
      input: AccountingListJournalLinesInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listJournalEntryLines(ctx.sqlite, parsed.journalEntryId)
      }
    }),
    command({
      channel: 'accounting:create-manual-journal',
      input: CreateManualJournalSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createManualJournal(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'accounting:get-ledger',
      input: AccountingGetLedgerInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getAccountLedger(ctx.sqlite, parsed.accountId)
      }
    }),
    query({
      channel: 'accounting:trial-balance',
      handler: ({ ctx }) => {
        return getTrialBalance(ctx.sqlite)
      }
    }),
    query({
      channel: 'accounting:summary',
      handler: ({ ctx }) => {
        return getAccountingSummary(ctx.sqlite)
      }
    }),
    // ---- التدفقات النقدية ----
    command({
      channel: 'acc:cash-flow',
      input: AccCashFlowInput,
      handler: ({ ctx, input }) => getCashFlowStatement(ctx.sqlite, input.fromDate, input.toDate)
    }),
    // ---- دفتر الأستاذ الكامل ----
    command({
      channel: 'acc:general-ledger',
      input: AccGeneralLedgerInput,
      handler: ({ ctx, input }) =>
        getGeneralLedger(ctx.sqlite, input.fromDate, input.toDate, input.opts)
    }),
    // ---- مراكز التكلفة ----
    query({
      channel: 'acc:cost-centers',
      handler: ({ ctx }) => listCostCenters(ctx.sqlite)
    }),
    command({
      channel: 'acc:save-cost-center',
      input: AccCostCenterSaveInput,
      handler: ({ ctx, session, input }) =>
        saveCostCenter(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'acc:archive-cost-center',
      input: AccCostCenterIdInput,
      handler: ({ ctx, session, input }) =>
        archiveCostCenter(ctx.sqlite, session.userId, session.role, input.id)
    }),
    command({
      channel: 'acc:cost-center-report',
      input: AccCostCenterPeriodInput,
      handler: ({ ctx, input }) => getCostCenterReport(ctx.sqlite, input.fromDate, input.toDate)
    }),
    command({
      channel: 'acc:cost-center-lines',
      input: AccCostCenterLinesInput,
      handler: ({ ctx, input }) =>
        getCostCenterLines(ctx.sqlite, input.code, input.fromDate, input.toDate)
    }),
    // ---- المطابقة البنكية ----
    query({
      channel: 'acc:bank-pick-statement',
      handler: async ({ ctx }) => {
        const win = ctx.getMainWindow()
        const picked = await dialog.showOpenDialog(win ?? undefined!, {
          title: 'اختر كشف حساب البنك',
          filters: [{ name: 'كشف حساب', extensions: ['csv', 'xlsx', 'xlsm'] }],
          properties: ['openFile']
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        const filePath = picked.filePaths[0]
        const parsed = await parseBankStatementFile(filePath)
        return {
          filePath,
          fileName: filePath.split(/[\\/]/).pop() ?? '',
          rows: parsed.rows,
          skipped: parsed.skipped
        }
      }
    }),
    command({
      channel: 'acc:bank-import-statement',
      input: AccBankImportInput,
      handler: ({ ctx, session, input }) =>
        importBankStatement(ctx.sqlite, session.userId, session.role, input)
    }),
    query({
      channel: 'acc:bank-list-reconciliations',
      handler: ({ ctx }) => listReconciliations(ctx.sqlite)
    }),
    command({
      channel: 'acc:bank-reconciliation-detail',
      input: AccBankDetailInput,
      handler: ({ ctx, input }) => ({
        summary: getReconciliationSummary(ctx.sqlite, input.reconciliationId),
        lines: listReconciliationLines(ctx.sqlite, input.reconciliationId),
        candidates: listBookCandidates(ctx.sqlite, input.reconciliationId)
      })
    }),
    command({
      channel: 'acc:bank-auto-match',
      input: AccBankDetailInput,
      handler: ({ ctx, input }) => autoMatchReconciliation(ctx.sqlite, input.reconciliationId)
    }),
    command({
      channel: 'acc:bank-match-line',
      input: AccBankMatchInput,
      handler: ({ ctx, session, input }) => {
        matchStatementLine(ctx.sqlite, session.userId, session.role, input.lineId, input.journalEntryId)
      }
    }),
    command({
      channel: 'acc:bank-unmatch-line',
      input: AccBankLineInput,
      handler: ({ ctx, session, input }) => {
        unmatchStatementLine(ctx.sqlite, session.userId, session.role, input.lineId)
      }
    }),
    command({
      channel: 'acc:bank-post-adjustment',
      input: AccBankAdjustmentInput,
      handler: ({ ctx, session, input }) =>
        postReconciliationAdjustment(ctx.sqlite, session.userId, session.role, input)
    }),
  ]
}
