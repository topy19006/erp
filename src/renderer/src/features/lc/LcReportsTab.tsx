import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as echarts from 'echarts'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

const REPORT_OPTIONS = [
  { value: 'job_profitability', label: 'ربحية الأوامر (التقديري مقابل الفعلي)' },
  { value: 'profit_per_machine_hour_customer', label: 'الربح لكل ساعة ماكينة ولكل عميل' },
  { value: 'nesting_efficiency', label: 'كفاءة التعشيش وتكلفة الهدر' },
  { value: 'remnant_stock_value', label: 'مخزون البواقي وقيمته' },
  { value: 'material_consumption_sku', label: 'استهلاك الخامات حسب SKU' },
  { value: 'spoilage_by_reason', label: 'الهالك والتالف حسب السبب' },
  { value: 'machine_utilization_life', label: 'استغلال الماكينات والعمر المتبقي' },
  { value: 'customer_custody_reconciliation', label: 'تسوية عهدة خامات العملاء' },
  { value: 'internal_vs_external_revenue', label: 'الإيراد الداخلي مقابل الخارجي' }
] as const

type ReportKind = (typeof REPORT_OPTIONS)[number]['value']

export function LcReportsTab() {
  const [kind, setKind] = useState<ReportKind>('job_profitability')
  const reportQ = useQuery({
    queryKey: ['lc-report', kind],
    queryFn: () => window.api.getLcReport(kind)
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
      series: [{ type: 'bar', data: series.map((s) => s.value), itemStyle: { color: '#0f766e' } }]
    })
    return () => chart.dispose()
  }, [reportQ.data])

  const payload = reportQ.data

  return (
    <div className="space-y-4">
      <Section title="تقارير قسم القص والنقش">
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <Select label="نوع التقرير" value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
            {REPORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          <Button variant="secondary" onClick={() => void window.api.exportLcReport(kind, 'xlsx')}>
            <FileSpreadsheet className="w-4 h-4 ml-1" /> تصدير Excel
          </Button>
          <Button variant="secondary" onClick={() => void window.api.exportLcReport(kind, 'pdf')}>
            <FileDown className="w-4 h-4 ml-1" /> تصدير PDF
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
    </div>
  )
}
