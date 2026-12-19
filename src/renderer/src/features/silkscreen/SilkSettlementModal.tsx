import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

export function SilkSettlementModal({
  orderId,
  onClose
}: {
  orderId: number | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()

  const summaryQ = useQuery({
    queryKey: ['silk-settlement', orderId],
    enabled: orderId !== null && orderId > 0,
    queryFn: () => window.api.getSilkOrderSettlementSummary(orderId!)
  })
  const boxesQ = useQuery({
    queryKey: ['acc-boxes'],
    queryFn: () => window.api.listCashBoxes()
  })

  const [cashBoxId, setCashBoxId] = useState<number>(0)
  const [amountEgp, setAmountEgp] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank' | 'transfer'>('cash')
  const [paymentDate, setPaymentDate] = useState(today)
  const [notes, setNotes] = useState('')

  useEffect(() => {
    const boxes = boxesQ.data ?? []
    if (!cashBoxId && boxes.length > 0) setCashBoxId(boxes[0]!.id)
  }, [boxesQ.data, cashBoxId])

  useEffect(() => {
    if (summaryQ.data) {
      const rem = fromMoneyInt(summaryQ.data.remainingInt).toFixed(2)
      setAmountEgp(Number(rem) > 0 ? rem : '')
      setNotes(t('silkscreen.settleNotesDefault', { number: summaryQ.data.orderNumber }))
    }
  }, [summaryQ.data])

  const payMut = useMutation({
    mutationFn: () =>
      window.api.recordSilkOrderPayment({
        productionOrderId: orderId!,
        cashBoxId,
        amountEgp: Number(amountEgp) || 0,
        paymentMethod,
        paymentDate,
        notes
      }),
    onSuccess: () => {
      pushToast('success', t('silkscreen.settleSaved'))
      void qc.invalidateQueries({ queryKey: ['silk-settlement', orderId] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const s = summaryQ.data
  const remEgp = s ? fromMoneyInt(s.remainingInt).toNumber() : 0
  const postRem = Math.max(0, remEgp - (Number(amountEgp) || 0))

  return (
    <Modal
      open={orderId !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t('silkscreen.settleTitle')}
    >
      {s && (
        <div className="space-y-4 text-xs">
          <div className="p-3 rounded-lg bg-surface-subtle border border-border grid grid-cols-3 gap-2">
            <div>
              <div className="text-text-muted">{t('silkscreen.settleTotalDue')}</div>
              <strong className="text-sm">{fromMoneyInt(s.totalDueInt).toFixed(2)} {t('common.currencyEgp')}</strong>
            </div>
            <div>
              <div className="text-text-muted">{t('silkscreen.settlePaid')}</div>
              <strong className="text-sm text-emerald-700">
                {fromMoneyInt(s.totalPaidInt).toFixed(2)} {t('common.currencyEgp')}
              </strong>
            </div>
            <div>
              <div className="text-text-muted">{t('silkscreen.settleRemaining')}</div>
              <strong className="text-sm text-rose-700">{remEgp.toFixed(2)} {t('common.currencyEgp')}</strong>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Select
              label={t('silkscreen.settleCashBox')}
              value={cashBoxId}
              onChange={(e) => setCashBoxId(Number(e.target.value))}
            >
              {(boxesQ.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Input
              label={t('silkscreen.settleAmount')}
              type="number"
              step="0.01"
              value={amountEgp}
              onChange={(e) => setAmountEgp(e.target.value)}
            />
            <Select
              label={t('silkscreen.settleMethod')}
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank' | 'transfer')}
            >
              <option value="cash">{t('silkscreen.settleCash')}</option>
              <option value="bank">{t('silkscreen.settleBank')}</option>
              <option value="transfer">{t('silkscreen.settleTransfer')}</option>
            </Select>
            <Input
              label={t('silkscreen.settleDate')}
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
            />
          </div>
          <Input label={t('silkscreen.settleNotes')} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-subtle border border-border">
            <span>{t('silkscreen.settleAfterPayment')}</span>
            <strong className={postRem === 0 ? 'text-emerald-700' : 'text-amber-700'}>
              {postRem.toFixed(2)} {t('common.currencyEgp')}
            </strong>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={onClose}>
              إغلاق
            </Button>
            <Button
              type="button"
              loading={payMut.isPending}
              disabled={!amountEgp || Number(amountEgp) <= 0 || cashBoxId <= 0}
              onClick={() => payMut.mutate()}
            >
              <Banknote size={14} />{t('silkscreen.settlePost')}
            </Button>
          </div>

          {s.payments.length > 0 && (
            <div className="border-t border-border pt-3 space-y-1.5">
              <div className="font-bold text-text-muted">{t('silkscreen.settleHistory')}</div>
              {s.payments.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between p-2 rounded bg-surface-subtle border border-border"
                >
                  <span>
                    {p.paymentDate} — {p.cashBoxName} ({p.paymentMethod})
                  </span>
                  <strong className="text-emerald-700">
                    {fromMoneyInt(p.amountInt).toFixed(2)} ج.م
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
