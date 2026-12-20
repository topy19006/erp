import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { z } from 'zod'
import {
  Banknote,
  BarChart3,
  Calculator,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Fingerprint,
  Pencil,
  Printer,
  RotateCcw,
  Save,
  UserPlus,
  Users,
  Wallet
} from 'lucide-react'
import { HrAnalyticsTab } from './HrAnalyticsTab'
import { HrLeavesLoansTab } from './HrLeavesLoansTab'
import { DEPARTMENTS, type Department } from '@shared/constants'
import {
  PAY_TYPES,
  type AttendanceStatus,
  type EmployeeDto,
  type HrAdjustmentDto,
  type HrDailyAttendanceDto,
  type HrMonthlyAttendanceSummaryDto,
  type PayrollRunDto,
  type PayType
} from '@shared/contracts'
import { fromMoneyInt, sumScaled } from '@shared/money'
import { formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { HeroCard } from '@renderer/components/ui/System'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { DataTable } from '@renderer/components/ui/DataTable'
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  PageSkeleton
} from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { ConfirmDialog, Drawer, Modal, useUnsavedChangesGuard } from '@renderer/components/ui/Modal'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { TabGroups } from '@renderer/components/ui/TabGroups'
import { useToastStore } from '@renderer/components/ui/Toast'

/** شهور بأسماء عربية وأرقام لاتينية (نفس باقي الشاشة). */
const AR_MONTH = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' })

function monthOptions(current: string): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = []
  const base = new Date(`${current}-01T00:00:00`)
  const anchor = Number.isNaN(base.getTime()) ? new Date() : base
  for (let offset = 3; offset >= -18; offset -= 1) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth() - offset, 1)
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    out.push({ value, label: AR_MONTH.format(d) })
  }
  return out
}

type HrTab =
  | 'analytics'
  | 'employees'
  | 'daily'
  | 'attendance'
  | 'devices'
  | 'leaves_loans'
  | 'payroll'
type AdjDraft = { absentDays: string; advance: string; notes: string }
type DailyDraft = {
  status: AttendanceStatus
  checkIn: string
  checkOut: string
  lateMinutes: string
  overtimeHours: string
  deductionAmount: string
  notes: string
}
type PendingGuardAction =
  | { type: 'tab'; tab: HrTab }
  | { type: 'month'; month: string }
  | null

const ATTENDANCE_STATUSES: AttendanceStatus[] = ['present', 'late', 'absent', 'leave']

const employeeSchema = z.object({
  code: z.string().trim().min(1),
  fullName: z.string().trim().min(2),
  baseSalaryOrRate: z.number().min(0)
})

function initialDraft(row: HrAdjustmentDto): AdjDraft {
  return {
    absentDays: String(row.absentDays),
    advance:
      row.advanceAmountInt !== null
        ? fromMoneyInt(row.advanceAmountInt).toFixed(2)
        : '0',
    notes: row.notes
  }
}

function isDraftModified(row: HrAdjustmentDto, draft?: AdjDraft): boolean {
  if (!draft) return false
  const orig = initialDraft(row)
  return (
    draft.absentDays !== orig.absentDays ||
    draft.advance !== orig.advance ||
    draft.notes !== orig.notes
  )
}

function initialDailyDraft(row: HrDailyAttendanceDto): DailyDraft {
  return {
    status: row.status,
    checkIn: row.checkIn,
    checkOut: row.checkOut,
    lateMinutes: String(row.lateMinutes),
    overtimeHours: String(row.overtimeHours),
    deductionAmount:
      row.deductionAmountInt !== null
        ? fromMoneyInt(row.deductionAmountInt).toFixed(2)
        : '0',
    notes: row.notes
  }
}

