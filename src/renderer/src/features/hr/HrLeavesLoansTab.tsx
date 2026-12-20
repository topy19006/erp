import { useState } from 'react'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'
import { hrStatusLabel, leaveTypeLabel } from '@renderer/lib/status'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Ban, CalendarClock, Check, Plus, Trash2, X } from 'lucide-react'
import type { EmployeeDto } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

const AR_MONTH = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' })

export function HrLeavesLoansTab({
  employees,
  month
}: {
  employees: EmployeeDto[]
  month: string
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()

  const loansQ = useQuery({
    queryKey: ['hr-loans'],
    queryFn: () => window.api.listHrLoans()
  })
  const leavesQ = useQuery({
    queryKey: ['hr-leaves'],
    queryFn: () => window.api.listHrLeaveRequests()
  })
  const bpQ = useQuery({
    queryKey: ['hr-bp', month],
    queryFn: () => window.api.listHrBonusesPenalties(month)
  })
  const boxesQ = useQuery({
    queryKey: ['acc-boxes'],
    queryFn: () => window.api.listCashBoxes()
  })

  const ledgerQ = useQuery({
    queryKey: ['hr-leave-ledger'],
    queryFn: () => window.api.listHrLeaveLedger()
  })
  const accrualMut = useMutation({
    mutationFn: () => window.api.runHrLeaveAccrual(month),
    onSuccess: (res) => {
      pushToast('success', t('hr.accrualDone', { count: res.inserted }))
      void qc.invalidateQueries({ queryKey: ['hr-leave-ledger'] })
      void qc.invalidateQueries({ queryKey: ['hr-employees'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })
  const carryoverMut = useMutation({
    mutationFn: () => window.api.applyHrLeaveCarryover(Number(month.slice(0, 4))),
    onSuccess: (res) => {
      pushToast('success', t('hr.carryoverDone', { count: res.employees }))
      void qc.invalidateQueries({ queryKey: ['hr-leave-ledger'] })
      void qc.invalidateQueries({ queryKey: ['hr-employees'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const firstEmpId = employees[0]?.id ?? 0
  const [loanEmpId, setLoanEmpId] = useState<number>(firstEmpId)
  const [loanAmount, setLoanAmount] = useState('')
  const [loanInstCount, setLoanInstCount] = useState('3')
  const [loanBoxId, setLoanBoxId] = useState<number>(0)

  const [leaveEmpId, setLeaveEmpId] = useState<number>(firstEmpId)
  const [leaveType, setLeaveType] = useState<'annual' | 'sick' | 'unpaid' | 'emergency'>('annual')
  const [fromDate, setFromDate] = useState(today)
  const [toDate, setToDate] = useState(today)
  const [daysCount, setDaysCount] = useState('1')
  const [leaveReason, setLeaveReason] = useState('')

  const [bpEmpId, setBpEmpId] = useState<number>(firstEmpId)
  const [bpType, setBpType] = useState<'bonus' | 'penalty'>('bonus')
  const [bpAmount, setBpAmount] = useState('')
  const [bpReason, setBpReason] = useState('')

  const createLoanMut = useMutation({
    mutationFn: () =>
      window.api.createHrLoan({
        employeeId: loanEmpId || firstEmpId,
        amountEgp: Number(loanAmount) || 0,
        installmentCount: Number(loanInstCount) || 1,
        startMonth: month,
        cashBoxId: loanBoxId > 0 ? loanBoxId : null,
        entryDate: today
      }),
    onSuccess: () => {
      pushToast('success', t('hr.loanSaved'))
      setLoanAmount('')
      void qc.invalidateQueries({ queryKey: ['hr-loans'] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const cancelLoanMut = useMutation({
    mutationFn: (id: number) => window.api.cancelHrLoan(id, t('hr.loanCancelReason')),
    onSuccess: () => {
      pushToast('success', t('hr.loanCancelled'))
      void qc.invalidateQueries({ queryKey: ['hr-loans'] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const createLeaveMut = useMutation({
    mutationFn: () =>
      window.api.createHrLeaveRequest({
        employeeId: leaveEmpId || firstEmpId,
        leaveType,
        fromDate,
        toDate,
        daysCount: Number(daysCount) || 1,
        reason: leaveReason
      }),
    onSuccess: () => {
      pushToast('success', t('hr.leaveSaved'))
      setLeaveReason('')
      void qc.invalidateQueries({ queryKey: ['hr-leaves'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const decideLeaveMut = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: 'approved' | 'rejected' }) =>
      window.api.decideHrLeaveRequest(id, decision),
    onSuccess: () => {
      pushToast('success', t('hr.leaveUpdated'))
      void qc.invalidateQueries({ queryKey: ['hr-leaves'] })
      void qc.invalidateQueries({ queryKey: ['hr', 'employees'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const createBpMut = useMutation({
    mutationFn: () =>
      window.api.createHrBonusPenalty({
        employeeId: bpEmpId || firstEmpId,
        month,
        entryType: bpType,
        amountEgp: Number(bpAmount) || 0,
        reason: bpReason.trim()
      }),
    onSuccess: () => {
      pushToast('success', t('hr.entrySaved'))
      setBpAmount('')
      setBpReason('')
      void qc.invalidateQueries({ queryKey: ['hr-bp', month] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteBpMut = useMutation({
    mutationFn: (id: number) => window.api.deleteHrBonusPenalty(id),
    onSuccess: () => {
      pushToast('success', t('hr.deleted'))
      void qc.invalidateQueries({ queryKey: ['hr-bp', month] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <Section
        title={t('hr.loansSectionTitle')}
        actions={
          <ExportDatasetMenu
            title={t('hr.loansSectionTitle')}
            getData={() => {
              const rows = loansQ.data ?? []
              if (rows.length === 0) return null
              return {
                columns: [
                  t('hr.employee'),
                  t('hr.amount'),
                  t('hr.instalmentsCount'),
                  t('hr.remaining'),
                  t('hr.deductionStart'),
                  t('common.status')
                ],
                rows: rows.map((l) => [
                  l.employeeName,
                  fromMoneyInt(l.amountInt).toFixed(2),
                  String(l.installmentCount),
                  fromMoneyInt(l.remainingInt).toFixed(2),
                  l.startMonth,
                  hrStatusLabel(t, l.status)
                ])
              }
            }}
          />
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
          <Select label={t('hr.employee')} value={loanEmpId || firstEmpId} onChange={(e) => setLoanEmpId(Number(e.target.value))}>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.fullName}
              </option>
            ))}
          </Select>
          <Input label={t('hr.amount')} type="number" value={loanAmount} onChange={(e) => setLoanAmount(e.target.value)} />
          <Input label={t('hr.instalmentsCount')} type="number" min="1" value={loanInstCount} onChange={(e) => setLoanInstCount(e.target.value)} />
          <Select label={t('hr.payFromBox')} value={loanBoxId} onChange={(e) => setLoanBoxId(Number(e.target.value))}>
            <option value={0}>{t('hr.noCashEntry')}</option>
            {(boxesQ.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <div className="flex items-end">
            <Button size="sm" onClick={() => createLoanMut.mutate()} disabled={!loanAmount || employees.length === 0}>
              <Plus className="w-4 h-4 ml-1" />{t('hr.recordLoan')}
            </Button>
          </div>
        </div>
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b text-text-muted">
              <th className="p-2">{t('hr.employee')}</th>
              <th className="p-2">{t('hr.total')}</th>
              <th className="p-2">{t('hr.instalments')}</th>
              <th className="p-2">{t('hr.remaining')}</th>
              <th className="p-2">{t('hr.deductionStart')}</th>
              <th className="p-2">{t('common.status')}</th>
              <th className="p-2">{t('hr.action')}</th>
            </tr>
          </thead>
          <tbody>
            {(loansQ.data ?? []).map((l) => (
              <tr key={l.id} className="border-b">
                <td className="p-2 font-semibold">{l.employeeName}</td>
                <td className="p-2">{fromMoneyInt(l.amountInt).toFixed(2)} {t('common.currencyEgp')}</td>
                <td className="p-2">{l.installmentCount}</td>
                <td className="p-2 font-bold">{fromMoneyInt(l.remainingInt).toFixed(2)} {t('common.currencyEgp')}</td>
                <td className="p-2">{l.startMonth}</td>
                <td className="p-2">{hrStatusLabel(t, l.status)}</td>
                <td className="p-2">
                  {l.status === 'active' && (
                    <Button size="sm" variant="ghost" onClick={() => cancelLoanMut.mutate(l.id)}>
                      <Ban className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section
          title={t('hr.leavesTitle')}
          actions={<ExportDatasetMenu title={t('hr.leavesTitle')} />}
        >
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mb-3">
            <Select label={t('hr.employee')} value={leaveEmpId || firstEmpId} onChange={(e) => setLeaveEmpId(Number(e.target.value))}>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </Select>
            <Select label={t('hr.type')} value={leaveType} onChange={(e) => setLeaveType(e.target.value as typeof leaveType)}>
              <option value="annual">{t('hr.leaveAnnual')}</option>
              <option value="sick">{t('hr.leaveSick')}</option>
              <option value="unpaid">{t('hr.leaveUnpaid')}</option>
              <option value="emergency">{t('hr.leaveEmergency')}</option>
            </Select>
            <Input label={t('hr.daysCount')} type="number" min="1" value={daysCount} onChange={(e) => setDaysCount(e.target.value)} />
            <Input label={t('hr.from')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            <Input label={t('hr.to')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            <Input label={t('hr.reason')} value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} />
          </div>
          <div className="mb-3">
            <Button size="sm" onClick={() => createLeaveMut.mutate()} disabled={employees.length === 0}>
              <Plus className="w-4 h-4 ml-1" />{t('hr.submitLeave')}
            </Button>
          </div>
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.employee')}</th>
                <th className="p-2">{t('hr.type')}</th>
                <th className="p-2">{t('hr.days')}</th>
                <th className="p-2">{t('common.status')}</th>
                <th className="p-2">{t('hr.approve')}</th>
              </tr>
            </thead>
            <tbody>
              {(leavesQ.data ?? []).map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="p-2">{r.employeeName}</td>
                  <td className="p-2">{leaveTypeLabel(t, r.leaveType)}</td>
                  <td className="p-2">{r.daysCount}</td>
                  <td className="p-2">{hrStatusLabel(t, r.status)}</td>
                  <td className="p-2 flex gap-1">
                    {r.status === 'pending' && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => decideLeaveMut.mutate({ id: r.id, decision: 'approved' })}>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => decideLeaveMut.mutate({ id: r.id, decision: 'rejected' })}>
                          <X className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section
          title={t('hr.bonusPenaltyTitle', {
            month: AR_MONTH.format(new Date(`${month}-01T00:00:00`))
          })}
        >
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            <Select label={t('hr.employee')} value={bpEmpId || firstEmpId} onChange={(e) => setBpEmpId(Number(e.target.value))}>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </Select>
            <Select label={t('hr.type')} value={bpType} onChange={(e) => setBpType(e.target.value as typeof bpType)}>
              <option value="bonus">{t('hr.bonus')}</option>
              <option value="penalty">{t('hr.penalty')}</option>
            </Select>
            <Input label={t('hr.amount')} type="number" value={bpAmount} onChange={(e) => setBpAmount(e.target.value)} />
            <Input label={t('hr.reason')} value={bpReason} onChange={(e) => setBpReason(e.target.value)} />
          </div>
          <div className="mb-3">
            <Button size="sm" onClick={() => createBpMut.mutate()} disabled={!bpAmount || !bpReason.trim() || employees.length === 0}>
              <Plus className="w-4 h-4 ml-1" />{t('hr.addEntry')}
            </Button>
          </div>
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.employee')}</th>
                <th className="p-2">{t('hr.type')}</th>
                <th className="p-2">{t('hr.amount')}</th>
                <th className="p-2">{t('hr.reason')}</th>
                <th className="p-2">{t('common.delete')}</th>
              </tr>
            </thead>
            <tbody>
              {(bpQ.data ?? []).map((b) => (
                <tr key={b.id} className="border-b">
                  <td className="p-2">{b.employeeName}</td>
                  <td className="p-2">{b.entryType === 'bonus' ? t('hr.bonus') : t('hr.penaltyShort')}</td>
                  <td className="p-2 font-bold">{fromMoneyInt(b.amountInt).toFixed(2)} {t('common.currencyEgp')}</td>
                  <td className="p-2">{b.reason}</td>
                  <td className="p-2">
                    <Button size="sm" variant="ghost" onClick={() => deleteBpMut.mutate(b.id)}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title={t('hr.leaveAccrualTitle')} description={t('hr.leaveAccrualHint')}>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Button
              size="sm"
              onClick={() => accrualMut.mutate()}
              disabled={accrualMut.isPending}
            >
              <CalendarClock className="w-4 h-4 ml-1" />
              {t('hr.runAccrual', { month })}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => carryoverMut.mutate()}
              disabled={carryoverMut.isPending}
            >
              {t('hr.runCarryover')}
            </Button>
          </div>
          {(ledgerQ.data ?? []).length === 0 ? (
            <p className="text-xs text-text-muted">{t('hr.ledgerEmpty')}</p>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs text-right border-collapse">
                <thead>
                  <tr className="border-b text-text-muted">
                    <th className="p-2">{t('hr.employee')}</th>
                    <th className="p-2">{t('hr.ledgerType')}</th>
                    <th className="p-2">{t('hr.ledgerMonth')}</th>
                    <th className="p-2">{t('hr.ledgerDays')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(ledgerQ.data ?? []).slice(0, 200).map((row) => (
                    <tr key={row.id} className="border-b">
                      <td className="p-2">{row.employeeName}</td>
                      <td className="p-2">{t(`hr.ledgerTypes.${row.entryType}`)}</td>
                      <td className="p-2 tabular-nums">
                        {row.year}-{String(row.month).padStart(2, '0')}
                      </td>
                      <td className="p-2 tabular-nums font-semibold">
                        {(row.daysX100 / 100).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
    </div>
  )
}
