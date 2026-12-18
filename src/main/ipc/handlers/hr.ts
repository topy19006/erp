import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import { z } from 'zod'
import { BatchSaveDailyAttendanceSchema, ExportHrMonthSchema, GeneratePayrollSchema, PrintPaySlipSchema, SaveEmployeeSchema, SaveHrAdjustmentSchema } from '@shared/contracts'
import { cancelLoan, createBonusPenalty, createLeaveRequest, createLoan, decideLeaveRequest, deleteBonusPenalty, disbursePayrollRun, getHrAnalytics, listBonusesPenalties, listLeaveRequests, listLoans, listShifts, markAllActivePresent, reversePayrollRun, saveShift } from '@main/modules/hr/hrV2'
import { generatePayrollRun, getMonthlyAttendanceMatrixData, getMonthlyAttendanceSummary, getPaySlipData, listDailyAttendance, listEmployees, listHrAdjustments, listPayrollRuns, saveDailyAttendanceBatch, saveEmployee, saveHrAdjustment, softDeleteEmployee } from '@main/modules/hr/service'
import { exportHrAttendanceToExcel, exportHrAttendanceToPdf, exportHrPayrollToExcel, exportHrPayrollToPdf, exportPaySlipToPdf } from '@main/services/hrExport'

/** مخطط تحقق لأمر HrDeleteEmployeeInput */
const HrDeleteEmployeeInput = z.object({ id: z.number().int().positive() })

/** مخطط تحقق لأمر HrListPayrollInput */
const HrListPayrollInput = z.string().regex(/^\d{4}-\d{2}$/).optional()

/** مخطط تحقق لأمر HrListAdjustmentsInput */
const HrListAdjustmentsInput = z.string().regex(/^\d{4}-\d{2}$/)

/** مخطط تحقق لأمر HrListDailyAttendanceInput */
const HrListDailyAttendanceInput = z.object({ workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

/** مخطط تحقق لأمر HrMonthlyAttendanceSummaryInput */
const HrMonthlyAttendanceSummaryInput = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) })

/** مخطط تحقق لأمر HrSaveShiftInput */
const HrSaveShiftInput =   z
  .object({
  id: z.number().int().positive().optional(),
  name: z.string().min(1),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  graceMinutes: z.number().int().min(0),
  lateDeductionPerMinEgp: z.number().min(0),
  isDefault: z.boolean().optional()
  })

/** مخطط تحقق لأمر HrListLoansInput */
const HrListLoansInput = z.object({ employeeId: z.number().int().positive().optional() })

/** مخطط تحقق لأمر HrCreateLoanInput */
const HrCreateLoanInput =   z
  .object({
  employeeId: z.number().int().positive(),
  amountEgp: z.number().positive(),
  installmentCount: z.number().int().min(1).max(36),
  startMonth: z.string().regex(/^\d{4}-\d{2}$/),
  cashBoxId: z.number().int().positive().nullable().optional(),
  entryDate: z.string().optional(),
  notes: z.string().optional()
  })

/** مخطط تحقق لأمر HrCancelLoanInput */
const HrCancelLoanInput =   z
  .object({ loanId: z.number().int().positive(), reason: z.string().default('') })

/** مخطط تحقق لأمر HrListLeaveRequestsInput */
const HrListLeaveRequestsInput = z.object({ employeeId: z.number().int().positive().optional() })

/** مخطط تحقق لأمر HrCreateLeaveRequestInput */
const HrCreateLeaveRequestInput =   z
  .object({
  employeeId: z.number().int().positive(),
  leaveType: z.enum(['annual', 'sick', 'unpaid', 'emergency']),
  fromDate: z.string(),
  toDate: z.string(),
  daysCount: z.number().int().positive(),
  reason: z.string().optional()
  })

/** مخطط تحقق لأمر HrDecideLeaveRequestInput */
const HrDecideLeaveRequestInput =   z
  .object({
  requestId: z.number().int().positive(),
  decision: z.enum(['approved', 'rejected'])
  })

/** مخطط تحقق لأمر HrListBonusesPenaltiesInput */
const HrListBonusesPenaltiesInput = z.object({ month: z.string().optional() })

/** مخطط تحقق لأمر HrCreateBonusPenaltyInput */
const HrCreateBonusPenaltyInput =   z
  .object({
  employeeId: z.number().int().positive(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  entryType: z.enum(['bonus', 'penalty']),
  amountEgp: z.number().positive(),
  reason: z.string().min(1)
  })

/** مخطط تحقق لأمر HrDeleteBonusPenaltyInput */
const HrDeleteBonusPenaltyInput = z.object({ id: z.number().int().positive() })

/** مخطط تحقق لأمر HrMarkAllPresentInput */
const HrMarkAllPresentInput = z.object({ workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

/** مخطط تحقق لأمر HrDisbursePayrollInput */
const HrDisbursePayrollInput =   z
  .object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  cashBoxId: z.number().int().positive(),
  entryDate: z.string(),
  employeeIds: z.array(z.number().int().positive()).optional()
  })

/** مخطط تحقق لأمر HrReversePayrollInput */
const HrReversePayrollInput =   z
  .object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  reason: z.string().min(1)
  })

/** مخطط تحقق لأمر HrAnalyticsInput */
const HrAnalyticsInput = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) })

