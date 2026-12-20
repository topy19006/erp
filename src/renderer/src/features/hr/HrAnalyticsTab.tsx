import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import { CalendarOff, Clock, Plus, Trash2, UserCheck } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney, fromMoneyInt } from '@shared/money'
import { localIsoDate } from '@renderer/lib/format'
import type { EmployeeDto } from '@shared/contracts'

function cssVar(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

export function HrAnalyticsTab({ month }: { month: string }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const analyticsQ = useQuery({
    queryKey: ['hr-analytics', month],
    queryFn: () => window.api.getHrAnalytics(month)
  })
  const shiftsQ = useQuery({
    queryKey: ['hr-shifts'],
    queryFn: () => window.api.listHrShifts()
  })

  const [shiftName, setShiftName] = useState('')
  const [startTime, setStartTime] = useState('08:00')
  const [endTime, setEndTime] = useState('16:00')
  const [graceMinutes, setGraceMinutes] = useState('15')
  const [lateDed, setLateDed] = useState('0')
  const [earlyDed, setEarlyDed] = useState('0')

  const holidaysQ = useQuery({
    queryKey: ['hr-holidays'],
    queryFn: () => window.api.listHrHolidays()
  })
  const assignmentsQ = useQuery({
    queryKey: ['hr-employee-shifts'],
    queryFn: () => window.api.listEmployeeShifts()
  })
  const employeesQ = useQuery({
    queryKey: ['hr-employees'],
    queryFn: () => window.api.listEmployees()
  })

  const [holidayDate, setHolidayDate] = useState(localIsoDate())
  const [holidayName, setHolidayName] = useState('')
  const [assignEmpId, setAssignEmpId] = useState(0)
  const [assignShiftId, setAssignShiftId] = useState(0)
  const [assignFrom, setAssignFrom] = useState(localIsoDate())
  const [assignTo, setAssignTo] = useState('')
  const [assignWeekdays, setAssignWeekdays] = useState<number[]>([])
  const [gratuityEmpId, setGratuityEmpId] = useState(0)
  const [gratuityDate, setGratuityDate] = useState(localIsoDate())
  const [gratuity, setGratuity] = useState<
    Awaited<ReturnType<typeof window.api.previewHrGratuity>> | null
  >(null)
  const [tierRows, setTierRows] = useState<Array<{ upTo: string; days: string }>>([])
  const [tiersLoaded, setTiersLoaded] = useState(false)

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => window.api.listSettings()
  })
  const settingValue = (key: string): string =>
    (settingsQ.data ?? []).find((s) => s.key === key)?.value ?? ''

  useEffect(() => {
    if (tiersLoaded || !settingsQ.data) return
    const raw = settingValue('hr_gratuity_tiers_json').trim()
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Array<{ upToYears: number | null; daysPerYear: number }>
        setTierRows(
          parsed.map((t) => ({
            upTo: t.upToYears === null ? '' : String(t.upToYears),
            days: String(t.daysPerYear)
          }))
        )
      } catch {
        setTierRows([])
      }
    }
    setTiersLoaded(true)
  }, [settingsQ.data, tiersLoaded])

  const saveHolidayMut = useMutation({
    mutationFn: () => window.api.saveHrHoliday({ holidayDate, name: holidayName.trim() }),
    onSuccess: () => {
      pushToast('success', t('hr.holidaySaved'))
      setHolidayName('')
      void qc.invalidateQueries({ queryKey: ['hr-holidays'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteHolidayMut = useMutation({
    mutationFn: (id: number) => window.api.deleteHrHoliday(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['hr-holidays'] }),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const saveAssignmentMut = useMutation({
    mutationFn: () =>
      window.api.saveEmployeeShift({
        employeeId: assignEmpId,
        shiftId: assignShiftId,
        effectiveFrom: assignFrom,
        effectiveTo: assignTo,
        weekdays: assignWeekdays
      }),
    onSuccess: () => {
      pushToast('success', t('hr.assignmentSaved'))
      void qc.invalidateQueries({ queryKey: ['hr-employee-shifts'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteAssignmentMut = useMutation({
    mutationFn: (id: number) => window.api.deleteEmployeeShift(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['hr-employee-shifts'] }),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const saveTiersMut = useMutation({
    mutationFn: () =>
      window.api.updateSetting(
        'hr_gratuity_tiers_json',
        tierRows.length
          ? JSON.stringify(
              tierRows
                .filter((r) => r.days.trim() !== '')
                .map((r) => ({
                  upToYears: r.upTo.trim() === '' ? null : Number(r.upTo),
                  daysPerYear: Number(r.days)
                }))
            )
          : ''
      ),
    onSuccess: () => {
      pushToast('success', t('common.saved'))
      void qc.invalidateQueries({ queryKey: ['settings'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const previewGratuityMut = useMutation({
    mutationFn: () =>
      window.api.previewHrGratuity({ employeeId: gratuityEmpId, lastWorkDate: gratuityDate }),
    onSuccess: (data) => setGratuity(data),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const saveGratuityMut = useMutation({
    mutationFn: () =>
      window.api.saveHrEndOfService({ employeeId: gratuityEmpId, lastWorkDate: gratuityDate }),
    onSuccess: () => pushToast('success', t('hr.gratuitySaved')),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const saveShiftMut = useMutation({
    mutationFn: () =>
      window.api.saveHrShift({
        name: shiftName.trim(),
        startTime,
        endTime,
        graceMinutes: Number(graceMinutes) || 0,
        lateDeductionPerMinEgp: Number(lateDed) || 0,
        earlyLeaveDeductionPerMinEgp: Number(earlyDed) || 0
      }),
    onSuccess: () => {
      pushToast('success', t('hr.shiftSaved'))
      setShiftName('')
      void qc.invalidateQueries({ queryKey: ['hr-shifts'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deptChartRef = useRef<HTMLDivElement | null>(null)
  const attChartRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = deptChartRef.current
    const depts = analyticsQ.data?.payrollByDepartment ?? []
    if (!el || depts.length === 0) return
    const chart = echarts.init(el)
    const primary = cssVar('--primary', '#0b7a57')
    const textMuted = cssVar('--text-muted', '#6b7280')
    const border = cssVar('--border', '#e5e7eb')
    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: cssVar('--surface', '#ffffff'),
        borderColor: border,
        textStyle: { color: cssVar('--text', '#0f172a'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      grid: { left: 62, right: 16, top: 20, bottom: 28 },
      xAxis: {
        type: 'category',
        data: depts.map((d) => d.department),
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        axisLine: { lineStyle: { color: border } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        splitLine: { lineStyle: { color: border, type: 'dashed' } }
      },
      series: [
        {
          name: t('hr.netPayroll'),
          type: 'bar',
          data: depts.map((d) => d.netPayEgp ?? 0),
          itemStyle: { color: primary, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 38
        }
      ]
    })
    return () => chart.dispose()
  }, [analyticsQ.data])

  useEffect(() => {
    const el = attChartRef.current
    const att = analyticsQ.data?.attendanceByStatus ?? []
    if (!el || att.length === 0) return
    const chart = echarts.init(el)
    chart.setOption({
      color: [
        cssVar('--primary', '#0b7a57'),
        cssVar('--chart-muted-strong', '#9ca3af'),
        cssVar('--warning', '#b45309'),
        cssVar('--danger', '#dc2626'),
        cssVar('--success', '#0b7a57')
      ],
      tooltip: {
        trigger: 'item',
        backgroundColor: cssVar('--surface', '#ffffff'),
        borderColor: cssVar('--border', '#e5e7eb'),
        textStyle: { color: cssVar('--text', '#0f172a'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      legend: {
        textStyle: { color: cssVar('--text-muted', '#6b7280'), fontSize: 11 },
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8
      },
      series: [
        {
          type: 'pie',
          radius: '65%',
          data: att.map((a) => ({ name: a.status, value: a.cnt }))
        }
      ]
    })
    return () => chart.dispose()
  }, [analyticsQ.data])

  const a = analyticsQ.data

  return (
    <div className="space-y-4">
      {a && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">{t('hr.totalActive')}</div>
            <strong className="text-lg">
              <span dir="ltr">{a.totalEmployees} / {a.activeEmployees}</span>
            </strong>
          </div>
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">{t('hr.totalPayrollMonth', { month })}</div>
            <strong className="text-lg">
              {a.totalPayrollEgp === null ? '—' : `${a.totalPayrollEgp.toFixed(2)} ${t('common.currencyEgp')}`}
            </strong>
          </div>
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">{t('hr.activeLoans', { count: a.activeLoansCount })}</div>
            <strong className="text-lg">
              {a.activeLoansRemainingEgp === null
                ? '—'
                : `${a.activeLoansRemainingEgp.toFixed(2)} ${t('common.currencyEgp')}`}
            </strong>
          </div>
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">{t('hr.pendingLeaveRequests')}</div>
            <strong className="text-lg">{a.pendingLeavesCount}</strong>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section title={t('hr.payrollByDept')}>
          {(analyticsQ.data?.payrollByDepartment ?? []).length === 0 ? (
            <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-border text-[13px] text-text-muted">
              {t('common.noData')}
            </div>
          ) : (
            <div ref={deptChartRef} className="w-full h-60" />
          )}
        </Section>
        <Section title={t('hr.attendanceDistribution')}>
          {(analyticsQ.data?.attendanceByStatus ?? []).length === 0 ? (
            <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-border text-[13px] text-text-muted">
              {t('common.noData')}
            </div>
          ) : (
            <div ref={attChartRef} className="w-full h-60" />
          )}
        </Section>
      </div>

      <Section title={t('hr.shiftsTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
          <Input label={t('hr.shiftName')} value={shiftName} onChange={(e) => setShiftName(e.target.value)} />
          <Input label={t('hr.shiftStart')} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          <Input label={t('hr.shiftEnd')} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          <Input label={t('hr.graceMinutes')} type="number" value={graceMinutes} onChange={(e) => setGraceMinutes(e.target.value)} />
          <Input label={t('hr.lateDeductPerMinute')} type="number" step="0.1" value={lateDed} onChange={(e) => setLateDed(e.target.value)} />
          <Input label={t('hr.earlyLeaveDeductPerMinute')} type="number" step="0.1" value={earlyDed} onChange={(e) => setEarlyDed(e.target.value)} />
        </div>
        <div className="mb-3">
          <Button size="sm" onClick={() => saveShiftMut.mutate()} disabled={!shiftName.trim()}>
            <Plus className="w-4 h-4 ml-1" />{t('hr.addShift')}
          </Button>
        </div>
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b text-text-muted">
              <th className="p-2">{t('hr.shift')}</th>
              <th className="p-2">{t('hr.from')}</th>
              <th className="p-2">{t('hr.to')}</th>
              <th className="p-2">{t('hr.grace')}</th>
              <th className="p-2">{t('hr.lateDeduction')}</th>
              <th className="p-2">{t('hr.earlyLeaveDeduction')}</th>
            </tr>
          </thead>
          <tbody>
            {(shiftsQ.data ?? []).map((s) => (
              <tr key={s.id} className="border-b">
                <td className="p-2 font-semibold flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-primary" /> {s.name}
                </td>
                <td className="p-2">{s.startTime}</td>
                <td className="p-2">{s.endTime}</td>
                <td className="p-2">{s.graceMinutes} {t('hr.minutesShort')}</td>
                <td className="p-2">{fromMoneyInt(s.lateDeductionPerMinInt).toFixed(2)} {t('common.currencyEgp')}</td>
                <td className="p-2">{fromMoneyInt(s.earlyLeaveDeductionPerMinInt).toFixed(2)} {t('common.currencyEgp')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title={t('hr.holidaysTitle')} description={t('hr.holidaysHint')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <Input label={t('hr.holidayDate')} type="date" value={holidayDate} onChange={(e) => setHolidayDate(e.target.value)} />
          <Input label={t('hr.holidayName')} value={holidayName} onChange={(e) => setHolidayName(e.target.value)} />
          <div className="flex items-end">
            <Button
              size="sm"
              onClick={() => saveHolidayMut.mutate()}
              disabled={!holidayName.trim() || saveHolidayMut.isPending}
            >
              <CalendarOff className="w-4 h-4 ml-1" />
              {t('hr.addHoliday')}
            </Button>
          </div>
        </div>
        {(holidaysQ.data ?? []).length === 0 ? (
          <p className="text-xs text-text-muted">{t('common.noData')}</p>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.holidayDate')}</th>
                <th className="p-2">{t('hr.holidayName')}</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {(holidaysQ.data ?? []).map((h) => (
                <tr key={h.id} className="border-b">
                  <td className="p-2 tabular-nums">{h.holidayDate}</td>
                  <td className="p-2 font-semibold">{h.name}</td>
                  <td className="p-2">
                    <Button variant="ghost" size="sm" onClick={() => deleteHolidayMut.mutate(h.id)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('hr.assignmentsTitle')} description={t('hr.assignmentsHint')}>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-3">
          <Select
            label={t('hr.employee')}
            value={assignEmpId}
            onChange={(e) => setAssignEmpId(Number(e.target.value))}
          >
            <option value={0}>{t('hr.chooseEmployee')}</option>
            {(employeesQ.data ?? []).map((emp: EmployeeDto) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName}
              </option>
            ))}
          </Select>
          <Select
            label={t('hr.shift')}
            value={assignShiftId}
            onChange={(e) => setAssignShiftId(Number(e.target.value))}
          >
            <option value={0}>{t('hr.chooseShift')}</option>
            {(shiftsQ.data ?? []).map((sh) => (
              <option key={sh.id} value={sh.id}>
                {sh.name}
              </option>
            ))}
          </Select>
          <Input label={t('hr.fromDate')} type="date" value={assignFrom} onChange={(e) => setAssignFrom(e.target.value)} />
          <Input label={t('hr.toDate')} type="date" value={assignTo} onChange={(e) => setAssignTo(e.target.value)} />
          <div className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">{t('hr.weekdays')}</span>
            <div className="flex flex-wrap gap-1">
              {[6, 0, 1, 2, 3, 4, 5].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() =>
                    setAssignWeekdays((prev) =>
                      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
                    )
                  }
                  className={`px-2 h-7 rounded-lg border text-[11px] ${
                    assignWeekdays.includes(d)
                      ? 'bg-primary text-white border-primary'
                      : 'bg-surface border-border-strong text-text'
                  }`}
                >
                  {t(`hr.weekdayShort.${d}`)}
                </button>
              ))}
            </div>
            <span className="text-text-muted">{t('hr.weekdaysHint')}</span>
          </div>
          <div className="flex items-end">
            <Button
              size="sm"
              onClick={() => saveAssignmentMut.mutate()}
              disabled={assignEmpId === 0 || assignShiftId === 0 || saveAssignmentMut.isPending}
            >
              <UserCheck className="w-4 h-4 ml-1" />
              {t('hr.addAssignment')}
            </Button>
          </div>
        </div>
        {(assignmentsQ.data ?? []).length === 0 ? (
          <p className="text-xs text-text-muted">{t('common.noData')}</p>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.employee')}</th>
                <th className="p-2">{t('hr.shift')}</th>
                <th className="p-2">{t('hr.fromDate')}</th>
                <th className="p-2">{t('hr.toDate')}</th>
                <th className="p-2">{t('hr.weekdays')}</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {(assignmentsQ.data ?? []).map((a) => (
                <tr key={a.id} className="border-b">
                  <td className="p-2 font-semibold">{a.employeeName}</td>
                  <td className="p-2">
                    {a.shiftName} · {a.startTime} - {a.endTime}
                  </td>
                  <td className="p-2 tabular-nums">{a.effectiveFrom || '—'}</td>
                  <td className="p-2 tabular-nums">{a.effectiveTo || '—'}</td>
                  <td className="p-2">
                    {a.weekdays.length === 0
                      ? t('hr.allDays')
                      : a.weekdays.map((d) => t(`hr.weekdayShort.${d}`)).join(' · ')}
                  </td>
                  <td className="p-2">
                    <Button variant="ghost" size="sm" onClick={() => deleteAssignmentMut.mutate(a.id)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('hr.gratuityTiersTitle')} description={t('hr.gratuityTiersHint')}>
        <div className="flex flex-col gap-2 mb-3">
          {tierRows.map((row, i) => (
            <div key={i} className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end">
              <Input
                label={t('hr.upToYears')}
                value={row.upTo}
                onChange={(e) =>
                  setTierRows((prev) => prev.map((r, j) => (j === i ? { ...r, upTo: e.target.value } : r)))
                }
              />
              <Input
                label={t('hr.daysPerYear')}
                value={row.days}
                onChange={(e) =>
                  setTierRows((prev) => prev.map((r, j) => (j === i ? { ...r, days: e.target.value } : r)))
                }
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setTierRows((prev) => prev.filter((_, j) => j !== i))}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          ))}
        </div>
        <p className="text-xs text-text-muted mb-3">{t('hr.gratuityTiersUnlimited')}</p>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setTierRows((prev) => [...prev, { upTo: '', days: '' }])}
          >
            <Plus className="w-4 h-4 ml-1" />
            {t('hr.addTier')}
          </Button>
          <Button size="sm" onClick={() => saveTiersMut.mutate()} disabled={saveTiersMut.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </Section>

      <Section title={t('hr.gratuityTitle')} description={t('hr.gratuityHint')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <Select
            label={t('hr.employee')}
            value={gratuityEmpId}
            onChange={(e) => {
              setGratuityEmpId(Number(e.target.value))
              setGratuity(null)
            }}
          >
            <option value={0}>{t('hr.chooseEmployee')}</option>
            {(employeesQ.data ?? []).map((emp: EmployeeDto) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName}
              </option>
            ))}
          </Select>
          <Input label={t('hr.lastWorkDate')} type="date" value={gratuityDate} onChange={(e) => setGratuityDate(e.target.value)} />
          <div className="flex items-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => previewGratuityMut.mutate()}
              disabled={gratuityEmpId === 0 || previewGratuityMut.isPending}
            >
              {t('hr.calculate')}
            </Button>
            <Button
              size="sm"
              onClick={() => saveGratuityMut.mutate()}
              disabled={gratuityEmpId === 0 || !gratuity?.configured || saveGratuityMut.isPending}
            >
              {t('hr.saveEndOfService')}
            </Button>
          </div>
        </div>
        {gratuity && (
          <div className="rounded-xl border border-border bg-surface-subtle p-3 text-xs flex flex-col gap-2">
            <div className="flex justify-between">
              <span className="text-text-muted">{t('hr.serviceYears')}</span>
              <strong className="tabular-nums">{gratuity.serviceYears.toFixed(2)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">{t('hr.gratuityWage')}</span>
              <strong className="tabular-nums">{formatMoney(gratuity.wageInt)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">{t('hr.gratuityAmount')}</span>
              <strong className="tabular-nums text-primary">{formatMoney(gratuity.amountInt)}</strong>
            </div>
            {!gratuity.configured && (
              <p className="text-warning">{t('hr.gratuityNotConfigured')}</p>
            )}
          </div>
        )}
      </Section>
    </div>
  )
}
