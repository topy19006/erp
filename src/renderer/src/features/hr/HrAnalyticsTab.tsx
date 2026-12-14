import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as echarts from 'echarts'
import { Clock, Plus } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { fromMoneyInt } from '@shared/money'

export function HrAnalyticsTab({ month }: { month: string }) {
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
      pushToast('success', 'تم حفظ الوردية بنجاح')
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
    chart.setOption({
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: depts.map((d) => d.department) },
      yAxis: { type: 'value' },
      series: [
        {
          name: 'صافي الرواتب',
          type: 'bar',
          data: depts.map((d) => d.netPayEgp ?? 0),
          itemStyle: { color: '#2563eb' }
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
      tooltip: { trigger: 'item' },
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
            <div className="text-text-muted text-xs">إجمالي / النشطين</div>
            <strong className="text-lg">
              {a.totalEmployees} / {a.activeEmployees}
            </strong>
          </div>
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">إجمالي رواتب ({month})</div>
            <strong className="text-lg">
              {a.totalPayrollEgp === null ? '—' : `${a.totalPayrollEgp.toFixed(2)} ج.م`}
            </strong>
          </div>
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">السلف القائمة ({a.activeLoansCount})</div>
            <strong className="text-lg">
              {a.activeLoansRemainingEgp === null
                ? '—'
                : `${a.activeLoansRemainingEgp.toFixed(2)} ج.م`}
            </strong>
          </div>
          <div className="p-3 bg-surface border border-border rounded-xl">
            <div className="text-text-muted text-xs">طلبات الإجازة المعلقة</div>
            <strong className="text-lg">{a.pendingLeavesCount}</strong>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section title="تكلفة الرواتب حسب القسم">
          <div ref={deptChartRef} className="w-full h-60" />
        </Section>
        <Section title="توزيع حالات الحضور الشهري">
          <div ref={attChartRef} className="w-full h-60" />
        </Section>
      </div>

      <Section title="إدارة الورديات وسياسات التأخير">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
          <Input label="اسم الوردية" value={shiftName} onChange={(e) => setShiftName(e.target.value)} />
          <Input label="بداية الوردية" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          <Input label="نهاية الوردية" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          <Input label="فترة السماح (دقيقة)" type="number" value={graceMinutes} onChange={(e) => setGraceMinutes(e.target.value)} />
          <Input label="خصم الدقيقة (ج.م)" type="number" step="0.1" value={lateDed} onChange={(e) => setLateDed(e.target.value)} />
        </div>
        <div className="mb-3">
          <Button size="sm" onClick={() => saveShiftMut.mutate()} disabled={!shiftName.trim()}>
            <Plus className="w-4 h-4 ml-1" /> إضافة وردية
          </Button>
        </div>
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b text-text-muted">
              <th className="p-2">الوردية</th>
              <th className="p-2">من</th>
              <th className="p-2">إلى</th>
              <th className="p-2">السماح</th>
              <th className="p-2">خصم الدقيقة</th>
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
                <td className="p-2">{s.graceMinutes} د</td>
                <td className="p-2">{fromMoneyInt(s.lateDeductionPerMinInt).toFixed(2)} ج.م</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  )
}
