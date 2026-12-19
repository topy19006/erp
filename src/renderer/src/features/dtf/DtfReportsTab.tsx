import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDown } from 'lucide-react'
import { SectionExportBar } from '@renderer/components/shared/SectionExportBar'
import { Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

const REPORT_KINDS = [
  'order_profit',
  'profit_per_meter_customer',
  'packing_efficiency',
  'ink_powder_consumption',
  'spoiled_by_reason',
  'printer_cost_trend',
  'film_roll_usage',
  'customer_garment_reconciliation',
  'internal_vs_external_revenue'
] as const

type Kind = (typeof REPORT_KINDS)[number]

export function DtfReportsTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [kind, setKind] = useState<Kind>('order_profit')

  const q = useQuery({
    queryKey: ['dtf-report', kind],
    queryFn: () => window.api.getDtfReportData(kind)
  })

  const handleExport = async (format: 'excel' | 'pdf' | 'word') => {
    try {
      const res = await window.api.exportDtfReport(kind, format)
      if (!res.canceled) pushToast('success', t('common.exportedOk'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section
      title={q.data?.title ?? t('dtf.tabReports')}
      actions={
        <SectionExportBar
          actions={[
            {
              key: 'excel',
              label: t('export.excel'),
              icon: <FileDown className="w-3.5 h-3.5 ml-1" />,
              onClick: () => void handleExport('excel')
            },
            {
              key: 'pdf',
              label: t('export.pdf'),
              icon: <FileDown className="w-3.5 h-3.5 ml-1" />,
              onClick: () => void handleExport('pdf')
            },
            {
              key: 'word',
              label: t('export.word'),
              icon: <FileDown className="w-3.5 h-3.5 ml-1" />,
              onClick: () => void handleExport('word')
            }
          ]}
        />
      }
    >
      <div className="mb-4 max-w-sm">
        <Select label={t('dtf.chooseReport')} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {REPORT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`dtf.reports.${k}`)}
            </option>
          ))}
        </Select>
      </div>

      {q.data && (
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                {q.data.columns.map((c) => (
                  <th key={c.key} className="py-2 px-3">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.rows.map((r, idx) => (
                <tr key={idx} className="border-b border-border/40">
                  {q.data!.columns.map((c) => (
                    <td key={c.key} className="py-2 px-3 tabular-nums">{String(r[c.key] ?? '')}</td>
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
