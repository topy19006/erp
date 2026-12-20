import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { formatDate, formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { KpiCard, StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

type Item = { accountCode: string; accountName: string; amountInt: number }

function SectionTable({
  title,
  items,
  totalInt,
  emptyLabel
}: {
  title: string
  items: Item[]
  totalInt: number
  emptyLabel: string
}) {
  const { t } = useTranslation()
  return (
    <Section title={title}>
      {items.length === 0 ? (
        <p className="text-xs text-text-muted">{emptyLabel}</p>
      ) : (
        <table className="w-full text-xs text-right">
          <thead className="sys-thead">
            <tr>
              <th className="p-2">{t('cashFlow.account')}</th>
              <th className="p-2">{t('cashFlow.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.accountCode} className="border-b">
                <td className="p-2">
                  <span className="text-text-muted tabular-nums">{item.accountCode}</span> {item.accountName}
                </td>
                <td
                  className={`p-2 tabular-nums font-bold ${
                    item.amountInt < 0 ? 'text-danger' : 'text-success'
                  }`}
                >
                  {formatMoney(item.amountInt)}
                </td>
              </tr>
            ))}
            <tr className="bg-surface-subtle">
              <td className="p-2 font-bold">{t('cashFlow.sectionTotal')}</td>
              <td className={`p-2 tabular-nums font-bold ${totalInt < 0 ? 'text-danger' : 'text-success'}`}>
                {formatMoney(totalInt)}
              </td>
            </tr>
          </tbody>
        </table>
      )}
    </Section>
  )
}

export function AccCashFlowTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [busy, setBusy] = useState(false)

  const flowQuery = useQuery({
    queryKey: ['acc-cash-flow', fromDate, toDate],
    queryFn: () => window.api.getCashFlowStatement(fromDate, toDate)
  })

  const data = flowQuery.data

  const exportRows = useMemo(() => {
    if (!data) return [] as Array<Array<string | number>>
    const rows: Array<Array<string | number>> = []
    const push = (label: string, value: string | number) => rows.push([label, value])
    push(t('cashFlow.opening'), formatMoney(data.openingCashInt))
    push(t('cashFlow.operating'), '')
    for (const item of data.operating) push(`${item.accountCode} ${item.accountName}`, formatMoney(item.amountInt))
    push(t('cashFlow.sectionTotal'), formatMoney(data.totalOperatingInt))
    push(t('cashFlow.investing'), '')
    for (const item of data.investing) push(`${item.accountCode} ${item.accountName}`, formatMoney(item.amountInt))
    push(t('cashFlow.sectionTotal'), formatMoney(data.totalInvestingInt))
    push(t('cashFlow.financing'), '')
    for (const item of data.financing) push(`${item.accountCode} ${item.accountName}`, formatMoney(item.amountInt))
    push(t('cashFlow.sectionTotal'), formatMoney(data.totalFinancingInt))
    push(t('cashFlow.netChange'), formatMoney(data.netChangeInt))
    push(t('cashFlow.closing'), formatMoney(data.closingCashInt))
    return rows
  }, [data, t])

  async function exportAs(format: 'pdf' | 'xlsx'): Promise<void> {
    if (!data) return
    setBusy(true)
    try {
      const res = await window.api.exportDataset({
        title: t('cashFlow.title'),
        subtitle: `${t('cashFlow.from')} ${data.fromDate} ${t('cashFlow.to')} ${data.toDate}`,
        columns: [t('cashFlow.account'), t('cashFlow.amount')],
        rows: exportRows,
        format
      })
      if (!res.canceled) pushToast('success', t('export.done'))
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('cashFlow.title')} description={t('cashFlow.hint')}>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t('cashFlow.from')}
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
          <Input
            label={t('cashFlow.to')}
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
          <Button variant="secondary" type="button" disabled={busy || !data} onClick={() => void exportAs('pdf')}>
            <FileDown className="w-4 h-4 ml-1" />
            {t('cashFlow.exportPdf')}
          </Button>
          <Button variant="secondary" type="button" disabled={busy || !data} onClick={() => void exportAs('xlsx')}>
            <FileSpreadsheet className="w-4 h-4 ml-1" />
            {t('cashFlow.exportExcel')}
          </Button>
          {data && (
            <StatusBadge tone={data.checkDifferenceInt === 0 ? 'success' : 'danger'}>
              {data.checkDifferenceInt === 0 ? t('cashFlow.checkOk') : t('cashFlow.checkFailed')}
            </StatusBadge>
          )}
        </div>
      </Section>

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              title={t('cashFlow.opening')}
              subtitle={formatDate(data.fromDate)}
              value={formatMoney(data.openingCashInt)}
              unit={t('app.currency')}
            />
            <KpiCard
              title={t('cashFlow.netChange')}
              subtitle={t('cashFlow.hintShort')}
              value={formatMoney(data.netChangeInt)}
              unit={t('app.currency')}
              accentClass={data.netChangeInt < 0 ? 'text-danger' : 'text-success'}
            />
            <KpiCard
              title={t('cashFlow.closing')}
              subtitle={formatDate(data.toDate)}
              value={formatMoney(data.closingCashInt)}
              unit={t('app.currency')}
            />
            <KpiCard
              title={t('cashFlow.operating')}
              subtitle={t('cashFlow.sectionTotal')}
              value={formatMoney(data.totalOperatingInt)}
              unit={t('app.currency')}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <SectionTable
              title={t('cashFlow.operating')}
              items={data.operating}
              totalInt={data.totalOperatingInt}
              emptyLabel={t('cashFlow.emptySection')}
            />
            <SectionTable
              title={t('cashFlow.investing')}
              items={data.investing}
              totalInt={data.totalInvestingInt}
              emptyLabel={t('cashFlow.emptySection')}
            />
            <SectionTable
              title={t('cashFlow.financing')}
              items={data.financing}
              totalInt={data.totalFinancingInt}
              emptyLabel={t('cashFlow.emptySection')}
            />
          </div>
        </>
      )}
    </div>
  )
}