export function HrPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const [tab, setTab] = useState<HrTab>('employees')
  const [month, setMonth] = useState(localIsoDate().slice(0, 7))
  const [workDate, setWorkDate] = useState(localIsoDate())
  const [deptFilter, setDeptFilter] = useState<Department | ''>('')

  const [empModal, setEmpModal] = useState(false)
  const [editingEmpId, setEditingEmpId] = useState<number | undefined>(undefined)
  const [profileEmp, setProfileEmp] = useState<EmployeeDto | null>(null)
  const [deleteId, setDeleteId] = useState<number | null>(null)

  const [adjEdits, setAdjEdits] = useState<Record<number, AdjDraft>>({})
  const [savingAll, setSavingAll] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingGuardAction>(null)

  const [dailyEdits, setDailyEdits] = useState<Record<number, DailyDraft>>({})
  const [savingDaily, setSavingDaily] = useState(false)

  const [code, setCode] = useState('')
  const [fullName, setFullName] = useState('')
  const [department, setDepartment] = useState<Department>('sewing_own')
  const [payType, setPayType] = useState<PayType>('monthly')
  const [rate, setRate] = useState('5000')
  const [phone, setPhone] = useState('')
  const [nationalId, setNationalId] = useState('')
  const [hireDate, setHireDate] = useState('')
  const [empStatus, setEmpStatus] = useState<'active' | 'on_leave' | 'terminated'>('active')
  const [shiftId, setShiftId] = useState<number>(0)
  const [fixedAllowance, setFixedAllowance] = useState('0')
  const [annualLeaveBalance, setAnnualLeaveBalance] = useState('21')
  const [jobTitle, setJobTitle] = useState('')
  const [contractNumber, setContractNumber] = useState('')
  const [contractType, setContractType] = useState<'permanent' | 'fixed' | 'temporary'>('permanent')
  const [contractStart, setContractStart] = useState('')
  const [contractEnd, setContractEnd] = useState('')
  const [probationDays, setProbationDays] = useState('0')
  const [residencyExpiry, setResidencyExpiry] = useState('')
  const [insuranceExpiry, setInsuranceExpiry] = useState('')
  const [leaveAccrualStart, setLeaveAccrualStart] = useState('')
  const [empNotes, setEmpNotes] = useState('')
  const [disburseBoxId, setDisburseBoxId] = useState<number>(0)
  const [empErrors, setEmpErrors] = useState<Record<string, string>>({})

  const empGuard = useUnsavedChangesGuard(
    editingEmpId === undefined && (code.trim() !== '' || fullName.trim() !== ''),
    (open) => {
      setEmpModal(open)
      if (!open) {
        setEmpErrors({})
        setEditingEmpId(undefined)
      }
    }
  )

  const employeesQuery = useQuery({
    queryKey: ['hr-employees'],
    queryFn: () => window.api.listEmployees()
  })

  const shiftsQuery = useQuery({
    queryKey: ['hr-shifts'],
    queryFn: () => window.api.listHrShifts()
  })

  const alertsQuery = useQuery({
    queryKey: ['hr-alerts'],
    queryFn: () => window.api.listHrAlerts()
  })

  const boxesQuery = useQuery({
    queryKey: ['acc-boxes'],
    queryFn: () => window.api.listCashBoxes()
  })

  const payrollQuery = useQuery({
    queryKey: ['hr-payroll', month],
    queryFn: () => window.api.listPayrollRuns(month)
  })

  const adjustmentsQuery = useQuery({
    queryKey: ['hr-adjustments', month],
    queryFn: () => window.api.listHrAdjustments(month)
  })

  const dailyQuery = useQuery({
    queryKey: ['hr-daily', workDate],
    queryFn: () => window.api.listDailyAttendance(workDate)
  })

  const monthlySummaryQuery = useQuery({
    queryKey: ['hr-monthly-summary', month],
    queryFn: () => window.api.getMonthlyAttendanceSummary(month)
  })

  // Clear local daily edits when workDate changes
  useEffect(() => {
    setDailyEdits({})
  }, [workDate])

  const dirtyRows = useMemo(() => {
    return (adjustmentsQuery.data ?? []).filter((row) =>
      isDraftModified(row, adjEdits[row.employeeId])
    )
  }, [adjustmentsQuery.data, adjEdits])

  const hasDirtyEdits = dirtyRows.length > 0

  useEffect(() => {
    if (!hasDirtyEdits) return
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [hasDirtyEdits])

  function openNewEmployee() {
    setEditingEmpId(undefined)
    setCode('')
    setFullName('')
    setDepartment('sewing_own')
    setPayType('monthly')
    setRate('5000')
    setJobTitle('')
    setContractNumber('')
    setContractType('permanent')
    setContractStart('')
    setContractEnd('')
    setProbationDays('0')
    setResidencyExpiry('')
    setInsuranceExpiry('')
    setLeaveAccrualStart('')
    setEmpErrors({})
    setEmpModal(true)
  }

  function openEditEmployee(emp: EmployeeDto) {
    setEditingEmpId(emp.id)
    setCode(emp.code)
    setFullName(emp.fullName)
    setDepartment(emp.department)
    setPayType(emp.payType)
    setRate(
      emp.baseSalaryOrRateInt !== null
        ? fromMoneyInt(emp.baseSalaryOrRateInt).toFixed(2)
        : '0'
    )
    setPhone(emp.phone ?? '')
    setNationalId(emp.nationalId ?? '')
    setHireDate(emp.hireDate ?? '')
    setEmpStatus(emp.status ?? 'active')
    setShiftId(emp.shiftId ?? 0)
    setFixedAllowance(
      emp.fixedAllowanceInt !== undefined && emp.fixedAllowanceInt !== null
        ? fromMoneyInt(emp.fixedAllowanceInt).toFixed(2)
        : '0'
    )
    setAnnualLeaveBalance(String(emp.annualLeaveBalance ?? 21))
    setJobTitle(emp.jobTitle ?? '')
    setContractNumber(emp.contractNumber ?? '')
    setContractType(emp.contractType ?? 'permanent')
    setContractStart(emp.contractStart ?? '')
    setContractEnd(emp.contractEnd ?? '')
    setProbationDays(String(emp.probationDays ?? 0))
    setResidencyExpiry(emp.residencyExpiry ?? '')
    setInsuranceExpiry(emp.insuranceExpiry ?? '')
    setLeaveAccrualStart(emp.leaveAccrualStart ?? '')
    setEmpNotes(emp.notes ?? '')
    setEmpErrors({})
    setEmpModal(true)
  }

  function handleTabChange(nextTab: HrTab) {
    if (tab === 'attendance' && hasDirtyEdits && nextTab !== 'attendance') {
      setPendingAction({ type: 'tab', tab: nextTab })
      return
    }
    setTab(nextTab)
  }

  function handleMonthChange(nextMonth: string) {
    if (hasDirtyEdits && nextMonth !== month) {
      setPendingAction({ type: 'month', month: nextMonth })
      return
    }
    setAdjEdits({})
    setMonth(nextMonth)
  }

  function confirmDiscardAndProceed() {
    setAdjEdits({})
    if (pendingAction?.type === 'tab') {
      setTab(pendingAction.tab)
    } else if (pendingAction?.type === 'month') {
      setMonth(pendingAction.month)
    }
    setPendingAction(null)
  }

  function updateDraft(row: HrAdjustmentDto, patch: Partial<AdjDraft>) {
    setAdjEdits((prev) => {
      const base = prev[row.employeeId] ?? initialDraft(row)
      return { ...prev, [row.employeeId]: { ...base, ...patch } }
    })
  }

  function updateDailyDraft(row: HrDailyAttendanceDto, patch: Partial<DailyDraft>) {
    setDailyEdits((prev) => {
      const base = prev[row.employeeId] ?? initialDailyDraft(row)
      return { ...prev, [row.employeeId]: { ...base, ...patch } }
    })
  }

  const saveSingleRowPayload = useCallback(
    (row: HrAdjustmentDto) => {
      const draft = adjEdits[row.employeeId] ?? initialDraft(row)
      return window.api.saveHrAdjustment({
        employeeId: row.employeeId,
        month,
        absentDays: Math.max(0, Number(draft.absentDays) || 0),
        advanceAmount: Math.max(0, Number(draft.advance) || 0),
        notes: draft.notes
      })
    },
    [adjEdits, month]
  )

  async function handleSaveAdjustment(row: HrAdjustmentDto) {
    try {
      await saveSingleRowPayload(row)
      pushToast('success', t('hr.adjustmentSavedOk'))
      setAdjEdits((prev) => {
        const next = { ...prev }
        delete next[row.employeeId]
        return next
      })
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['hr-adjustments', month] }),
        qc.invalidateQueries({ queryKey: ['hr-monthly-summary', month] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  const handleSaveAllAdjustments = useCallback(async () => {
    if (dirtyRows.length === 0) return
    setSavingAll(true)
    try {
      await Promise.all(dirtyRows.map((row) => saveSingleRowPayload(row)))
      pushToast('success', t('hr.allAdjustmentsSavedOk', { count: dirtyRows.length }))
      setAdjEdits({})
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['hr-adjustments', month] }),
        qc.invalidateQueries({ queryKey: ['hr-monthly-summary', month] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    } finally {
      setSavingAll(false)
    }
  }, [dirtyRows, month, pushToast, qc, saveSingleRowPayload, t])

  useEffect(() => {
    function onSaveShortcut() {
      if (tab === 'attendance' && hasDirtyEdits && !savingAll) {
        void handleSaveAllAdjustments()
      }
    }
    window.addEventListener('app:shortcut-save', onSaveShortcut)
    return () => window.removeEventListener('app:shortcut-save', onSaveShortcut)
  }, [tab, hasDirtyEdits, savingAll, handleSaveAllAdjustments])

  async function handleSaveDailyAttendance() {
    const rows = dailyQuery.data ?? []
    if (rows.length === 0) return
    setSavingDaily(true)
    try {
      const entries = rows.map((row) => {
        const d = dailyEdits[row.employeeId] ?? initialDailyDraft(row)
        return {
          employeeId: row.employeeId,
          status: d.status,
          checkIn: d.checkIn,
          checkOut: d.checkOut,
          lateMinutes: Math.max(0, Math.round(Number(d.lateMinutes) || 0)),
          overtimeHours: Math.max(0, Number(d.overtimeHours) || 0),
          deductionAmount: Math.max(0, Number(d.deductionAmount) || 0),
          notes: d.notes
        }
      })
      await window.api.saveDailyAttendanceBatch({ workDate, entries })
      pushToast('success', t('hr.dailySavedOk'))
      setDailyEdits({})
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['hr-daily', workDate] }),
        qc.invalidateQueries({ queryKey: ['hr-monthly-summary', workDate.slice(0, 7)] }),
        qc.invalidateQueries({ queryKey: ['hr-monthly-summary', month] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    } finally {
      setSavingDaily(false)
    }
  }

  async function handleExportAttendance(format: 'excel' | 'pdf') {
    try {
      const res = await window.api.exportHrAttendance({ month, format })
      if (!res.canceled && res.filePath) {
        pushToast('success', t('hr.exportedOk', { path: res.filePath }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleExportPayroll(format: 'excel' | 'pdf') {
    try {
      const res = await window.api.exportHrPayroll({ month, format })
      if (!res.canceled && res.filePath) {
        pushToast('success', t('hr.exportedOk', { path: res.filePath }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  const handlePrintPaySlip = useCallback(
    async (employeeId: number) => {
      try {
        const res = await window.api.printPaySlip({ month, employeeId })
        if (!res.canceled && res.filePath) {
          pushToast('success', t('hr.exportedOk', { path: res.filePath }))
        }
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Error')
      }
    },
    [month, pushToast, t]
  )

  async function handleSaveEmp(e: React.FormEvent) {
    e.preventDefault()
    const parsed = employeeSchema.safeParse({
      code,
      fullName,
      baseSalaryOrRate: Number(rate) || 0
    })
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'code')
        fieldErrors[key] = issue.message
      }
      setEmpErrors(fieldErrors)
      return
    }
    setEmpErrors({})
    try {
      await window.api.saveEmployee({
        id: editingEmpId,
        code: parsed.data.code,
        fullName: parsed.data.fullName,
        department,
        payType,
        baseSalaryOrRate: parsed.data.baseSalaryOrRate,
        phone,
        nationalId,
        hireDate,
        status: empStatus,
        shiftId: shiftId > 0 ? shiftId : null,
        jobTitle,
        contractNumber,
        contractType,
        contractStart,
        contractEnd,
        probationDays: Math.max(0, Math.round(Number(probationDays) || 0)),
        residencyExpiry,
        insuranceExpiry,
        leaveAccrualStart,
        fixedAllowance: Number(fixedAllowance) || 0,
        annualLeaveBalance: Math.max(0, Math.round(Number(annualLeaveBalance) || 21)),
        notes: empNotes
      })
      pushToast('success', t('hr.savedOk'))
      setEmpModal(false)
      setEditingEmpId(undefined)
      setCode('')
      setFullName('')
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['hr-employees'] }),
        qc.invalidateQueries({ queryKey: ['hr-adjustments', month] }),
        qc.invalidateQueries({ queryKey: ['hr-daily', workDate] }),
        qc.invalidateQueries({ queryKey: ['hr-monthly-summary', month] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleDeleteEmp(id: number) {
    try {
      await window.api.softDeleteEmployee(id)
      pushToast('success', t('parties.deletedOk'))
      await qc.invalidateQueries({ queryKey: ['hr-employees'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleGeneratePayroll() {
    try {
      await window.api.generatePayrollRun({
        month,
        overtimeHoursByEmployee: {},
        deductionsByEmployee: {}
      })
      pushToast('success', t('hr.payrollGeneratedOk'))
      await qc.invalidateQueries({ queryKey: ['hr-payroll', month] })
      setTab('payroll')
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  const filteredEmployees = useMemo(() => {
    const list = employeesQuery.data ?? []
    return deptFilter ? list.filter((e) => e.department === deptFilter) : list
  }, [employeesQuery.data, deptFilter])

  const filteredDaily = useMemo(() => {
    const list = dailyQuery.data ?? []
    return deptFilter ? list.filter((e) => e.department === deptFilter) : list
  }, [dailyQuery.data, deptFilter])

  const filteredMonthlySummary = useMemo(() => {
    const list = monthlySummaryQuery.data ?? []
    return deptFilter ? list.filter((e) => e.department === deptFilter) : list
  }, [monthlySummaryQuery.data, deptFilter])

  const kpiStats = useMemo(() => {
    const payrollRows = payrollQuery.data ?? []
    const netTotalInt = payrollRows.some((r) => r.netPayInt === null)
      ? null
      : sumScaled(payrollRows.map((r) => r.netPayInt ?? 0))

    const summary = monthlySummaryQuery.data ?? []
    const totalOvertime = summary.reduce((acc, s) => acc + s.totalOvertimeHours, 0)
    const advancesAndDedInt = summary.some(
      (s) => s.totalDeductionsInt === null || s.advanceAmountInt === null
    )
      ? null
      : sumScaled(summary.map((s) => (s.totalDeductionsInt ?? 0) + (s.advanceAmountInt ?? 0)))

    return {
      empCount: (employeesQuery.data ?? []).length,
      netTotalInt,
      totalOvertime,
      advancesAndDedInt
    }
  }, [employeesQuery.data, monthlySummaryQuery.data, payrollQuery.data])

  const empColumns = useMemo<ColumnDef<EmployeeDto, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: () => t('hr.code'),
        cell: (c) => (
          <span className="font-mono text-xs font-semibold text-primary">
            {c.getValue() as string}
          </span>
        )
      },
      {
        accessorKey: 'fullName',
        header: () => t('hr.fullName'),
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => setProfileEmp(row.original)}
            className="font-semibold text-text hover:text-primary transition-colors text-right"
          >
            {row.original.fullName}
          </button>
        )
      },
      {
        accessorKey: 'department',
        header: () => t('production.department'),
        cell: (c) => t(`departments.${c.getValue() as string}`)
      },
      {
        accessorKey: 'payType',
        header: () => t('hr.payType'),
        cell: (c) => t(`hr.payTypes.${c.getValue() as string}`)
      },
      {
        accessorKey: 'baseSalaryOrRateInt',
        header: () => t('hr.baseOrRate'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const val = c.getValue() as number | null
          return val === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            formatMoney(val)
          )
        }
      },
      {
        id: 'actions',
        header: () => t('parties.actions'),
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => openEditEmployee(row.original)}
            >
              <Icon icon={Pencil} size={13} />
              <span>{t('common.edit')}</span>
            </Button>
            <Button
              variant="danger"
              size="sm"
              type="button"
              onClick={() => setDeleteId(row.original.id)}
            >
              {t('common.delete')}
            </Button>
          </div>
        )
      }
    ],
    [t]
  )

  const payrollColumns = useMemo<ColumnDef<PayrollRunDto, unknown>[]>(
    () => [
      { accessorKey: 'month', header: () => t('hr.month') },
      { accessorKey: 'employeeName', header: () => t('hr.fullName') },
      {
        accessorKey: 'baseAmountInt',
        header: () => t('hr.basePay'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            formatMoney(v)
          )
        }
      },
      {
        accessorKey: 'pieceworkAmountInt',
        header: () => t('hr.pieceworkPay'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            formatMoney(v)
          )
        }
      },
      {
        accessorKey: 'overtimeAmountInt',
        header: () => t('hr.overtimePay'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            formatMoney(v)
          )
        }
      },
      {
        accessorKey: 'allowanceAmountInt',
        header: () => t('hr.colAllowances'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null | undefined
          return v === null || v === undefined ? '—' : formatMoney(v)
        }
      },
      {
        accessorKey: 'bonusAmountInt',
        header: () => t('hr.colBonuses'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null | undefined
          return v === null || v === undefined ? '—' : formatMoney(v)
        }
      },
      {
        accessorKey: 'loanDeductionInt',
        header: () => t('hr.colLoanInstalment'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null | undefined
          return v === null || v === undefined ? '—' : <span className="text-danger">{formatMoney(v)}</span>
        }
      },
      {
        accessorKey: 'deductionsInt',
        header: () => t('hr.deductions'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            <span className="text-danger">{formatMoney(v)}</span>
          )
        }
      },
      {
        accessorKey: 'employeeInsuranceInt',
        header: () => t('hr.employeeInsurance'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null | undefined
          return v === null || v === undefined ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            <span className="text-danger">{formatMoney(v)}</span>
          )
        }
      },
      {
        accessorKey: 'incomeTaxInt',
        header: () => t('hr.incomeTax'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null | undefined
          return v === null || v === undefined ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            <span className="text-danger">{formatMoney(v)}</span>
          )
        }
      },
      {
        accessorKey: 'netPayInt',
        header: () => t('hr.netPay'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            <strong className="text-primary">{formatMoney(v)}</strong>
          )
        }
      },
      {
        accessorKey: 'status',
        header: () => t('common.status'),
        cell: (c) => {
          const st = (c.getValue() as string | undefined) ?? 'posted'
          return (
            <Badge tone={st === 'disbursed' ? 'success' : 'neutral'}>
              {st === 'disbursed' ? t('hr.statusDisbursed') : t('hr.statusPosted')}
            </Badge>
          )
        }
      },
      {
        id: 'payslip',
        header: () => t('parties.actions'),
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={() => void handlePrintPaySlip(row.original.employeeId)}
          >
            <Icon icon={Printer} size={13} />
            <span>{t('hr.printPaySlip')}</span>
          </Button>
        )
      }
    ],
    [t, handlePrintPaySlip]
  )

  const summaryColumns = useMemo<ColumnDef<HrMonthlyAttendanceSummaryDto, unknown>[]>(
    () => [
      { accessorKey: 'employeeCode', header: () => t('hr.code') },
      { accessorKey: 'employeeName', header: () => t('hr.fullName') },
      {
        accessorKey: 'presentDays',
        header: () => t('hr.presentDays'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'lateDays',
        header: () => t('hr.lateDays'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'absentDays',
        header: () => t('hr.absentDays'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'totalLateMinutes',
        header: () => t('hr.lateMinutes'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'totalOvertimeHours',
        header: () => t('hr.overtimeHours'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'totalDeductionsInt',
        header: () => t('hr.deductions'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? t('dashboard.hiddenByRole') : formatMoney(v)
        }
      },
      {
        accessorKey: 'advanceAmountInt',
        header: () => t('hr.advanceAmount'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? t('dashboard.hiddenByRole') : formatMoney(v)
        }
      }
    ],
    [t]
  )

  const profilePayrolls = useMemo(() => {
    if (!profileEmp) return []
    return (payrollQuery.data ?? []).filter((p) => p.employeeId === profileEmp.id)
  }, [payrollQuery.data, profileEmp])

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('hr.title')}
        subtitle={t('hr.subtitle')}
        actions={
          <>
            {/* select بنص عربي بدل input type=month: المتصفح كان بيرسم اسم الشهر
                بلغة النظام (December 2026) جوه واجهة عربية بالكامل. */}
            <select
              aria-label={t('hr.month')}
              value={month}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="h-[var(--control-h)] px-3 rounded-full bg-surface border border-border-strong text-sm text-text tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              {monthOptions(month).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => void handleGeneratePayroll()}
            >
              <Icon icon={Calculator} size={14} />
              <span>{t('hr.generatePayroll')}</span>
            </Button>
            <Button size="sm" type="button" onClick={openNewEmployee}>
              <Icon icon={UserPlus} size={14} />
              <span>{t('hr.addEmployee')}</span>
            </Button>
          </>
        }
      />

      {(alertsQuery.data ?? []).length > 0 && (
        <div className="sys-card p-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-bold">{t('hr.alertsTitle')}</h3>
            <span className="text-xs text-text-muted">
              {t('hr.alertsCount', { count: alertsQuery.data?.length ?? 0 })}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            {(alertsQuery.data ?? []).slice(0, 6).map((alert) => (
              <div
                key={alert.id}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                  alert.severity === 'danger'
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
              >
                <strong>{alert.title}</strong>
                <span>{alert.subtitle}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* HR KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <HeroCard
          label={t('hr.monthlyPayrollTotal')}
          value={
            kpiStats.netTotalInt === null
              ? t('dashboard.hiddenByRole')
              : formatMoney(kpiStats.netTotalInt)
          }
          unit={kpiStats.netTotalInt === null ? undefined : t('app.currency')}
          footer={<span className="text-[11.5px]">{month}</span>}
        >
          <Icon icon={Wallet} size={18} />
        </HeroCard>

        <KpiCard
          subtitle={t('hr.employeesTab')}
          title={t('hr.totalEmployees')}
          value={kpiStats.empCount}
          icon={<Icon icon={Users} size={18} />}
        />

        <KpiCard
          subtitle={month}
          title={t('hr.totalOvertimeKpi')}
          value={kpiStats.totalOvertime.toFixed(1)}
          unit={t('hr.hoursUnit')}
          accentClass="text-primary"
          icon={<Icon icon={Clock} size={18} />}
        />

        <KpiCard
          subtitle={month}
          title={t('hr.totalAdvancesKpi')}
          value={
            kpiStats.advancesAndDedInt === null
              ? t('dashboard.hiddenByRole')
              : formatMoney(kpiStats.advancesAndDedInt)
          }
          unit={kpiStats.advancesAndDedInt !== null ? t('app.currency') : undefined}
          accentClass="text-warning"
          icon={<Icon icon={Calculator} size={18} />}
        />
      </div>

      {/* Tabs + Department Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabGroups
          value={tab}
          onValueChange={(v) => handleTabChange(v as HrTab)}
          groups={[
            {
              value: 'group_overview',
              label: t('hr.groupOverview'),
              icon: <Icon icon={BarChart3} size={14} />,
              items: [{ value: 'analytics', label: t('hr.tabAnalytics') }]
            },
            {
              value: 'group_people',
              label: t('hr.groupPeople'),
              icon: <Icon icon={Users} size={14} />,
              items: [
                {
                  value: 'employees',
                  label: t('hr.employeesTab'),
                  badge: employeesQuery.data?.length
                }
              ]
            },
            {
              value: 'group_attendance',
              label: t('hr.groupAttendance'),
              icon: <Icon icon={Clock} size={14} />,
              items: [
                { value: 'daily', label: t('hr.dailyTab') },
                {
                  value: 'attendance',
                  label: t('hr.attendanceTab'),
                  badge: hasDirtyEdits ? dirtyRows.length : undefined
                },
                {
                  value: 'devices',
                  label: t('hr.devicesTab'),
                  icon: <Icon icon={Fingerprint} size={14} />
                }
              ]
            },
            {
              value: 'group_entitlements',
              label: t('hr.groupEntitlements'),
              icon: <Icon icon={CalendarDays} size={14} />,
              items: [{ value: 'leaves_loans', label: t('hr.tabLeavesLoans') }]
            },
            {
              value: 'group_payroll',
              label: t('hr.groupPayroll'),
              icon: <Icon icon={Wallet} size={14} />,
              items: [
                {
                  value: 'payroll',
                  label: t('hr.payrollTab'),
                  badge: payrollQuery.data?.length
                }
              ]
            }
          ]}
        />

        {tab !== 'payroll' &&
          tab !== 'analytics' &&
          tab !== 'leaves_loans' &&
          tab !== 'devices' && (
          <div className="w-48">
            <Select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value as Department | '')}
              aria-label={t('production.department')}
            >
              <option value="">{t('hr.allDepartments')}</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {t(`departments.${d}`)}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      {tab === 'analytics' ? (
        <HrAnalyticsTab month={month} />
      ) : tab === 'leaves_loans' ? (
        <HrLeavesLoansTab employees={employeesQuery.data ?? []} month={month} />
      ) : tab === 'devices' ? (
        <div className="sys-card p-6">
          <EmptyState
            icon={<Icon icon={Fingerprint} size={20} />}
            title={t('hr.devicesEmptyTitle')}
            description={t('hr.devicesEmptyHint')}
          />
        </div>
      ) : tab === 'employees' ? (
        <DataTable
          data={filteredEmployees}
          columns={empColumns}
          loading={employeesQuery.isLoading}
          error={employeesQuery.isError ? t('common.loadError') : null}
          onRetry={() => void employeesQuery.refetch()}
        />
      ) : tab === 'daily' ? (
        <div className="flex flex-col gap-5">
          {/* Daily Attendance Controls + Export */}
          <div className="sys-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-text-muted">{t('hr.workDate')}</label>
                <input
                  type="date"
                  value={workDate}
                  onChange={(e) => setWorkDate(e.target.value)}
                  className="h-[var(--control-h)] px-3 rounded-full bg-surface-subtle border border-border-strong text-sm text-text tabular-nums outline-none focus:border-primary"
                />
              </div>
              <Button
                size="sm"
                type="button"
                loading={savingDaily}
                onClick={() => void handleSaveDailyAttendance()}
              >
                <Icon icon={Save} size={14} />
                <span>{t('hr.saveDailyBtn')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => {
                  void window.api.markAllActivePresent(workDate).then((res) => {
                    pushToast('success', t('hr.preparedActive', { count: res.insertedCount }))
                    void qc.invalidateQueries({ queryKey: ['hr-daily', workDate] })
                  })
                }}
              >
                <Icon icon={CheckCircle2} size={14} />
                <span>{t('hr.prepareAllActive')}</span>
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => void handleExportAttendance('excel')}
              >
                <Icon icon={FileSpreadsheet} size={14} />
                <span>{t('hr.exportAttendanceExcel')}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => void handleExportAttendance('pdf')}
              >
                <Icon icon={Download} size={14} />
                <span>{t('hr.exportAttendancePdf')}</span>
              </Button>
            </div>
          </div>

          {dailyQuery.isLoading ? (
            <PageSkeleton />
          ) : dailyQuery.isError ? (
            <ErrorState description={t('common.loadError')} onRetry={() => void dailyQuery.refetch()} />
          ) : filteredDaily.length === 0 ? (
            <EmptyState title={t('common.noData')} />
          ) : (
            <div className="sys-card overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead className="bg-surface-subtle">
                  <tr className="sys-thead bg-surface-subtle">
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.fullName')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.attendanceStatus')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.checkIn')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.checkOut')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.lateMinutes')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.earlyLeaveMinutes')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.overtimeHours')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.dailyDeduction')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDaily.map((row) => {
                    const d = dailyEdits[row.employeeId] ?? initialDailyDraft(row)
                    return (
                      <tr key={row.employeeId} className="border-b border-border text-sm">
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)] font-semibold whitespace-nowrap">
                          {row.employeeName}
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <select
                            value={d.status}
                            onChange={(e) =>
                              updateDailyDraft(row, {
                                status: e.target.value as AttendanceStatus
                              })
                            }
                            className="h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs text-text outline-none focus:border-primary"
                          >
                            {ATTENDANCE_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {t(`hr.attendanceStatuses.${st}`)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="time"
                            value={d.checkIn}
                            onChange={(e) => updateDailyDraft(row, { checkIn: e.target.value })}
                            className="h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="time"
                            value={d.checkOut}
                            onChange={(e) => updateDailyDraft(row, { checkOut: e.target.value })}
                            className="h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="number"
                            min="0"
                            value={d.lateMinutes}
                            onChange={(e) =>
                              updateDailyDraft(row, { lateMinutes: e.target.value })
                            }
                            className="w-20 h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)] text-xs tabular-nums text-text-muted">
                          {row.earlyLeaveMinutes}
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={d.overtimeHours}
                            onChange={(e) =>
                              updateDailyDraft(row, { overtimeHours: e.target.value })
                            }
                            className="w-20 h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={d.deductionAmount}
                            onChange={(e) =>
                              updateDailyDraft(row, { deductionAmount: e.target.value })
                            }
                            className="w-24 h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="text"
                            value={d.notes}
                            onChange={(e) => updateDailyDraft(row, { notes: e.target.value })}
                            className="w-36 h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs"
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Monthly Attendance Summary */}
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-bold text-text px-1">
              {t('hr.monthlySummaryTitle')} ({month})
            </h3>
            <DataTable
              data={filteredMonthlySummary}
              columns={summaryColumns}
              loading={monthlySummaryQuery.isLoading}
            />
          </div>
        </div>
      ) : tab === 'attendance' ? (
        <div className="flex flex-col gap-4">
          {/* Save-all / dirty-rows action bar */}
          <div
            className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors shadow-sm ${
              hasDirtyEdits
                ? 'bg-warning-container/40 border-warning/40'
                : 'bg-surface border-border'
            }`}
          >
            <div className="flex items-center gap-2 text-sm">
              {hasDirtyEdits ? (
                <>
                  <Badge tone="warning">{dirtyRows.length}</Badge>
                  <span className="font-semibold text-on-warning-container">
                    {t('hr.editedCount', { count: dirtyRows.length })}
                  </span>
                </>
              ) : (
                <span className="text-xs text-text-subtle">
                  {t('hr.attendanceTab')} — {month}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {hasDirtyEdits && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setAdjEdits({})}
                >
                  <Icon icon={RotateCcw} size={14} />
                  <span>{t('hr.discardChanges')}</span>
                </Button>
              )}
              <Button
                size="sm"
                type="button"
                disabled={!hasDirtyEdits}
                loading={savingAll}
                onClick={() => void handleSaveAllAdjustments()}
              >
                <Icon icon={Save} size={14} />
                <span>{t('hr.saveAll')}</span>
              </Button>
            </div>
          </div>

          {adjustmentsQuery.isLoading ? (
            <PageSkeleton />
          ) : adjustmentsQuery.isError ? (
            <ErrorState
              description={t('common.loadError')}
              onRetry={() => void adjustmentsQuery.refetch()}
            />
          ) : (adjustmentsQuery.data ?? []).length === 0 ? (
            <div className="sys-card p-8">
              <EmptyState title={t('common.noData')} />
            </div>
          ) : (
            <div className="sys-card overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead className="bg-surface-subtle">
                  <tr className="sys-thead bg-surface-subtle">
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">
                      {t('hr.fullName')}
                    </th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">
                      {t('hr.absentDays')}
                    </th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">
                      {t('hr.advanceAmount')}
                    </th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('hr.notes')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">
                      {t('parties.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(adjustmentsQuery.data ?? []).map((row) => {
                    const draft = adjEdits[row.employeeId] ?? initialDraft(row)
                    const modified = isDraftModified(row, adjEdits[row.employeeId])
                    return (
                      <tr
                        key={row.employeeId}
                        className={`border-b border-border text-sm transition-colors ${
                          modified ? 'bg-warning-container/25' : ''
                        }`}
                      >
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)] font-semibold">
                          <div className="flex items-center gap-2">
                            <span>{row.employeeName}</span>
                            {modified && <Badge tone="warning">{t('hr.edited')}</Badge>}
                          </div>
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="number"
                            min="0"
                            max="31"
                            value={draft.absentDays}
                            onChange={(e) =>
                              updateDraft(row, { absentDays: e.target.value })
                            }
                            className="w-24 h-8 px-2 rounded-lg bg-surface border border-border-strong tabular-nums outline-none focus:border-primary"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={draft.advance}
                            onChange={(e) => updateDraft(row, { advance: e.target.value })}
                            className="w-32 h-8 px-2 rounded-lg bg-surface border border-border-strong tabular-nums outline-none focus:border-primary"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <input
                            type="text"
                            value={draft.notes}
                            onChange={(e) => updateDraft(row, { notes: e.target.value })}
                            className="w-56 h-8 px-2 rounded-lg bg-surface border border-border-strong outline-none focus:border-primary"
                          />
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <Button
                            variant={modified ? 'primary' : 'secondary'}
                            size="sm"
                            type="button"
                            onClick={() => void handleSaveAdjustment(row)}
                          >
                            {t('common.save')}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-52">
                <Select
                  value={disburseBoxId}
                  onChange={(e) => setDisburseBoxId(Number(e.target.value))}
                  aria-label={t('hr.payrollCashBox')}
                >
                  <option value={0}>{t('hr.selectCashBoxToPay')}</option>
                  {(boxesQuery.data ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                size="sm"
                type="button"
                disabled={disburseBoxId <= 0 || (payrollQuery.data ?? []).length === 0}
                onClick={() => {
                  void window.api
                    .disbursePayrollRun({
                      month,
                      cashBoxId: disburseBoxId,
                      entryDate: localIsoDate()
                    })
                    .then((res) => {
                      pushToast('success', t('hr.disbursedOk', { count: res.disbursedCount }))
                      void qc.invalidateQueries({ queryKey: ['hr-payroll', month] })
                      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
                    })
                    .catch((err) =>
                      pushToast('error', err instanceof Error ? err.message : String(err))
                    )
                }}
              >
                <Icon icon={Banknote} size={14} />
                <span>{t('hr.disbursePayroll')}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={(payrollQuery.data ?? []).length === 0}
                onClick={() => {
                  void window.api
                    .reversePayrollRun(month, t('hr.reverseReason'))
                    .then(() => {
                      pushToast('success', t('hr.reversedOk'))
                      void qc.invalidateQueries({ queryKey: ['hr-payroll', month] })
                      void qc.invalidateQueries({ queryKey: ['hr-loans'] })
                    })
                    .catch((err) =>
                      pushToast('error', err instanceof Error ? err.message : String(err))
                    )
                }}
              >
                <Icon icon={RotateCcw} size={14} />
                <span>{t('hr.reverseRun')}</span>
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => void handleExportPayroll('excel')}
              >
                <Icon icon={FileSpreadsheet} size={14} />
                <span>{t('hr.exportPayrollExcel')}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => void handleExportPayroll('pdf')}
              >
                <Icon icon={Download} size={14} />
                <span>{t('hr.exportPayrollPdf')}</span>
              </Button>
            </div>
          </div>
          <DataTable
            data={payrollQuery.data ?? []}
            columns={payrollColumns}
            loading={payrollQuery.isLoading}
            error={payrollQuery.isError ? t('common.loadError') : null}
            onRetry={() => void payrollQuery.refetch()}
          />
        </div>
      )}

      {/* Employee Profile Drawer (iOS Sheet) */}
      <Drawer
        open={profileEmp !== null}
        onOpenChange={(open) => !open && setProfileEmp(null)}
        title={profileEmp?.fullName ?? t('hr.employeeProfile')}
        description={profileEmp ? `${profileEmp.code} — ${t(`departments.${profileEmp.department}`)}` : undefined}
      >
        {profileEmp && (
          <div className="flex flex-col gap-4">
            <div className="rounded-xl bg-surface-subtle border border-border divide-y divide-border text-sm">
              <div className="flex justify-between p-3">
                <span className="text-text-muted">{t('hr.code')}</span>
                <strong className="font-mono">{profileEmp.code}</strong>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-text-muted">{t('production.department')}</span>
                <strong>{t(`departments.${profileEmp.department}`)}</strong>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-text-muted">{t('hr.payType')}</span>
                <strong>{t(`hr.payTypes.${profileEmp.payType}`)}</strong>
              </div>
              <div className="flex justify-between p-3 tabular-nums">
                <span className="text-text-muted">{t('hr.baseOrRate')}</span>
                <strong>
                  {profileEmp.baseSalaryOrRateInt === null
                    ? t('dashboard.hiddenByRole')
                    : `${formatMoney(profileEmp.baseSalaryOrRateInt)} ${t('app.currency')}`}
                </strong>
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => {
                  const target = profileEmp
                  setProfileEmp(null)
                  openEditEmployee(target)
                }}
              >
                <Icon icon={Pencil} size={13} />
                <span>{t('common.edit')}</span>
              </Button>
              {profilePayrolls.length > 0 && (
                <Button
                  size="sm"
                  type="button"
                  onClick={() => void handlePrintPaySlip(profileEmp.id)}
                >
                  <Icon icon={Printer} size={13} />
                  <span>{t('hr.printPaySlip')}</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() => {
                  if (!profileEmp) return
                  void window.api
                    .printEmploymentContract(profileEmp.id)
                    .then((res) => {
                      if (!res.canceled && res.filePath) {
                        pushToast('success', t('hr.exportedOk', { path: res.filePath }))
                      }
                    })
                    .catch((err: unknown) =>
                      pushToast('error', err instanceof Error ? err.message : String(err))
                    )
                }}
              >
                <Icon icon={Printer} size={13} />
                <span>{t('hr.printContract')}</span>
              </Button>
            </div>

            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-bold text-text-muted">
                {t('hr.recentPayroll')} ({month})
              </h4>
              {profilePayrolls.length === 0 ? (
                <p className="text-xs text-text-subtle">{t('common.noData')}</p>
              ) : (
                profilePayrolls.map((pr) => (
                  <div
                    key={pr.id}
                    className="rounded-xl bg-surface-subtle border border-border p-3 flex items-center justify-between text-xs tabular-nums"
                  >
                    <span>{pr.month}</span>
                    <strong className="text-primary">
                      {pr.netPayInt === null
                        ? t('dashboard.hiddenByRole')
                        : `${formatMoney(pr.netPayInt)} ${t('app.currency')}`}
                    </strong>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Add / Edit Employee Modal */}
      <Modal
        open={empModal}
        onOpenChange={empGuard.guardedOnOpenChange}
        title={editingEmpId ? t('hr.editEmployee') : t('hr.addEmployee')}
      >
        <form onSubmit={handleSaveEmp} className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label={t('hr.code')}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              error={empErrors.code}
              required
            />
            <Input
              label={t('hr.fullName')}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              error={empErrors.fullName}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              label={t('production.department')}
              value={department}
              onChange={(e) => setDepartment(e.target.value as Department)}
            >
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {t(`departments.${d}`)}
                </option>
              ))}
            </Select>
            <Select
              label={t('hr.payType')}
              value={payType}
              onChange={(e) => setPayType(e.target.value as PayType)}
            >
              {PAY_TYPES.map((p) => (
                <option key={p} value={p}>
                  {t(`hr.payTypes.${p}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label={t('hr.baseOrRate')}
              type="number"
              step="0.01"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              error={empErrors.baseSalaryOrRate}
              required
            />
            <Input
              label={t('hr.fixedMonthlyAllowance')}
              type="number"
              step="0.01"
              value={fixedAllowance}
              onChange={(e) => setFixedAllowance(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input label={t('hr.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label={t('hr.nationalId')} value={nationalId} onChange={(e) => setNationalId(e.target.value)} />
            <Input label={t('hr.hireDate')} type="date" value={hireDate} onChange={(e) => setHireDate(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Select
              label={t('common.status')}
              value={empStatus}
              onChange={(e) => setEmpStatus(e.target.value as 'active' | 'on_leave' | 'terminated')}
            >
              <option value="active">{t('hr.empActive')}</option>
              <option value="on_leave">{t('hr.empOnLeave')}</option>
              <option value="terminated">{t('hr.empTerminated')}</option>
            </Select>
            <Select
              label={t('hr.shift')}
              value={shiftId}
              onChange={(e) => setShiftId(Number(e.target.value))}
            >
              <option value={0}>{t('hr.defaultShift')}</option>
              {(shiftsQuery.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Input
              label={t('hr.annualLeaveBalance')}
              type="number"
              value={annualLeaveBalance}
              onChange={(e) => setAnnualLeaveBalance(e.target.value)}
            />
          </div>
          <div className="pt-2 border-t border-border">
            <h4 className="text-xs font-bold mb-3">{t('hr.contractSection')}</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Input label={t('hr.jobTitle')} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
              <Input label={t('hr.contractNumber')} value={contractNumber} onChange={(e) => setContractNumber(e.target.value)} />
              <Select
                label={t('hr.contractType')}
                value={contractType}
                onChange={(e) => setContractType(e.target.value as 'permanent' | 'fixed' | 'temporary')}
              >
                <option value="permanent">{t('hr.contractTypes.permanent')}</option>
                <option value="fixed">{t('hr.contractTypes.fixed')}</option>
                <option value="temporary">{t('hr.contractTypes.temporary')}</option>
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
              <Input label={t('hr.contractStart')} type="date" value={contractStart} onChange={(e) => setContractStart(e.target.value)} />
              <Input label={t('hr.contractEnd')} type="date" value={contractEnd} onChange={(e) => setContractEnd(e.target.value)} />
              <Input label={t('hr.probationDays')} type="number" value={probationDays} onChange={(e) => setProbationDays(e.target.value)} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
              <Input label={t('hr.residencyExpiry')} type="date" value={residencyExpiry} onChange={(e) => setResidencyExpiry(e.target.value)} />
              <Input label={t('hr.insuranceExpiry')} type="date" value={insuranceExpiry} onChange={(e) => setInsuranceExpiry(e.target.value)} />
              <Input label={t('hr.leaveAccrualStart')} type="date" value={leaveAccrualStart} onChange={(e) => setLeaveAccrualStart(e.target.value)} />
            </div>
          </div>
          <Input label={t('hr.notes')} value={empNotes} onChange={(e) => setEmpNotes(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button
              variant="ghost"
              type="button"
              onClick={() => empGuard.guardedOnOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(o) => !o && setDeleteId(null)}
        onConfirm={() => {
          if (deleteId !== null) void handleDeleteEmp(deleteId)
          setDeleteId(null)
        }}
        title={t('parties.confirmDeleteTitle')}
        message={t('parties.confirmDeleteMsg')}
        danger
      />

      {/* Unsaved attendance edits guard */}
      <ConfirmDialog
        open={pendingAction !== null}
        onOpenChange={(open) => !open && setPendingAction(null)}
        title={t('hr.unsavedTitle')}
        message={t('hr.unsavedMsg')}
        danger
        onConfirm={confirmDiscardAndProceed}
      />

      {/* Unsaved add-employee modal guard */}
      <ConfirmDialog
        open={empGuard.confirmDiscardOpen}
        onOpenChange={empGuard.setConfirmDiscardOpen}
        title={t('hr.unsavedTitle')}
        message={t('hr.unsavedMsg')}
        danger
        onConfirm={() => {
          setCode('')
          setFullName('')
          empGuard.confirmDiscard()
        }}
      />
    </div>
  )
}
