import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as echarts from 'echarts'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

const REPORT_OPTIONS = [
  { value: 'top_customers', label: 'أعلى العملاء مبيعاً وربحية' },
  { value: 'customer_ranking_over_time', label: 'ترتيب العملاء عبر الزمن' },
  { value: 'receivables_by_customer', label: 'المستحقات حسب العميل' },
  { value: 'dormant_customers', label: 'العملاء الخاملون' },
  { value: 'sales_by_department', label: 'المبيعات حسب القسم لكل عميل' },
  { value: 'custody_held_by_customer', label: 'العهدة المحتفظ بها لكل عميل' },
  { value: 'payment_behavior', label: 'سلوك السداد (متوسط أيام السداد)' }
] as const

type ReportKind = (typeof REPORT_OPTIONS)[number]['value']

export function CustomerReportsTab() {
  const [kind, setKind] = useState<ReportKind>('top_customers')
  const reportQ = useQuery({
    queryKey: ['cus-report', kind],
    queryFn: () => window.api.getCustomerReport(kind)
  })
  const chartRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = chartRef.current
    const series = reportQ.data?.chartSeries ?? []
    if (!el || series.length === 0) return
    const chart = echarts.init(el)
    chart.setOption({
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: series.map((s) => s.name) },
      yAxis: { type: 'value' },
      series: [{ type: 'bar', data: series.map((s) => s.value), itemStyle: { color: '#1d4ed8' } }]
    })
    return () => chart.dispose()
  }, [reportQ.data])

  const payload = reportQ.data

  return (
    <Section title="تقارير العملاء والتحليلات">
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <Select label="التقرير" value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
          {REPORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Button variant="secondary" onClick={() => void window.api.exportCustomerReport(kind, 'xlsx')}>
          <FileSpreadsheet className="w-4 h-4 ml-1" /> Excel
        </Button>
        <Button variant="secondary" onClick={() => void window.api.exportCustomerReport(kind, 'pdf')}>
          <FileDown className="w-4 h-4 ml-1" /> PDF
        </Button>
      </div>

      {(payload?.chartSeries?.length ?? 0) > 0 && (
        <div ref={chartRef} className="w-full h-64 mb-4 border rounded-lg bg-white" />
      )}

      {payload && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                {payload.columns.map((c) => (
                  <th key={c.key} className="p-2">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payload.rows.map((r, i) => (
                <tr key={i} className="border-b border-slate-100">
                  {payload.columns.map((c) => (
                    <td key={c.key} className="p-2">
                      {String(r[c.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}
