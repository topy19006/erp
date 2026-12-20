import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Download, FileSpreadsheet } from 'lucide-react'
import { formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * إقرار ض.ق.م: ملخص الفترة + توزيع شهري + تصدير PDF/Excel بالشكل اللي
 * المصلحة بتقبله (بيانات المنشأة، الرقم التسجيلي، النشاط، والمرجع القانوني).
 * النسبة والبيانات كلها من الإعدادات، والشاشة بتعرض المرجع القانوني المطبّق.
 */
export function VatReturnTab({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [busy, setBusy] = useState(false)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['vat-return', fromDate, toDate],
    queryFn: () => window.api.getVatReturn({ fromDate, toDate })
  })

  async function exportAs(format: 'pdf' | 'xlsx'): Promise<void> {
    setBusy(true)
    try {
      const res = await window.api.exportVatReturn({ fromDate, toDate, format })
      if (!res.canceled) pushToast('success', t('export.done'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const missingCompany = data && (!data.company.taxId || !data.company.activity)

  return (
    <div className="space-y-4">
      <Section title={t('vatReturn.title')} description={t('vatReturn.hint')}>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t('vatReturn.from')}
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
          <Input
            label={t('vatReturn.to')}
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
          <Button
            variant="outline"
            disabled={busy || !data}
            onClick={() => void exportAs('pdf')}
          >
            <Download size={14} /> {t('vatReturn.exportPdf')}
          </Button>
          <Button
            variant="outline"
            disabled={busy || !data}
            onClick={() => void exportAs('xlsx')}
          >
            <FileSpreadsheet size={14} /> {t('vatReturn.exportExcel')}
          </Button>
          <span className="text-xs text-text-muted">
            {t('vatReturn.rangeNote', { from, to })}
          </span>
        </div>

        {missingCompany && (
          <p className="mt-3 rounded-lg bg-warning-container px-3 py-2 text-xs text-on-warning-container">
            {t('vatReturn.missingCompanyData')}
          </p>
        )}
      </Section>

      {isLoading && <p className="text-xs text-text-muted">{t('common.loading')}</p>}
      {isError && (
        <p className="text-xs text-danger">
          {error instanceof Error ? error.message : t('common.loadError')}
        </p>
      )}

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <KpiCard
              title={t('vatReturn.outputTax')}
              subtitle={t('vatReturn.outputTax')}
              value={`${formatMoney(data.totals.outputVatInt)} ${t('app.currency')}`}
            />
            <KpiCard
              title={t('vatReturn.inputTax')}
              subtitle={t('vatReturn.inputTax')}
              value={`${formatMoney(data.totals.inputVatInt)} ${t('app.currency')}`}
            />
            <KpiCard
              title={t('vatReturn.netTax')}
              subtitle={t('vatReturn.netTax')}
              value={`${formatMoney(data.totals.netVatInt)} ${t('app.currency')}`}
              accentClass={data.totals.netVatInt < 0 ? 'text-success' : 'text-danger'}
            />
            <KpiCard
              title={t('vatReturn.rate')}
              subtitle={t('vatReturn.rate')}
              value={`${data.vatRatePct}%`}
            />
          </div>

          <Section title={t('vatReturn.companyTitle')}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-text-muted">{t('vatReturn.companyName')}</div>
                <div className="font-semibold">{data.company.name || '—'}</div>
              </div>
              <div>
                <div className="text-text-muted">{t('vatReturn.taxId')}</div>
                <div className="font-semibold tabular-nums">{data.company.taxId || '—'}</div>
              </div>
              <div>
                <div className="text-text-muted">{t('vatReturn.commercialReg')}</div>
                <div className="font-semibold tabular-nums">{data.company.commercialReg || '—'}</div>
              </div>
              <div>
                <div className="text-text-muted">{t('vatReturn.activity')}</div>
                <div className="font-semibold">{data.company.activity || '—'}</div>
              </div>
              <div>
                <div className="text-text-muted">{t('vatReturn.address')}</div>
                <div className="font-semibold">{data.company.address || '—'}</div>
              </div>
              <div>
                <div className="text-text-muted">{t('vatReturn.phone')}</div>
                <div className="font-semibold tabular-nums">{data.company.phone || '—'}</div>
              </div>
            </div>
          </Section>

          <Section title={t('vatReturn.monthlyTitle')}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right tabular-nums">
                <thead className="sys-thead">
                  <tr>
                    <th className="p-2">{t('vatReturn.month')}</th>
                    <th className="p-2">{t('vatReturn.salesBase')}</th>
                    <th className="p-2">{t('vatReturn.outputTax')}</th>
                    <th className="p-2">{t('vatReturn.purchasesBase')}</th>
                    <th className="p-2">{t('vatReturn.inputTax')}</th>
                    <th className="p-2">{t('vatReturn.netTax')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.months.map((row) => (
                    <tr key={row.month} className="border-b">
                      <td className="p-2 font-semibold">{row.monthLabel}</td>
                      <td className="p-2">{formatMoney(row.salesBaseInt)}</td>
                      <td className="p-2">{formatMoney(row.outputVatInt)}</td>
                      <td className="p-2">{formatMoney(row.purchasesBaseInt)}</td>
                      <td className="p-2">{formatMoney(row.inputVatInt)}</td>
                      <td
                        className={`p-2 font-bold ${row.netVatInt < 0 ? 'text-success' : 'text-danger'}`}
                      >
                        {formatMoney(row.netVatInt)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-surface-subtle">
                    <td className="p-2 font-bold">{t('vatReturn.total')}</td>
                    <td className="p-2 font-bold">{formatMoney(data.totals.salesBaseInt)}</td>
                    <td className="p-2 font-bold">{formatMoney(data.totals.outputVatInt)}</td>
                    <td className="p-2 font-bold">{formatMoney(data.totals.purchasesBaseInt)}</td>
                    <td className="p-2 font-bold">{formatMoney(data.totals.inputVatInt)}</td>
                    <td className="p-2 font-bold">{formatMoney(data.totals.netVatInt)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-text-muted">{t('vatReturn.sourceNote')}</p>
            <p className="mt-1 text-[11px] text-text-muted">
              {t('vatReturn.legalReference')}: {data.legalReference}
            </p>
          </Section>
        </>
      )}
    </div>
  )
}
