import { useState } from 'react'
import { statusLabel } from '@renderer/lib/status'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, FileDown, Plus } from 'lucide-react'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { Tabs } from '@renderer/components/ui/Tabs'

export function Customer360View({
  partyId,
  onBack
}: {
  partyId: number
  onBack: () => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [tab, setTab] = useState<'overview' | 'orders' | 'financial' | 'custody' | 'designs' | 'activity' | 'docs'>('overview')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [actType, setActType] = useState<'call' | 'visit' | 'complaint' | 'note'>('call')
  const [actSummary, setActSummary] = useState('')
  const [followUpDate, setFollowUpDate] = useState('')
  const [docTitle, setDocTitle] = useState('')
  const [docPath, setDocPath] = useState('')

  const dataQ = useQuery({
    queryKey: ['customer-360', partyId, fromDate, toDate],
    queryFn: () =>
      window.api.getCustomer360(partyId, {
        fromDate: fromDate || undefined,
        toDate: toDate || undefined
      })
  })

  const actMut = useMutation({
    mutationFn: () =>
      window.api.addPartyActivityLog({
        partyId,
        activityType: actType,
        summary: actSummary,
        followUpDate
      }),
    onSuccess: () => {
      setActSummary('')
      void qc.invalidateQueries({ queryKey: ['customer-360', partyId] })
    }
  })

  const docMut = useMutation({
    mutationFn: () =>
      window.api.addPartyDocument({
        partyId,
        title: docTitle,
        filePath: docPath
      }),
    onSuccess: () => {
      setDocTitle('')
      setDocPath('')
      void qc.invalidateQueries({ queryKey: ['customer-360', partyId] })
    }
  })

  const d = dataQ.data
  if (!d) return <div className="p-6 text-sm text-text-muted">{t('c360.loading')}</div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between bg-surface p-4 rounded-xl border">
        <div>
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowRight className="w-4 h-4 ml-1" />{t('c360.backToList')}
          </Button>
          <h2 className="text-xl font-bold mt-1">
            {d.party.name} <span className="font-mono text-sm text-text-muted">({d.party.code})</span>
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['pdf', t('c360.printStatement')],
              ['word', t('c360.statementWord')],
              ['xlsx', t('c360.statementExcel')]
            ] as const
          ).map(([format, label]) => (
            <Button
              key={format}
              variant="secondary"
              onClick={() =>
                void window.api.exportCustomerStatementPdf(
                  partyId,
                  { fromDate: fromDate || undefined, toDate: toDate || undefined },
                  format
                )
              }
            >
              <FileDown className="w-4 h-4 ml-1" />
              {label}
            </Button>
          ))}
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as typeof tab)}
        items={[
          { value: 'overview', label: t('c360.tabOverview') },
          { value: 'orders', label: t('c360.tabOrders', { count: d.orders.length }) },
          { value: 'financial', label: t('c360.tabFinancial') },
          { value: 'custody', label: t('c360.tabCustody', { count: d.custody.balances.length }) },
          { value: 'designs', label: t('c360.tabDesigns', { count: d.designs.length }) },
          { value: 'activity', label: t('c360.tabActivity') },
          { value: 'docs', label: t('c360.tabDocs') }
        ]}
      />

      {tab === 'overview' && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Section title={t('c360.currentBalance')}>
            <div className="text-lg font-bold">
              {d.overview.balanceInt === null ? '—' : `${fromMoneyInt(d.overview.balanceInt).toFixed(2)} ${t('common.currencyEgp')}`}
            </div>
          </Section>
          <Section title={t('c360.overdue')}>
            <div className="text-lg font-bold text-rose-600">
              {d.overview.overdueInt === null ? '—' : `${fromMoneyInt(d.overview.overdueInt).toFixed(2)} ${t('common.currencyEgp')}`}
            </div>
          </Section>
          <Section title={t('c360.creditUsage')}>
            <div className="text-lg font-bold">
              {d.overview.creditUsedPct === null ? '—' : `${d.overview.creditUsedPct}%`}
            </div>
          </Section>
          <Section title={t('c360.lifetimeSales')}>
            <div className="text-lg font-bold">
              {d.overview.lifetimeSalesInt === null ? '—' : `${fromMoneyInt(d.overview.lifetimeSalesInt).toFixed(2)} ${t('common.currencyEgp')}`}
            </div>
          </Section>
          <Section title={t('c360.avgPaymentDays')}>
            <div className="text-lg font-bold">{d.overview.avgPaymentDays} {t('c360.dayUnit')}</div>
          </Section>
          <Section title={t('c360.lastOrder')}>
            <div className="text-lg font-bold">{d.overview.lastOrderDate ?? '—'}</div>
          </Section>
        </div>
      )}

      {tab === 'orders' && (
        <Section title={t('c360.ordersTitle')}>
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('c360.colOrderNo')}</th>
                <th className="p-2">{t('c360.colDepartment')}</th>
                <th className="p-2">{t('common.status')}</th>
                <th className="p-2">{t('c360.colQty')}</th>
                <th className="p-2">{t('c360.colSellingPrice')}</th>
                <th className="p-2">{t('c360.colProfit')}</th>
              </tr>
            </thead>
            <tbody>
              {d.orders.map((o) => (
                <tr key={o.id} className="border-b">
                  <td className="p-2 font-mono">{o.orderNumber}</td>
                  <td className="p-2">{t(`departments.${o.department}`)}</td>
                  <td className="p-2">{statusLabel(t, o.status)}</td>
                  <td className="p-2">{o.qty}</td>
                  <td className="p-2">{fromMoneyInt(o.sellingPriceInt).toFixed(2)} {t('common.currencyEgp')}</td>
                  <td className="p-2">
                    {o.profitInt === null ? '—' : `${fromMoneyInt(o.profitInt).toFixed(2)} ${t('common.currencyEgp')}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {tab === 'financial' && (
        <div className="space-y-4">
          <Section title={t('c360.statementRange')}>
            <div className="grid grid-cols-2 gap-3 max-w-md">
              <Input label={t('c360.fromDate')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              <Input label={t('c360.toDate')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </Section>
          {d.financial.aging && (
            <Section title={t('c360.agingTitle')}>
              <div className="grid grid-cols-4 gap-3 text-sm">
                <div>{t('c360.aging0')} <strong>{fromMoneyInt(d.financial.aging.b0_30).toFixed(2)} {t('common.currencyEgp')}</strong></div>
                <div>{t('c360.aging31')} <strong>{fromMoneyInt(d.financial.aging.b31_60).toFixed(2)} {t('common.currencyEgp')}</strong></div>
                <div>{t('c360.aging61')} <strong>{fromMoneyInt(d.financial.aging.b61_90).toFixed(2)} {t('common.currencyEgp')}</strong></div>
                <div>{t('c360.aging90')} <strong>{fromMoneyInt(d.financial.aging.b90Plus).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              </div>
            </Section>
          )}
          <Section title={t('c360.statementMoves')}>
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b text-text-muted">
                  <th className="p-2">{t('c360.colDate')}</th>
                  <th className="p-2">{t('c360.colDescription')}</th>
                  <th className="p-2">{t('c360.debit')}</th>
                  <th className="p-2">{t('c360.credit')}</th>
                  <th className="p-2">{t('c360.runningBalance')}</th>
                </tr>
              </thead>
              <tbody>
                {d.financial.statement.map((s, i) => (
                  <tr key={i} className="border-b">
                    <td className="p-2"><span dir="ltr">{s.date}</span></td>
                    <td className="p-2">{s.ref}</td>
                    <td className="p-2">{s.debitInt > 0 ? fromMoneyInt(s.debitInt).toFixed(2) : '—'}</td>
                    <td className="p-2">{s.creditInt > 0 ? fromMoneyInt(s.creditInt).toFixed(2) : '—'}</td>
                    <td className="p-2 font-bold">{fromMoneyInt(s.runningBalanceInt).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </div>
      )}

      {tab === 'custody' && (
        <Section title={t('c360.custodyTitle')}>
          <div className="grid grid-cols-5 gap-2 mb-4 text-sm bg-surface-subtle p-3 rounded border">
            <div>{t('c360.received')} {fromQtyInt(d.custody.reconciliation.receivedInt).toNumber()}</div>
            <div>{t('c360.used')} {fromQtyInt(d.custody.reconciliation.usedInt).toNumber()}</div>
            <div>{t('c360.returned')} {fromQtyInt(d.custody.reconciliation.returnedInt).toNumber()}</div>
            <div>{t('c360.waste')} {fromQtyInt(d.custody.reconciliation.wasteInt).toNumber()}</div>
            <div><strong>{t('c360.remaining')} {fromQtyInt(d.custody.reconciliation.remainingInt).toNumber()}</strong></div>
          </div>
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('c360.colItem')}</th>
                <th className="p-2">{t('c360.colLocation')}</th>
                <th className="p-2">{t('c360.colQty')}</th>
                <th className="p-2">{t('c360.colDaysHeld')}</th>
              </tr>
            </thead>
            <tbody>
              {d.custody.balances.map((b) => (
                <tr key={b.id} className="border-b">
                  <td className="p-2">{b.itemName}</td>
                  <td className="p-2">{b.locationName}</td>
                  <td className="p-2">{fromQtyInt(b.qtyInt).toNumber()} {b.unit}</td>
                  <td className="p-2">{b.daysHeld} {t('c360.dayUnit')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {tab === 'designs' && (
        <Section title={t('c360.designsTitle')}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            {d.designs.map((des, i) => (
              <div key={i} className="p-3 border rounded bg-surface-subtle">
                <div className="font-bold">{String(des.designName)}</div>
                <div className="text-xs text-text-muted">{String(des.department)} — {String(des.orderNumber)}</div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {tab === 'activity' && (
        <Section title={t('c360.activityTitle')}>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
            <Select label={t('c360.colType')} value={actType} onChange={(e) => setActType(e.target.value as typeof actType)}>
              <option value="call">{t('c360.actCall')}</option>
              <option value="visit">{t('c360.actVisit')}</option>
              <option value="complaint">{t('c360.actComplaint')}</option>
              <option value="note">{t('c360.actNote')}</option>
            </Select>
            <Input label={t('c360.summary')} value={actSummary} onChange={(e) => setActSummary(e.target.value)} />
            <Input label={t('c360.followUpDate')} type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} />
            <div className="pt-6">
              <Button onClick={() => actMut.mutate()} disabled={!actSummary.trim()}>
                <Plus className="w-4 h-4 ml-1" />{t('c360.add')}
              </Button>
            </div>
          </div>
          <div className="space-y-2 text-sm">
            {d.activities.map((a) => {
              const row = a as Record<string, unknown>
              return (
                <div key={String(row.id)} className="p-2 border rounded flex justify-between">
                  <span>[{String(row.activityType)}] {String(row.summary)}</span>
                  <span className="text-xs text-text-muted">{t('c360.followUp')} {String(row.followUpDate || '—')}</span>
                </div>
              )
            })}
          </div>
        </Section>
      )}

      {tab === 'docs' && (
        <Section title={t('c360.docsTitle')}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
            <Input label={t('c360.docTitle')} value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
            <Input label={t('c360.docPath')} value={docPath} onChange={(e) => setDocPath(e.target.value)} />
            <div className="pt-6">
              <Button onClick={() => docMut.mutate()} disabled={!docTitle.trim() || !docPath.trim()}>
                {t('c360.attach')}
              </Button>
            </div>
          </div>
          <div className="space-y-1 text-sm">
            {d.documents.map((doc) => {
              const row = doc as Record<string, unknown>
              return (
                <div key={String(row.id)} className="p-2 border rounded">
                  {String(row.title)} — <span className="text-xs text-text-muted">{String(row.filePath)}</span>
                </div>
              )
            })}
          </div>
        </Section>
      )}
    </div>
  )
}
