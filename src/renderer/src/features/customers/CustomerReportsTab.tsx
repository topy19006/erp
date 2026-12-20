import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import * as echarts from 'echarts'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

const REPORT_KINDS = [
  'top_customers',
  'customer_ranking_over_time',
  'receivables_by_customer',
  'dormant_customers',
  'sales_by_department',
  'custody_held_by_customer',
  'payment_behavior',
  'receivables_aging',
] as const

type ReportKind = (typeof REPORT_KINDS)[number]

export function CustomerReportsTab() {
  const { t } = useTranslation()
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
    const css = (name: string, fallback: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
    const primary = css('--primary', '#0b7a57')
    const textMuted = css('--text-muted', '#6b7280')
    const border = css('--border', '#e5e7eb')
    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: css('--surface', '#ffffff'),
        borderColor: border,
        textStyle: { color: css('--text', '#0f172a'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      grid: { left: 62, right: 16, top: 20, bottom: 44 },
      xAxis: {
        type: 'category',
        data: series.map((s) => s.name),
        axisLabel: {
          color: textMuted,
          fontSize: 11,
          interval: 0,
          fontFamily: 'IBM Plex Sans Arabic'
        },
        axisLine: { lineStyle: { color: border } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        splitLine: { lineStyle: { color: border, type: 'dashed' } }
      },
      series: [
        {
          type: 'bar',
          data: series.map((s) => s.value),
          itemStyle: { color: primary, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 40
        }
      ]
    })
    return () => chart.dispose()
  }, [reportQ.data])

  const payload = reportQ.data

  return (
    <Section title={t('parties.reportsTitle')}>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <Select label={t('parties.reportKind')} value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
          {REPORT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`parties.reports.${k}`)}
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
                  {payload.columns.map((c) => {
                    const raw = r[c.key]
                    const isNum = typeof raw === 'number'
                    return (
                      <td key={c.key} className="p-2">
                        {isNum ? (
                          <span dir="ltr" className="tabular-nums">
                            {new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(raw)}
                          </span>
                        ) : (
                          String(raw ?? '—')
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}
