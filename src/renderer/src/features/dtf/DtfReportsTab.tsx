import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDown } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

const REPORT_KINDS = [
  ['order_profit', 'ربحية الأوامر (تقديري مقابل فعلي)'],
  ['profit_per_meter_customer', 'الربح لكل متر ولكل عميل'],
  ['packing_efficiency', 'كفاءة التعشيش وتكلفة الفيلم المفقود'],
  ['ink_powder_consumption', 'استهلاك الحبر والبودرة'],
  ['spoiled_by_reason', 'الأمتار التالفة حسب السبب'],
  ['printer_cost_trend', 'أداء وتكلفة الطابعة عبر الزمن'],
  ['film_roll_usage', 'رصيد واستخدام رولات الفيلم'],
  ['customer_garment_reconciliation', 'تسوية أمانة تيشيرتات العملاء'],
  ['internal_vs_external_revenue', 'الإيراد الداخلي مقابل الخارجي (مع المقاصة)']
] as const

type Kind = (typeof REPORT_KINDS)[number][0]

export function DtfReportsTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [kind, setKind] = useState<Kind>('order_profit')

  const q = useQuery({
    queryKey: ['dtf-report', kind],
    queryFn: () => window.api.getDtfReportData(kind)
  })

  const handleExport = async (format: 'excel' | 'pdf') => {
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
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void handleExport('excel')}>
            <FileDown className="w-3.5 h-3.5 ml-1" /> Excel
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleExport('pdf')}>
            <FileDown className="w-3.5 h-3.5 ml-1" /> PDF
          </Button>
        </div>
      }
    >
      <div className="mb-4 max-w-sm">
        <Select label="اختر التقرير" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {REPORT_KINDS.map(([k, lbl]) => (
            <option key={k} value={k}>{lbl}</option>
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