/** أوامر hr. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function hrHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'hr:list-employees',
      handler: ({ ctx, session }) => {
        return listEmployees(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'hr:save-employee',
      input: SaveEmployeeSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveEmployee(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:delete-employee',
      input: HrDeleteEmployeeInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        softDeleteEmployee(ctx.sqlite, session.userId, parsed.id)
      }
    }),
    command({
      channel: 'hr:list-payroll',
      input: HrListPayrollInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listPayrollRuns(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:generate-payroll',
      input: GeneratePayrollSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return generatePayrollRun(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:list-adjustments',
      input: HrListAdjustmentsInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listHrAdjustments(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:save-adjustment',
      input: SaveHrAdjustmentSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveHrAdjustment(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:list-daily-attendance',
      input: HrListDailyAttendanceInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listDailyAttendance(ctx.sqlite, session.role, parsed.workDate)
      }
    }),
    command({
      channel: 'hr:save-daily-attendance-batch',
      input: BatchSaveDailyAttendanceSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveDailyAttendanceBatch(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:monthly-attendance-summary',
      input: HrMonthlyAttendanceSummaryInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getMonthlyAttendanceSummary(ctx.sqlite, session.role, parsed.month)
      }
    }),
    command({
      channel: 'hr:export-attendance',
      input: ExportHrMonthSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
        const res = await dialog.showSaveDialog(win!, {
          defaultPath: `attendance-${parsed.month}.${ext}`,
          filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        if (parsed.format === 'excel') {
          const matrix = getMonthlyAttendanceMatrixData(ctx.sqlite, session.role, parsed.month)
          await exportHrAttendanceToExcel(matrix, res.filePath)
        } else {
          const summary = getMonthlyAttendanceSummary(ctx.sqlite, session.role, parsed.month)
          await exportHrAttendanceToPdf(summary, parsed.month, res.filePath)
        }
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'hr:export-payroll',
      input: ExportHrMonthSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const rows = listPayrollRuns(ctx.sqlite, session.role, parsed.month)
        const win = ctx.getMainWindow()
        const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
        const res = await dialog.showSaveDialog(win!, {
          defaultPath: `payroll-${parsed.month}.${ext}`,
          filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        if (parsed.format === 'excel') {
          await exportHrPayrollToExcel(rows, parsed.month, res.filePath)
        } else {
          await exportHrPayrollToPdf(rows, parsed.month, res.filePath)
        }
        return { canceled: false, filePath: res.filePath }
      }
    }),
    command({
      channel: 'hr:print-payslip',
      input: PrintPaySlipSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const slip = getPaySlipData(ctx.sqlite, session.role, parsed.month, parsed.employeeId)
        const win = ctx.getMainWindow()
        const res = await dialog.showSaveDialog(win!, {
          defaultPath: `payslip-${slip.employeeCode}-${parsed.month}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportPaySlipToPdf(slip, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'hr:list-shifts',
      handler: ({ ctx }) => {
        return listShifts(ctx.sqlite)
      }
    }),
    command({
      channel: 'hr:save-shift',
      input: HrSaveShiftInput,
      handler: ({ ctx, session, input }) => {
        if (!['admin', 'manager', 'accountant'].includes(session.role)) {
          throw new Error('غير مصرح بإدارة الورديات')
        }
        const parsed = input
        return saveShift(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'hr:list-loans',
      input: HrListLoansInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listLoans(ctx.sqlite, parsed.employeeId)
      }
    }),
    command({
      channel: 'hr:create-loan',
      input: HrCreateLoanInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createLoan(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:cancel-loan',
      input: HrCancelLoanInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        cancelLoan(ctx.sqlite, session.userId, session.role, parsed.loanId, parsed.reason)
      }
    }),
    command({
      channel: 'hr:list-leave-requests',
      input: HrListLeaveRequestsInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listLeaveRequests(ctx.sqlite, parsed.employeeId)
      }
    }),
    command({
      channel: 'hr:create-leave-request',
      input: HrCreateLeaveRequestInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createLeaveRequest(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'hr:decide-leave-request',
      input: HrDecideLeaveRequestInput,
      handler: ({ ctx, session, input }) => {
        if (!['admin', 'manager'].includes(session.role)) {
          throw new Error('اعتماد أو رفض الإجازات متاح للمدير فقط')
        }
        const parsed = input
        return decideLeaveRequest(ctx.sqlite, session.userId, parsed.requestId, parsed.decision)
      }
    }),
    command({
      channel: 'hr:list-bonuses-penalties',
      input: HrListBonusesPenaltiesInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return listBonusesPenalties(ctx.sqlite, parsed.month)
      }
    }),
    command({
      channel: 'hr:create-bonus-penalty',
      input: HrCreateBonusPenaltyInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return createBonusPenalty(ctx.sqlite, session.userId, parsed)
      }
    }),
    command({
      channel: 'hr:delete-bonus-penalty',
      input: HrDeleteBonusPenaltyInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        deleteBonusPenalty(ctx.sqlite, session.userId, parsed.id)
      }
    }),
    command({
      channel: 'hr:mark-all-present',
      input: HrMarkAllPresentInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return markAllActivePresent(ctx.sqlite, session.userId, parsed.workDate)
      }
    }),
    command({
      channel: 'hr:disburse-payroll',
      input: HrDisbursePayrollInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return disbursePayrollRun(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'hr:reverse-payroll',
      input: HrReversePayrollInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        reversePayrollRun(ctx.sqlite, session.userId, session.role, parsed.month, parsed.reason)
      }
    }),
    command({
      channel: 'hr:analytics',
      input: HrAnalyticsInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getHrAnalytics(ctx.sqlite, session.role, parsed.month)
      }
    }),
  ]
}
