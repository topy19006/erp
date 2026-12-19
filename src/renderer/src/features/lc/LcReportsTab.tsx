import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { SectionExportBar } from '@renderer/components/shared/SectionExportBar'
import { Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

const REPORT_KINDS = [
  'job_profitability',
  'profit_per_machine_hour_customer',
  'nesting_efficiency',
  'remnant_stock_value',
  'material_consumption_sku',
  'spoilage_by_reason',
  'machine_utilization_life',
  'customer_custody_reconciliation',
  'internal_vs_external_revenue',
] as const

type ReportKind = (typeof REPORT_KINDS)[number]

export function LcReportsTab() {
  const { t } = useTranslation()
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
      <Section
        title={t('lc.reportsTitle')}
        actions={
          <SectionExportBar
            actions={[
              {
                key: 'excel',
                label: t('lc.exportExcel'),
                icon: <FileSpreadsheet className="w-4 h-4 ml-1" />,
                onClick: () => void window.api.exportLcReport(kind, 'xlsx')
              },
              {
                key: 'pdf',
                label: t('lc.exportPdf'),
                icon: <FileDown className="w-4 h-4 ml-1" />,
                onClick: () => void window.api.exportLcReport(kind, 'pdf')
              },
              {
                key: 'word',
                label: t('lc.exportWord'),
                icon: <FileDown className="w-4 h-4 ml-1" />,
                onClick: () => void window.api.exportLcReport(kind, 'word')
              }
            ]}
          />
        }
      >
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <Select label={t('lc.reportKind')} value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
            {REPORT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`lc.reports.${k}`)}
              </option>
            ))}
          </Select>
        </div>

        {(payload?.chartSeries?.length ?? 0) > 0 && (
          <div ref={chartRef} className="w-full h-64 mb-4 border rounded-lg bg-surface" />
        )}

        {payload && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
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
