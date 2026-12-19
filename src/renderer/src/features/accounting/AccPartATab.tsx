import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Building2, Lock, Plus, Unlock, Wallet } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

export function AccPartATab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const treeQ = useQuery({ queryKey: ['acc-tree'], queryFn: () => window.api.listAccountTree() })
  const periodsQ = useQuery({ queryKey: ['acc-periods'], queryFn: () => window.api.listFiscalPeriods() })
  const boxesQ = useQuery({ queryKey: ['acc-boxes'], queryFn: () => window.api.listCashBoxes() })

  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const taxQ = useQuery({
    queryKey: ['acc-tax-summary', fromDate, toDate],
    queryFn: () => window.api.getPeriodTaxSummary(fromDate, toDate)
  })

  const [assetName, setAssetName] = useState('')
  const [assetCost, setAssetCost] = useState('50000')
  const [assetLife, setAssetLife] = useState('60')

  const assetMut = useMutation({
    mutationFn: () =>
      window.api.registerFixedAsset({
        name: assetName.trim(),
        category: t('accounting.defaultAssetCategory'),
        costEgp: Number(assetCost) || 0,
        usefulLifeMonths: Number(assetLife) || 60,
        purchaseDate: today
      }),
    onSuccess: (res) => {
      setAssetName('')
      pushToast('success', t('accounting.assetSaved', { code: res.assetCode }))
    }
  })

  const deprMut = useMutation({
    mutationFn: () => window.api.runMonthlyDepreciation(today),
    onSuccess: (res) => {
      pushToast('success', t('accounting.depreciationPosted', { amount: fromMoneyInt(res.totalDeprInt).toFixed(2) }))
      void qc.invalidateQueries({ queryKey: ['acc-tree'] })
    }
  })

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-xs">
        {t('accounting.chartNotice')}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title={t('accounting.cashTitle')}>
          <div className="space-y-2 text-sm">
            {(boxesQ.data ?? []).map((b) => (
              <div key={b.id} className="p-2 border rounded flex justify-between items-center">
                <span>
                  <Wallet className="w-4 h-4 inline ml-1 text-text-muted" />
                  {b.name} ({b.accountCode})
                </span>
                <strong>{fromMoneyInt(b.balanceInt).toFixed(2)} {t('common.currencyEgp')}</strong>
              </div>
            ))}
          </div>
        </Section>

        <Section title={t('accounting.taxSummaryTitle')}>
          <div className="grid grid-cols-2 gap-2 mb-3">
            <Input label={t('accounting.fromDate')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            <Input label={t('accounting.toDate')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          {taxQ.data && (
            <div className="grid grid-cols-2 gap-2 text-xs bg-surface-subtle p-3 rounded border">
              <div>{t('accounting.vatOutput')} <strong>{fromMoneyInt(taxQ.data.vatOutputInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              <div>{t('accounting.vatInput')} <strong>{fromMoneyInt(taxQ.data.vatInputInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              <div>{t('accounting.netVat')} <strong>{fromMoneyInt(taxQ.data.netVatPayableInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              <div>{t('accounting.whtPayable')} <strong>{fromMoneyInt(taxQ.data.whtPayableInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
            </div>
          )}
        </Section>
      </div>

      <Section title={t('accounting.assetsTitle')}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <Input label={t('accounting.assetName')} value={assetName} onChange={(e) => setAssetName(e.target.value)} />
          <Input label={t('accounting.assetCost')} value={assetCost} onChange={(e) => setAssetCost(e.target.value)} />
          <Input label={t('accounting.assetLife')} value={assetLife} onChange={(e) => setAssetLife(e.target.value)} />
          <div className="flex gap-2">
            <Button onClick={() => assetMut.mutate()} disabled={!assetName.trim()}>
              <Plus className="w-4 h-4 ml-1" />{t('accounting.addAsset')}
            </Button>
            <Button variant="secondary" onClick={() => deprMut.mutate()}>
              <Building2 className="w-4 h-4 ml-1" />{t('accounting.runDepreciation')}
            </Button>
          </div>
        </div>
      </Section>

      <Section title={t('accounting.periodsTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          {(periodsQ.data ?? []).map((p) => {
            const row = p as Record<string, unknown>
            const isOpen = row.status === 'open'
            return (
              <div key={String(row.id)} className="p-2 border rounded flex justify-between items-center">
                <div>
                  <div className="font-bold">{String(row.nameAr)}</div>
                  <Badge tone={isOpen ? 'success' : 'warning'}>{String(row.status)}</Badge>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await window.api.setFiscalPeriodStatus(
                      Number(row.id),
                      isOpen ? 'closed' : 'open',
                      isOpen ? undefined : t('accounting.reopenForReview')
                    )
                    void qc.invalidateQueries({ queryKey: ['acc-periods'] })
                  }}
                >
                  {isOpen ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </Button>
              </div>
            )
          })}
        </div>
      </Section>

      <Section title={t('accounting.chartTitle')}>
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('accounting.colCode')}</th>
                <th className="p-2">{t('accounting.colAccount')}</th>
                <th className="p-2">{t('accounting.colType')}</th>
                <th className="p-2">{t('accounting.colNature')}</th>
                <th className="p-2">{t('accounting.colBalance')}</th>
              </tr>
            </thead>
            <tbody>
              {(treeQ.data ?? []).map((a) => (
                <tr key={a.id} className="border-b">
                  <td className="p-2 font-mono">{a.code}</td>
                  <td className="p-2">{a.name}</td>
                  <td className="p-2">{a.accountType}</td>
                  <td className="p-2">{a.normalSide}</td>
                  <td className="p-2">{fromMoneyInt(a.balanceInt).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}
