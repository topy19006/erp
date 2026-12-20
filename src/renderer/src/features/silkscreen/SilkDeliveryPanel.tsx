import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Truck } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'
import { arabicCount } from '@renderer/lib/plural'

/**
 * حل 15: إذن تسليم السلك سكرين — تسليم جزئي بكمية وتوقيع المستلم،
 * والحالة بتبقى «مسلّم» لما الباقي يخلص بس.
 */
export function SilkDeliveryPanel({ orderId }: { orderId: number }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()

  const [deliveredDate, setDeliveredDate] = useState(today)
  const [deliveredQty, setDeliveredQty] = useState('')
  const [receiverName, setReceiverName] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  const q = useQuery({
    queryKey: ['silk-delivery', orderId],
    queryFn: () => window.api.getSilkDeliverySummary(orderId),
    enabled: orderId > 0
  })

  const summary = q.data

  const submit = async (): Promise<void> => {
    const qty = Number(deliveredQty)
    if (!Number.isFinite(qty) || qty <= 0) {
      pushToast('error', t('silkDelivery.qtyRequired'))
      return
    }
    setSaving(true)
    try {
      await window.api.createSilkDelivery({
        orderId,
        deliveredDate,
        deliveredQty: Math.round(qty),
        receiverName,
        notes
      })
      setDeliveredQty('')
      setNotes('')
      pushToast('success', t('silkDelivery.saved'))
      await qc.invalidateQueries({ queryKey: ['silk-delivery', orderId] })
      await qc.invalidateQueries({ queryKey: ['silk-order-detail', orderId] })
      await qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section
      icon={<Truck size={15} />}
      title={t('silkDelivery.title')}
      hint={t('silkDelivery.hint')}
      actions={
        summary ? (
          <div className="flex items-center gap-2">
            <Badge tone={summary.remainingQty === 0 ? 'success' : 'warning'}>
              {summary.remainingQty === 0
                ? t('silkDelivery.deliveredFull')
                : `${t('silkDelivery.remaining')} ${summary.remainingQty}`}
            </Badge>
          </div>
        ) : null
      }
    >
      {summary && (
        <div className="flex flex-wrap gap-6 text-xs mb-3">
          <div>
            <span className="text-text-muted">{t('silkDelivery.ordered')}: </span>
            <strong className="tabular-nums">{summary.orderedQty}</strong>
          </div>
          <div>
            <span className="text-text-muted">{t('silkDelivery.delivered')}: </span>
            <strong className="tabular-nums">{summary.deliveredQty}</strong>
          </div>
          <div>
            <span className="text-text-muted">{t('silkDelivery.remaining')}: </span>
            <strong className="tabular-nums">{summary.remainingQty}</strong>
          </div>
          <div>
            <span className="text-text-muted">{t('silkDelivery.progress')}: </span>
            <strong className="tabular-nums" dir="ltr">
              {(summary.deliveredPctInt / 100).toFixed(2)}%
            </strong>
          </div>
        </div>
      )}

      {summary && summary.remainingQty > 0 && (
        <div className="flex flex-wrap items-end gap-2 mb-4">
          <Input
            label={t('silkDelivery.date')}
            type="date"
            value={deliveredDate}
            onChange={(e) => setDeliveredDate(e.target.value)}
          />
          <Input
            label={t('silkDelivery.qty')}
            type="number"
            value={deliveredQty}
            onChange={(e) => setDeliveredQty(e.target.value)}
            placeholder={String(summary.remainingQty)}
          />
          <Input
            label={t('silkDelivery.receiver')}
            value={receiverName}
            onChange={(e) => setReceiverName(e.target.value)}
          />
          <Input
            label={t('silkDelivery.note')}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Button size="sm" type="button" onClick={() => void submit()} disabled={saving}>
            {t('silkDelivery.save')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            type="button"
            onClick={() => setDeliveredQty(String(summary.remainingQty))}
          >
            {t('silkDelivery.fillRemaining')}
          </Button>
        </div>
      )}

      {summary && summary.notes.length === 0 && (
        <p className="text-xs text-text-subtle">{t('silkDelivery.empty')}</p>
      )}

      {summary && summary.notes.length > 0 && (
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('silkDelivery.number')}</th>
                <th className="py-2 px-3">{t('silkDelivery.date')}</th>
                <th className="py-2 px-3">{t('silkDelivery.qty')}</th>
                <th className="py-2 px-3">{t('silkDelivery.receiver')}</th>
                <th className="py-2 px-3">{t('silkDelivery.note')}</th>
              </tr>
            </thead>
            <tbody>
              {summary.notes.map((n) => (
                <tr key={n.id} className="border-b border-border/40">
                  <td className="py-2 px-3 font-mono font-bold">{n.deliveryNumber}</td>
                  <td className="py-2 px-3 tabular-nums">{n.deliveredDate}</td>
                  <td className="py-2 px-3 tabular-nums">{n.deliveredQty}</td>
                  <td className="py-2 px-3">{n.receiverName || '—'}</td>
                  <td className="py-2 px-3 text-text-muted">{n.notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-text-subtle">
            {`${summary.notes.length} ${arabicCount(summary.notes.length, {
              one: 'إذن تسليم',
              two: 'إذنان',
              few: 'أذون تسليم',
              many: 'إذن تسليم'
            })}`}
          </p>
        </div>
      )}
    </Section>
  )
}
