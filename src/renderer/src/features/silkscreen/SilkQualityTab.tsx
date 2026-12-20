import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge, EmptyState } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { localIsoDate } from '@renderer/lib/format'

function monthStart(): string {
  return `${localIsoDate().slice(0, 8)}01`
}

/**
 * شكاوى وإعادة التشغيل (حل 27).
 *
 * كل شكوى أو إعادة تشغيل بتتسجل على الأمر بتاريخها وسببها وكميتها وتكلفتها،
 * واللي على الورشة بيتضاف على التكلفة الفعلية للأمر فورًا. تحت الفورم ملخص
 * الفترة: إجمالي التكلفة، ولكل عميل، ومين الشكاوى عنده متكررة.
 */
export function SilkQualityTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const ordersQ = useQuery({
    queryKey: ['silk-orders-v2'],
    queryFn: () => window.api.listSilkOrdersV2()
  })
  const orders = ordersQ.data ?? []

  const [orderId, setOrderId] = useState<number>(0)
  const [kind, setKind] = useState<'rework' | 'complaint'>('complaint')
  const [issueDate, setIssueDate] = useState(localIsoDate())
  const [reason, setReason] = useState('')
  const [qty, setQty] = useState('0')
  const [costEgp, setCostEgp] = useState('')
  const [chargedTo, setChargedTo] = useState<'shop' | 'customer'>('shop')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!orderId && orders.length > 0) setOrderId(orders[0]!.id)
  }, [orders, orderId])

  const [fromDate, setFromDate] = useState(monthStart())
  const [toDate, setToDate] = useState(localIsoDate())

  const summaryQ = useQuery({
    queryKey: ['silk-quality-summary', fromDate, toDate],
    queryFn: () => window.api.getSilkQualitySummary({ fromDate, toDate })
  })

  const orderIssuesQ = useQuery({
    queryKey: ['silk-quality-order', orderId],
    queryFn: () => window.api.listSilkQualityIssues(orderId),
    enabled: orderId > 0
  })

  const summary = summaryQ.data
  const orderIssues = useMemo(() => orderIssuesQ.data ?? [], [orderIssuesQ.data])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!orderId) return
    const qtyNum = Number(qty) || 0
    const costNumber = Number(costEgp) || 0
    if (qtyNum <= 0 && costNumber <= 0) {
      pushToast('error', t('silkscreen.qualityNeedQtyOrCost'))
      return
    }
    setSaving(true)
    try {
      await window.api.recordSilkQualityIssue({
        productionOrderId: orderId,
        kind,
        issueDate,
        reason: reason.trim(),
        qty: qtyNum,
        costInt: toMoneyInt(costNumber),
        chargedTo,
        note: note.trim()
      })
      setReason('')
      setQty('0')
      setCostEgp('')
      setNote('')
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['silk-quality-summary'] }),
        qc.invalidateQueries({ queryKey: ['silk-quality-order'] }),
        qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
      ])
      pushToast('success', t('silkscreen.qualitySaved'))
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : t('silkscreen.qualitySaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.qualityFormTitle')}>
        <form onSubmit={handleSave} className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Select
            label={t('silkscreen.qualityOrder')}
            value={orderId}
            onChange={(e) => setOrderId(Number(e.target.value))}
          >
            {orders.map((order) => (
              <option key={order.id} value={order.id}>
                {order.orderNumber} — {order.customerName}
              </option>
            ))}
          </Select>
          <Select
            label={t('silkscreen.qualityKind')}
            value={kind}
            onChange={(e) => setKind(e.target.value as 'rework' | 'complaint')}
          >
            <option value="complaint">{t('silkscreen.qualityKindComplaint')}</option>
            <option value="rework">{t('silkscreen.qualityKindRework')}</option>
          </Select>
          <Input
            label={t('silkscreen.qualityDate')}
            type="date"
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
          />
          <Input
            label={t('silkscreen.qualityReason')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('silkscreen.qualityReasonPlaceholder')}
          />
          <Input
            label={t('silkscreen.qualityQty')}
            type="number"
            min="0"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <Input
            label={t('silkscreen.qualityCost')}
            type="number"
            min="0"
            step="0.01"
            value={costEgp}
            onChange={(e) => setCostEgp(e.target.value)}
            hint={t('silkscreen.qualityCostHint')}
          />
          <Select
            label={t('silkscreen.qualityChargedTo')}
            value={chargedTo}
            onChange={(e) => setChargedTo(e.target.value as 'shop' | 'customer')}
          >
            <option value="shop">{t('silkscreen.qualityChargedShop')}</option>
            <option value="customer">{t('silkscreen.qualityChargedCustomer')}</option>
          </Select>
          <Input
            label={t('silkscreen.qualityNote')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex items-end">
            <Button type="submit" disabled={saving || !orderId}>
              {saving ? t('silkscreen.qualitySaving') : t('silkscreen.qualitySave')}
            </Button>
          </div>
        </form>
      </Section>

      <Section title={t('silkscreen.qualityOrderIssues')}>
        {orderIssues.length === 0 ? (
          <EmptyState title={t('silkscreen.qualityNoOrderIssues')} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-right text-xs text-slate-500">
                <th className="py-1">{t('silkscreen.qualityDate')}</th>
                <th className="py-1">{t('silkscreen.qualityKind')}</th>
                <th className="py-1">{t('silkscreen.qualityReason')}</th>
                <th className="py-1">{t('silkscreen.qualityQty')}</th>
                <th className="py-1">{t('silkscreen.qualityCost')}</th>
                <th className="py-1">{t('silkscreen.qualityChargedTo')}</th>
              </tr>
            </thead>
            <tbody>
              {orderIssues.map((issue) => (
                <tr key={issue.id} className="border-b last:border-0">
                  <td className="py-1"><span dir="ltr">{issue.issueDate}</span></td>
                  <td className="py-1">
                    {issue.kind === 'complaint'
                      ? t('silkscreen.qualityKindComplaint')
                      : t('silkscreen.qualityKindRework')}
                  </td>
                  <td className="py-1">{issue.reason || '—'}</td>
                  <td className="py-1">{issue.qty}</td>
                  <td className="py-1">{fromMoneyInt(issue.costInt).toFixed(2)}</td>
                  <td className="py-1">
                    {issue.chargedTo === 'shop'
                      ? t('silkscreen.qualityChargedShop')
                      : t('silkscreen.qualityChargedCustomer')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('silkscreen.qualitySummaryTitle')}>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Input
            label={t('silkscreen.qualityFrom')}
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            label={t('silkscreen.qualityTo')}
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>

        {!summary || summary.issues.length === 0 ? (
          <EmptyState title={t('silkscreen.qualityNoIssues')} />
        ) : (
          <>
            <div className="mb-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              <div>
                <div className="text-slate-500">{t('silkscreen.qualityTotalIssues')}</div>
                <div className="text-lg font-bold">{summary.totals.issues}</div>
              </div>
              <div>
                <div className="text-slate-500">{t('silkscreen.qualityTotalQty')}</div>
                <div className="text-lg font-bold">{summary.totals.qty}</div>
              </div>
              <div>
                <div className="text-slate-500">{t('silkscreen.qualityShopCost')}</div>
                <div className="text-lg font-bold">{fromMoneyInt(summary.totals.shopCostInt).toFixed(2)}</div>
              </div>
              <div>
                <div className="text-slate-500">{t('silkscreen.qualityCustomerCost')}</div>
                <div className="text-lg font-bold">
                  {fromMoneyInt(summary.totals.customerCostInt).toFixed(2)}
                </div>
              </div>
            </div>

            <table className="mb-3 w-full text-sm">
              <thead>
                <tr className="border-b text-right text-xs text-slate-500">
                  <th className="py-1">{t('silkscreen.qualityCustomer')}</th>
                  <th className="py-1">{t('silkscreen.qualityKindComplaint')}</th>
                  <th className="py-1">{t('silkscreen.qualityKindRework')}</th>
                  <th className="py-1">{t('silkscreen.qualityShopCost')}</th>
                  <th className="py-1">{t('silkscreen.qualityCustomerCost')}</th>
                </tr>
              </thead>
              <tbody>
                {summary.byCustomer.map((row) => (
                  <tr key={row.customerId} className="border-b last:border-0">
                    <td className="py-1">
                      {row.customerName}{' '}
                      {row.repeated && <Badge tone="danger">{t('silkscreen.qualityRepeated')}</Badge>}
                    </td>
                    <td className="py-1">{row.complaints}</td>
                    <td className="py-1">{row.reworks}</td>
                    <td className="py-1">{fromMoneyInt(row.shopCostInt).toFixed(2)}</td>
                    <td className="py-1">{fromMoneyInt(row.customerCostInt).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-right text-xs text-slate-500">
                  <th className="py-1">{t('silkscreen.qualityReason')}</th>
                  <th className="py-1">{t('silkscreen.qualityTotalIssues')}</th>
                  <th className="py-1">{t('silkscreen.qualityTotalQty')}</th>
                  <th className="py-1">{t('silkscreen.qualityShopCost')}</th>
                </tr>
              </thead>
              <tbody>
                {summary.byReason.map((row) => (
                  <tr key={row.reason} className="border-b last:border-0">
                    <td className="py-1">{row.reason}</td>
                    <td className="py-1">{row.count}</td>
                    <td className="py-1">{row.qty}</td>
                    <td className="py-1">{fromMoneyInt(row.shopCostInt).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Section>
    </div>
  )
}
