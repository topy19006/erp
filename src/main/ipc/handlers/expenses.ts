import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'

import { z } from 'zod'
import { CreateExpenseSchema } from '@shared/contracts'
import { amortizeAccrualMonth } from '@main/modules/accounting/accAssetsTax'
import { createExpenseV2, getExpenseAnalytics, listExpensesV2, reverseExpenseV2 } from '@main/modules/expenses/service'
import { exportExpensesFile, generateMonthlyRecurringExpenses, getExpenseMoMComparison, listExpenseAccruals, listRecurringExpenses, saveRecurringExpense } from '@main/modules/expenses/advanced'
import { createExpense, listExpenses, softDeleteExpense } from '@main/modules/expenses/service'
import { ExpensesCreateV2InputSchema } from '../schemas/legacy'
import { saveDialog } from '@main/services/saveFile'

/** مخطط تحقق لأمر ExpensesListV2Input */
const ExpensesListV2Input =   z
  .object({
  month: z.string().optional(),
  department: z.string().optional(),
  category: z.string().optional()
  })

/** مخطط تحقق لأمر ExpensesReverseV2Input */
const ExpensesReverseV2Input = z.object({ expenseId: z.number().int().positive(), reason: z.string().min(1) })

/** مخطط تحقق لأمر ExpensesAnalyticsInput */
const ExpensesAnalyticsInput = z.object({ fromDate: z.string(), toDate: z.string() })

/** مخطط تحقق لأمر ExpensesSaveRecurringInput */
const ExpensesSaveRecurringInput =   z
  .object({
  title: z.string().min(1),
  category: z.enum(['rent', 'electricity', 'maintenance', 'transport', 'supplies', 'other']),
  amountEgp: z.number().positive(),
  vatTreatment: z.enum(['taxable', 'exempt', 'non_deductible']).optional(),
  department: z.string().optional(),
  paymentMethod: z.enum(['cash', 'bank']).optional()
  })

/** مخطط تحقق لأمر ExpensesGenerateRecurringInput */
const ExpensesGenerateRecurringInput = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) })

/** مخطط تحقق لأمر ExpensesMomComparisonInput */
const ExpensesMomComparisonInput = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) })

/** مخطط تحقق لأمر ExpensesAmortizeAccrualInput */
const ExpensesAmortizeAccrualInput =   z
  .object({
  accrualId: z.number().int().positive(),
  entryDate: z.string()
  })

/** مخطط تحقق لأمر ExpensesExportFileInput */
const ExpensesExportFileInput =   z
  .object({
  filters: z.object({
  month: z.string().optional(),
  department: z.string().optional(),
  category: z.string().optional()
  }),
  format: z.enum(['xlsx', 'pdf'])
  })

/** مخطط تحقق لأمر ExpensesListInput */
const ExpensesListInput = z.string().regex(/^\d{4}-\d{2}$/).optional()

/** مخطط تحقق لأمر ExpensesDeleteInput */
const ExpensesDeleteInput = z.object({ id: z.number().int().positive() })

/** أوامر expenses. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function expensesHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'expenses:list-v2',
      input: ExpensesListV2Input,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listExpensesV2(ctx.sqlite, parsed)
      }
    }),
    command({
      channel: 'expenses:create-v2',
      input: ExpensesCreateV2InputSchema,
      handler: ({ ctx, session, input }) => {
        return createExpenseV2(
          ctx.sqlite,
          session.userId,
          session.role,
          input as unknown as Parameters<typeof createExpenseV2>[3]
        )
      }
    }),
    command({
      channel: 'expenses:reverse-v2',
      input: ExpensesReverseV2Input,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        reverseExpenseV2(ctx.sqlite, session.userId, session.role, parsed.expenseId, parsed.reason)
      }
    }),
    command({
      channel: 'expenses:analytics',
      input: ExpensesAnalyticsInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getExpenseAnalytics(ctx.sqlite, parsed.fromDate, parsed.toDate)
      }
    }),
    query({
      channel: 'expenses:list-recurring',
      handler: ({ ctx }) => {
        return listRecurringExpenses(ctx.sqlite)
      }
    }),
    command({
      channel: 'expenses:save-recurring',
      input: ExpensesSaveRecurringInput,
      handler: ({ ctx, session, input }) => {
        if (!['admin', 'manager', 'accountant'].includes(session.role)) {
          throw new Error('غير مصرح بإدارة المصروفات المتكررة')
        }
        const parsed = input
        return saveRecurringExpense(ctx.sqlite, parsed)
      }
    }),
    command({
      channel: 'expenses:generate-recurring',
      input: ExpensesGenerateRecurringInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return generateMonthlyRecurringExpenses(ctx.sqlite, session.userId, session.role, parsed.month)
      }
    }),
    command({
      channel: 'expenses:mom-comparison',
      input: ExpensesMomComparisonInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getExpenseMoMComparison(ctx.sqlite, parsed.month)
      }
    }),
    query({
      channel: 'expenses:list-accruals',
      handler: ({ ctx }) => {
        return listExpenseAccruals(ctx.sqlite)
      }
    }),
    command({
      channel: 'expenses:amortize-accrual',
      input: ExpensesAmortizeAccrualInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return amortizeAccrualMonth(ctx.sqlite, session.userId, session.role, parsed.accrualId, parsed.entryDate)
      }
    }),
    command({
      channel: 'expenses:export-file',
      input: ExpensesExportFileInput,
      handler: async ({ ctx, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          title: 'تصدير المصروفات التشغيلية',
          defaultPath: `expenses-${parsed.filters.month || 'all'}.${parsed.format}`,
          filters: [
            parsed.format === 'xlsx'
              ? { name: 'Excel', extensions: ['xlsx'] }
              : { name: 'PDF', extensions: ['pdf'] }
          ]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportExpensesFile(ctx.sqlite, parsed.filters, parsed.format, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'expenses:list',
      input: ExpensesListInput,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listExpenses(ctx.sqlite, parsed)
      }
    }),
    command({
      channel: 'expenses:create',
      input: CreateExpenseSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createExpense(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'expenses:delete',
      input: ExpensesDeleteInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        softDeleteExpense(ctx.sqlite, session.userId, parsed.id)
      }
    }),
  ]
}
