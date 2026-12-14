import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Plus, Trash2, X } from 'lucide-react'
import type { EmployeeDto } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function HrLeavesLoansTab({
  employees,
  month
}: {
  employees: EmployeeDto[]
  month: string
}) {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = new Date().toISOString().slice(0, 10)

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
      pushToast('success', 'تم تسجيل السلفة وتوليد الأقساط')
      setLoanAmount('')
      void qc.invalidateQueries({ queryKey: ['hr-loans'] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const cancelLoanMut = useMutation({
    mutationFn: (id: number) => window.api.cancelHrLoan(id, 'إلغاء من شاشة الموارد البشرية'),
    onSuccess: () => {
      pushToast('success', 'تم إلغاء السلفة')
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
      pushToast('success', 'تم تسجيل طلب الإجازة')
      setLeaveReason('')
      void qc.invalidateQueries({ queryKey: ['hr-leaves'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const decideLeaveMut = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: 'approved' | 'rejected' }) =>
      window.api.decideHrLeaveRequest(id, decision),
    onSuccess: () => {
      pushToast('success', 'تم تحديث حالة الإجازة')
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
      pushToast('success', 'تم حفظ البند الشهري')
      setBpAmount('')
      setBpReason('')
      void qc.invalidateQueries({ queryKey: ['hr-bp', month] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteBpMut = useMutation({
    mutationFn: (id: number) => window.api.deleteHrBonusPenalty(id),
    onSuccess: () => {
      pushToast('success', 'تم الحذف')
      void qc.invalidateQueries({ queryKey: ['hr-bp', month] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <Section title="السلف والقروض الشهرية (مع جدولة الأقساط)">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
          <Select label="الموظف" value={loanEmpId || firstEmpId} onChange={(e) => setLoanEmpId(Number(e.target.value))}>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.fullName}
              </option>
            ))}
          </Select>
          <Input label="المبلغ" type="number" value={loanAmount} onChange={(e) => setLoanAmount(e.target.value)} />
          <Input label="عدد الأقساط" type="number" min="1" value={loanInstCount} onChange={(e) => setLoanInstCount(e.target.value)} />
          <Select label="الصرف من الخزينة/البنك" value={loanBoxId} onChange={(e) => setLoanBoxId(Number(e.target.value))}>
            <option value={0}>بدون قيد خزينة (تسجيل فقط)</option>
            {(boxesQ.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <div className="flex items-end">
            <Button size="sm" onClick={() => createLoanMut.mutate()} disabled={!loanAmount || employees.length === 0}>
              <Plus className="w-4 h-4 ml-1" /> تسجيل سلفة
            </Button>
          </div>
        </div>
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b text-text-muted">
              <th className="p-2">الموظف</th>
              <th className="p-2">الإجمالي</th>
              <th className="p-2">الأقساط</th>
              <th className="p-2">المتبقي</th>
              <th className="p-2">بداية الخصم</th>
              <th className="p-2">الحالة</th>
              <th className="p-2">إجراء</th>
            </tr>
          </thead>
          <tbody>
            {(loansQ.data ?? []).map((l) => (
              <tr key={l.id} className="border-b">
                <td className="p-2 font-semibold">{l.employeeName}</td>
                <td className="p-2">{fromMoneyInt(l.amountInt).toFixed(2)} ج.م</td>
                <td className="p-2">{l.installmentCount}</td>
                <td className="p-2 font-bold">{fromMoneyInt(l.remainingInt).toFixed(2)} ج.م</td>
                <td className="p-2">{l.startMonth}</td>
                <td className="p-2">{l.status}</td>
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
        <Section title="طلبات الإجازات">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mb-3">
            <Select label="الموظف" value={leaveEmpId || firstEmpId} onChange={(e) => setLeaveEmpId(Number(e.target.value))}>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </Select>
            <Select label="النوع" value={leaveType} onChange={(e) => setLeaveType(e.target.value as typeof leaveType)}>
              <option value="annual">سنوية</option>
              <option value="sick">مرضية</option>
              <option value="unpaid">بدون أجر</option>
              <option value="emergency">عارضة</option>
            </Select>
            <Input label="عدد الأيام" type="number" min="1" value={daysCount} onChange={(e) => setDaysCount(e.target.value)} />
            <Input label="من" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            <Input label="إلى" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            <Input label="السبب" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} />
          </div>
          <div className="mb-3">
            <Button size="sm" onClick={() => createLeaveMut.mutate()} disabled={employees.length === 0}>
              <Plus className="w-4 h-4 ml-1" /> تقديم طلب إجازة
            </Button>
          </div>
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">الموظف</th>
                <th className="p-2">النوع</th>
                <th className="p-2">الأيام</th>
                <th className="p-2">الحالة</th>
                <th className="p-2">اعتماد</th>
              </tr>
            </thead>
            <tbody>
              {(leavesQ.data ?? []).map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="p-2">{r.employeeName}</td>
                  <td className="p-2">{r.leaveType}</td>
                  <td className="p-2">{r.daysCount}</td>
                  <td className="p-2">{r.status}</td>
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

        <Section title={`المكافآت والجزاءات (${month})`}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            <Select label="الموظف" value={bpEmpId || firstEmpId} onChange={(e) => setBpEmpId(Number(e.target.value))}>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </Select>
            <Select label="النوع" value={bpType} onChange={(e) => setBpType(e.target.value as typeof bpType)}>
              <option value="bonus">مكافأة</option>
              <option value="penalty">جزاء / خصم</option>
            </Select>
            <Input label="المبلغ" type="number" value={bpAmount} onChange={(e) => setBpAmount(e.target.value)} />
            <Input label="السبب" value={bpReason} onChange={(e) => setBpReason(e.target.value)} />
          </div>
          <div className="mb-3">
            <Button size="sm" onClick={() => createBpMut.mutate()} disabled={!bpAmount || !bpReason.trim() || employees.length === 0}>
              <Plus className="w-4 h-4 ml-1" /> إضافة بند
            </Button>
          </div>
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">الموظف</th>
                <th className="p-2">النوع</th>
                <th className="p-2">المبلغ</th>
                <th className="p-2">السبب</th>
                <th className="p-2">حذف</th>
              </tr>
            </thead>
            <tbody>
              {(bpQ.data ?? []).map((b) => (
                <tr key={b.id} className="border-b">
                  <td className="p-2">{b.employeeName}</td>
                  <td className="p-2">{b.entryType === 'bonus' ? 'مكافأة' : 'جزاء'}</td>
                  <td className="p-2 font-bold">{fromMoneyInt(b.amountInt).toFixed(2)} ج.م</td>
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
      </div>
    </div>
  )
}
