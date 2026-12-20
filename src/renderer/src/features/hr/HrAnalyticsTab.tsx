import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import { Clock, Plus } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { fromMoneyInt } from '@shared/money'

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

  const saveShiftMut = useMutation({
    mutationFn: () =>
      window.api.saveHrShift({
        name: shiftName.trim(),
        startTime,
        endTime,
        graceMinutes: Number(graceMinutes) || 0,
        lateDeductionPerMinEgp: Number(lateDed) || 0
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
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  )
}
