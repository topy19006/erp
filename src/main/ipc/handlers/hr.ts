import { dialog } from 'electron'
import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'

import { z } from 'zod'
import {
  BatchSaveDailyAttendanceSchema,
  DeleteEmployeeShiftSchema,
  DeleteHolidaySchema,
  ExportHrMonthSchema,
  GeneratePayrollSchema,
  GratuityPreviewSchema,
  LeaveAccrualSchema,
  LeaveCarryoverSchema,
  LeaveLedgerQuerySchema,
  PrintEmploymentContractSchema,
  PrintPaySlipSchema,
  SaveEmployeeSchema,
  SaveEmployeeShiftSchema,
  SaveEndOfServiceSchema,
  SaveHolidaySchema,
  SaveHrAdjustmentSchema,
  SaveHrDeviceSchema,
  HrDeviceIdSchema,
  HrDeviceSyncSchema,
  HrImportAttendanceFileSchema,
  HrDeviceUserQuerySchema,
  HrMapDeviceUserSchema,
  HrAutoMapSchema,
  HrPunchQuerySchema,
  HrProposeSchema,
  HrApplyAttendanceSchema,
  HrApplyProposalSchema,
  HrAdmsPortSchema
} from '@shared/contracts'
import { cancelLoan, createBonusPenalty, createLeaveRequest, createLoan, decideLeaveRequest, deleteBonusPenalty, disbursePayrollRun, getHrAnalytics, listBonusesPenalties, listLeaveRequests, listLoans, listShifts, markAllActivePresent, reversePayrollRun, saveShift } from '@main/modules/hr/hrV2'
import { generatePayrollRun, getMonthlyAttendanceMatrixData, getMonthlyAttendanceSummary, getPaySlipData, listDailyAttendance, listEmployees, listHrAdjustments, listPayrollRuns, saveDailyAttendanceBatch, saveEmployee, saveHrAdjustment, softDeleteEmployee } from '@main/modules/hr/service'
import {
  exportEmploymentContractToPdf,
  exportHrAttendanceToExcel,
  exportHrAttendanceToPdf,
  exportHrPayrollToExcel,
  exportHrPayrollToPdf,
  exportPaySlipToPdf
} from '@main/services/hrExport'
import { deleteEmployeeShift, listEmployeeShifts, saveEmployeeShift } from '@main/modules/hr/shifts'
import { deleteHoliday, listHolidays, saveHoliday } from '@main/modules/hr/holidays'
import { applyYearEndCarryover, listLeaveLedger, runLeaveAccrual } from '@main/modules/hr/leave'
import { previewGratuity, saveEndOfService } from '@main/modules/hr/gratuityService'
import { listHrAlerts } from '@main/modules/hr/hrAlerts'
import {
  autoMapDeviceUsersByName,
  deleteDevice,
  listDevices,
  listDeviceUsers,
  listPunches,
  mapDeviceUser,
  saveDevice
} from '@main/modules/hr/devices/store'
import { importAttendanceFromPath, syncDevice } from '@main/modules/hr/devices/sync'
import { applyDeviceAttendance, applyProposal, proposeAttendance } from '@main/modules/hr/devices/apply'
import {
  getAdmsState,
  startAdmsServer,
  stopAdmsServer,
  testPort
} from '@main/modules/hr/devices/admsServer'
import { ZkLanAdapter } from '@main/modules/hr/devices/zkAdapter'
import { canViewCostAndProfit } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { saveDialog } from '@main/services/saveFile'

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
        const res = await saveDialog(ctx, win, {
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
        const res = await saveDialog(ctx, win, {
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
        const res = await saveDialog(ctx, win, {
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
    command({
      channel: 'hr:list-employee-shifts',
      input: z.object({ employeeId: z.number().int().positive().optional() }),
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listEmployeeShifts(ctx.sqlite, input.employeeId)
    }),
    command({
      channel: 'hr:save-employee-shift',
      input: SaveEmployeeShiftSchema,
      handler: ({ ctx, session, input }) => saveEmployeeShift(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'hr:delete-employee-shift',
      input: DeleteEmployeeShiftSchema,
      handler: ({ ctx, session, input }) => {
        deleteEmployeeShift(ctx.sqlite, session.userId, input.id)
      }
    }),
    query({
      channel: 'hr:list-holidays',
      handler: ({ ctx }) => listHolidays(ctx.sqlite)
    }),
    command({
      channel: 'hr:save-holiday',
      input: SaveHolidaySchema,
      handler: ({ ctx, session, input }) => saveHoliday(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'hr:delete-holiday',
      input: DeleteHolidaySchema,
      handler: ({ ctx, session, input }) => {
        deleteHoliday(ctx.sqlite, session.userId, input.id)
      }
    }),
    command({
      channel: 'hr:run-leave-accrual',
      input: LeaveAccrualSchema,
      handler: ({ ctx, session, input }) =>
        runLeaveAccrual(ctx.sqlite, { throughMonth: input.throughMonth, actorUserId: session.userId })
    }),
    command({
      channel: 'hr:apply-leave-carryover',
      input: LeaveCarryoverSchema,
      handler: ({ ctx, session, input }) =>
        applyYearEndCarryover(ctx.sqlite, { year: input.year, actorUserId: session.userId })
    }),
    command({
      channel: 'hr:list-leave-ledger',
      input: LeaveLedgerQuerySchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listLeaveLedger(ctx.sqlite, input.employeeId)
    }),
    command({
      channel: 'hr:preview-gratuity',
      input: GratuityPreviewSchema,
      handler: ({ ctx, input }) => previewGratuity(ctx.sqlite, input)
    }),
    command({
      channel: 'hr:save-end-of-service',
      input: SaveEndOfServiceSchema,
      handler: ({ ctx, session, input }) => saveEndOfService(ctx.sqlite, session.userId, input)
    }),
    query({
      channel: 'hr:list-alerts',
      handler: ({ ctx }) => listHrAlerts(ctx.sqlite, new Date().toISOString().slice(0, 10))
    }),
    command({
      channel: 'hr:print-employment-contract',
      input: PrintEmploymentContractSchema,
      handler: async ({ ctx, session, input }) => {
        const row = ctx.sqlite
          .prepare(
            `SELECT e.code, e.full_name AS fullName, e.national_id AS nationalId, e.phone,
                    e.department, e.job_title AS jobTitle, e.contract_number AS contractNumber,
                    e.contract_type AS contractType, e.contract_start AS contractStart,
                    e.contract_end AS contractEnd, e.probation_days AS probationDays,
                    e.hire_date AS hireDate, e.pay_type AS payType,
                    e.base_salary_or_rate_int AS baseInt, e.fixed_allowance_int AS allowanceInt,
                    COALESCE(s.name, def.name, '') AS shiftName,
                    COALESCE(s.start_time, def.start_time, '') AS shiftStart,
                    COALESCE(s.end_time, def.end_time, '') AS shiftEnd
             FROM employees e
             LEFT JOIN hr_shifts s ON s.id = e.shift_id
             LEFT JOIN hr_shifts def ON def.is_default = 1
             WHERE e.id = ? AND e.deleted_at IS NULL`
          )
          .get(input.employeeId) as
          | {
              code: string
              fullName: string
              nationalId: string
              phone: string
              department: string
              jobTitle: string
              contractNumber: string
              contractType: 'permanent' | 'fixed' | 'temporary'
              contractStart: string
              contractEnd: string
              probationDays: number
              hireDate: string
              payType: 'monthly' | 'hourly' | 'piecework'
              baseInt: number
              allowanceInt: number
              shiftName: string
              shiftStart: string
              shiftEnd: string
            }
          | undefined
        if (!row) throw new Error('الموظف غير موجود')

        const leaveRow = ctx.sqlite
          .prepare(`SELECT value FROM app_settings WHERE key = 'hr_annual_leave_days'`)
          .get() as { value: string } | undefined
        const annualLeaveDays = Number(leaveRow?.value) > 0 ? Number(leaveRow?.value) : 21
        const showSalary = canViewCostAndProfit(session.role)

        const win = ctx.getMainWindow()
        const res = await saveDialog(ctx, win, {
          defaultPath: `contract-${row.code}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }
        await exportEmploymentContractToPdf(
          ctx.sqlite,
          {
            employeeCode: row.code,
            employeeName: row.fullName,
            nationalId: row.nationalId,
            phone: row.phone,
            department: row.department as never,
            jobTitle: row.jobTitle,
            contractNumber: row.contractNumber,
            contractType: row.contractType ?? 'permanent',
            contractStart: row.contractStart,
            contractEnd: row.contractEnd,
            probationDays: row.probationDays,
            hireDate: row.hireDate,
            payType: row.payType,
            baseSalaryOrRateEgp: showSalary ? fromMoneyInt(row.baseInt).toNumber() : null,
            fixedAllowanceEgp: showSalary ? fromMoneyInt(row.allowanceInt).toNumber() : null,
            shiftName: row.shiftName,
            shiftStart: row.shiftStart,
            shiftEnd: row.shiftEnd,
            annualLeaveDays
          },
          res.filePath
        )
        return { canceled: false, filePath: res.filePath }
      }
    }),
    query({
      channel: 'hr:list-devices',
      handler: ({ ctx }) => listDevices(ctx.sqlite)
    }),
    command({
      channel: 'hr:save-device',
      input: SaveHrDeviceSchema,
      handler: ({ ctx, session, input }) => saveDevice(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'hr:delete-device',
      input: HrDeviceIdSchema,
      handler: ({ ctx, session, input }) => {
        deleteDevice(ctx.sqlite, session.userId, input.id)
      }
    }),
    command({
      channel: 'hr:test-device',
      input: HrDeviceIdSchema,
      handler: async ({ ctx, input }) => {
        const config = ctx.sqlite
          .prepare(
            `SELECT id, name, kind, ip, port, comm_password AS commPassword, serial_no AS serialNo
             FROM hr_devices WHERE id = ?`
          )
          .get(input.id) as
          | {
              id: number
              name: string
              kind: 'lan' | 'file' | 'adms'
              ip: string
              port: number
              commPassword: string
              serialNo: string
            }
          | undefined
        if (!config) throw new Error('الجهاز غير موجود')
        const adapter = new ZkLanAdapter(config)
        try {
          return await adapter.testConnection()
        } finally {
          await adapter.close()
        }
      }
    }),
    command({
      channel: 'hr:sync-device',
      input: HrDeviceSyncSchema,
      handler: ({ ctx, session, input }) => syncDevice(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'hr:import-attendance-file',
      input: HrImportAttendanceFileSchema,
      emptyInputIsValid: true,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'اختار ملف الحضور من الفلاشة',
          properties: ['openFile'],
          filters: [
            { name: 'ملفات الحضور', extensions: ['txt', 'csv', 'dat', 'log'] },
            { name: 'كل الملفات', extensions: ['*'] }
          ]
        })
        if (res.canceled || res.filePaths.length === 0) return { canceled: true }
        const result = await importAttendanceFromPath(ctx.sqlite, session.userId, {
          deviceId: input.deviceId ?? null,
          filePath: res.filePaths[0]!
        })
        return { canceled: false, filePath: res.filePaths[0]!, ...result }
      }
    }),
    command({
      channel: 'hr:list-device-users',
      input: HrDeviceUserQuerySchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listDeviceUsers(ctx.sqlite, input.deviceId)
    }),
    command({
      channel: 'hr:map-device-user',
      input: HrMapDeviceUserSchema,
      handler: ({ ctx, session, input }) => {
        mapDeviceUser(ctx.sqlite, session.userId, input)
      }
    }),
    command({
      channel: 'hr:auto-map-device-users',
      input: HrAutoMapSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, session, input }) => ({
        mapped: autoMapDeviceUsersByName(ctx.sqlite, session.userId, input.deviceId)
      })
    }),
    command({
      channel: 'hr:list-punches',
      input: HrPunchQuerySchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listPunches(ctx.sqlite, input)
    }),
    command({
      channel: 'hr:propose-attendance',
      input: HrProposeSchema,
      handler: ({ ctx, input }) => proposeAttendance(ctx.sqlite, input)
    }),
    command({
      channel: 'hr:apply-device-attendance',
      input: HrApplyAttendanceSchema,
      handler: ({ ctx, session, input }) => applyDeviceAttendance(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'hr:apply-attendance-proposal',
      input: HrApplyProposalSchema,
      handler: ({ ctx, session, input }) => applyProposal(ctx.sqlite, session.userId, input)
    }),
    query({
      channel: 'hr:adms-status',
      handler: () => getAdmsState()
    }),
    command({
      channel: 'hr:start-adms',
      input: HrAdmsPortSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const row = ctx.sqlite
          .prepare(`SELECT value FROM app_settings WHERE key = 'hr_attendance_push_port'`)
          .get() as { value: string } | undefined
        const configured = Number(row?.value)
        const port = input.port ?? (Number.isFinite(configured) && configured > 0 ? configured : 8081)
        return startAdmsServer(ctx.sqlite, port)
      }
    }),
    command({
      channel: 'hr:stop-adms',
      input: z.object({}).optional(),
      emptyInputIsValid: true,
      handler: async () => {
        await stopAdmsServer()
      }
    }),
    command({
      channel: 'hr:test-adms-port',
      input: HrAdmsPortSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const row = ctx.sqlite
          .prepare(`SELECT value FROM app_settings WHERE key = 'hr_attendance_push_port'`)
          .get() as { value: string } | undefined
        const configured = Number(row?.value)
        const port = input.port ?? (Number.isFinite(configured) && configured > 0 ? configured : 8081)
        return testPort(port)
      }
    }),
  ]
}
