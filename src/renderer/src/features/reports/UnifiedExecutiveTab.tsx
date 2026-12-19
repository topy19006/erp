import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as echarts from 'echarts'
import { FileDown, FileSpreadsheet, Layers } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { localIsoDate } from '@renderer/lib/format'

export function UnifiedExecutiveTab() {
  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [department, setDepartment] = useState('')
  const [includeElim, setIncludeElim] = useState(true)
  const [drillDept, setDrillDept] = useState<string | null>(null)

  const repQ = useQuery({
    queryKey: ['unified-exec-report', fromDate, toDate, department, includeElim],
    queryFn: () =>
      window.api.getUnifiedExecutiveReport({
        fromDate,
        toDate,
        department: department || undefined,
        includeElimination: includeElim
      })
  })

  const drillQ = useQuery({
    queryKey: ['unified-dept-drilldown', drillDept, fromDate, toDate],
    enabled: Boolean(drillDept),
    queryFn: () =>
      window.api.getDepartmentOrdersDrilldown({
        department: drillDept!,
        fromDate,
        toDate
      })
  })

  const chartRef = useRef<HTMLDivElement | null>(null)
  const trendChartRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = chartRef.current
    const depts = repQ.data?.departments ?? []
    if (!el || depts.length === 0) return
    const chart = echarts.init(el)
    chart.setOption({
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: depts.map((d) => d.department) },
      yAxis: { type: 'value' },
      series: [
        { name: 'الإيراد', type: 'bar', data: depts.map((d) => d.revenueEgp), itemStyle: { color: '#2563eb' } },
        { name: 'الربح', type: 'bar', data: depts.map((d) => d.profitEgp ?? 0), itemStyle: { color: '#16a34a' } }
      ]
    })
    return () => chart.dispose()
  }, [repQ.data])

  useEffect(() => {
    const el = trendChartRef.current
    const trend = repQ.data?.monthlyTrend ?? []
    if (!el || trend.length === 0) return
    const chart = echarts.init(el)
    chart.setOption({
      tooltip: { trigger: 'axis' },
      legend: { data: ['الإيراد', 'المصروفات', 'الصافي'] },
      xAxis: { type: 'category', data: trend.map((m) => m.month) },
      yAxis: { type: 'value' },
      series: [
        { name: 'الإيراد', type: 'bar', data: trend.map((m) => m.revenueEgp), itemStyle: { color: '#3b82f6' } },
        { name: 'المصروفات', type: 'bar', data: trend.map((m) => m.expensesEgp), itemStyle: { color: '#f59e0b' } },
        { name: 'الصافي', type: 'line', data: trend.map((m) => m.netEgp ?? 0), itemStyle: { color: '#10b981' } }
      ]
    })
    return () => chart.dispose()
  }, [repQ.data])

  const rep = repQ.data

  return (
    <div className="space-y-4">
      <Section title="مركز التقارير التنفيذي الموحد (كافة الأقسام + الأستاذ العام)">
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <Input label="من" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input label="إلى" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <Select label="القسم" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">كل الأقسام</option>
            <option value="sewing">الخياطة</option>
            <option value="silkscreen">السلك سكرين</option>
            <option value="dtf">DTF</option>
            <option value="lc">القص والنقش</option>
          </Select>
          <label className="flex items-center gap-2 text-xs pb-2">
            <input type="checkbox" checked={includeElim} onChange={(e) => setIncludeElim(e.target.checked)} />
            تضمين المقاصة الداخلية
          </label>
          <Button
            variant="secondary"
            onClick={() =>
              void window.api.exportUnifiedReport(
                { fromDate, toDate, department: department || undefined, includeElimination: includeElim },
                'xlsx'
              )
            }
          >
            <FileSpreadsheet className="w-4 h-4 ml-1" /> Excel
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              void window.api.exportUnifiedReport(
                { fromDate, toDate, department: department || undefined, includeElimination: includeElim },
                'pdf'
              )
            }
          >
            <FileDown className="w-4 h-4 ml-1" /> PDF
          </Button>
          <Button
            onClick={() =>
              void window.api.exportExecutiveExcelPack({
                fromDate,
                toDate,
                department: department || undefined,
                includeElimination: includeElim
              })
            }
          >
            <Layers className="w-4 h-4 ml-1" /> الحزمة التنفيذية (Excel متعدد)
          </Button>
        </div>

        {rep && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="p-3 bg-slate-50 border rounded-lg">
                صافي الدخل (الأستاذ):{' '}
                <strong>{rep.incomeStatement ? `${rep.incomeStatement.netIncomeEgp.toFixed(2)} ج.م` : '—'}</strong>
                <div className="text-xs text-slate-500 mt-1">
                  نمو الإيراد (PoP): {rep.popComparison.revenueChangePct > 0 ? '+' : ''}
                  {rep.popComparison.revenueChangePct}%
                </div>
              </div>
              <div className="p-3 bg-slate-50 border rounded-lg">
                إجمالي المصروفات: <strong>{rep.expenses.totalEgp.toFixed(2)} ج.م</strong>
                <div className="text-xs text-slate-500 mt-1">
                  تغير المصروفات (PoP): {rep.popComparison.expensesChangePct > 0 ? '+' : ''}
                  {rep.popComparison.expensesChangePct}%
                </div>
              </div>
              <div className="p-3 bg-slate-50 border rounded-lg">
                تقييم المخزون المملوك:{' '}
                <strong>
                  {rep.inventoryWidgets.valuationTotalEgp === null
                    ? '—'
                    : `${rep.inventoryWidgets.valuationTotalEgp} ج.م`}
                </strong>
              </div>
              <div className="p-3 bg-slate-50 border rounded-lg">
                ذمم العملاء:{' '}
                <strong>{rep.totalReceivablesEgp === null ? '—' : `${rep.totalReceivablesEgp.toFixed(2)} ج.م`}</strong>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div ref={chartRef} className="w-full h-64 border rounded-lg bg-white" />
              <div ref={trendChartRef} className="w-full h-64 border rounded-lg bg-white" />
            </div>

            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b text-slate-600">
                  <th className="p-2">القسم</th>
                  <th className="p-2">عدد الأوامر</th>
                  <th className="p-2">الإيراد (ج.م)</th>
                  <th className="p-2">التكلفة الفعلية</th>
                  <th className="p-2">الربح</th>
                </tr>
              </thead>
              <tbody>
                {rep.departments.map((d) => (
                  <tr
                    key={d.department}
                    className="border-b hover:bg-slate-50 cursor-pointer"
                    onClick={() => setDrillDept(d.department)}
                    title="اضغط لعرض تفاصيل أوامر القسم"
                  >
                    <td className="p-2 font-bold text-blue-700 underline">{d.department}</td>
                    <td className="p-2">{d.orderCount}</td>
                    <td className="p-2">{d.revenueEgp.toFixed(2)}</td>
                    <td className="p-2">{d.actCostEgp === null ? '—' : d.actCostEgp.toFixed(2)}</td>
                    <td className="p-2 font-bold">{d.profitEgp === null ? '—' : d.profitEgp.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {drillDept && (
              <div className="p-3 border rounded-lg bg-slate-50 space-y-2">
                <div className="flex items-center justify-between">
                  <strong className="text-sm">تفاصيل أوامر قسم: {drillDept}</strong>
                  <Button size="sm" variant="ghost" onClick={() => setDrillDept(null)}>
                    إغلاق
                  </Button>
                </div>
                <table className="w-full text-xs text-right border-collapse bg-white">
                  <thead>
                    <tr className="border-b text-slate-600">
                      <th className="p-2">رقم الأمر</th>
                      <th className="p-2">العميل</th>
                      <th className="p-2">الحالة</th>
                      <th className="p-2">الكمية</th>
                      <th className="p-2">سعر البيع</th>
                      <th className="p-2">الربح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(drillQ.data ?? []).map((o) => (
                      <tr key={o.id} className="border-b">
                        <td className="p-2 font-mono">{o.orderNumber}</td>
                        <td className="p-2">{o.customerName}</td>
                        <td className="p-2">{o.status}</td>
                        <td className="p-2">{o.qty}</td>
                        <td className="p-2">{o.sellingPriceEgp.toFixed(2)}</td>
                        <td className="p-2 font-bold">{o.profitEgp === null ? '—' : o.profitEgp.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Section>
    </div>
  )
}
