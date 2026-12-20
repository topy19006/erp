import { formatMoney } from '@renderer/lib/format'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Printer } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Modal } from '@renderer/components/ui/Modal'
import { KpiTile, TotalBar } from '@renderer/components/ui/SystemV2'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'
import { useErrorText } from '@renderer/lib/errors'

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'نقدي',
  bank: 'بنك',
  transfer: 'تحويل'
}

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
  const errorText = useErrorText()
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
      const rem = formatMoney(summaryQ.data.remainingInt)
      setAmountEgp(Number(rem) > 0 ? rem : '')
      setNotes(t('silkscreen.settleNotesDefault', { number: summaryQ.data.orderNumber }))
    }
  }, [summaryQ.data])

  const invoiceMut = useMutation({
    mutationFn: () => window.api.issueSilkOrderInvoice({ productionOrderId: orderId! }),
    onSuccess: (inv) => {
      pushToast('success', t('silkscreen.invoiceIssued', { number: inv.invoiceNumber }))
      void qc.invalidateQueries({ queryKey: ['silk-settlement', orderId] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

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

  async function printReceipt(paymentId: number): Promise<void> {
    try {
      const res = await window.api.printSilkPaymentReceiptPdf(paymentId)
      if (!res.canceled) pushToast('success', t('silkscreen.receiptSaved', { file: res.filePath ?? '' }))
    } catch (err) {
      pushToast('error', errorText(err))
    }
  }

  return (
    <Modal
      open={orderId !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t('silkscreen.settleTitle')}
    >
      {s && (
        <div className="space-y-4 text-xs">
          <TotalBar
            label={t('silkscreen.settleRemaining')}
            amount={formatMoney(s.remainingInt)}
            currency={t('common.currencyEgp')}
            splits={[
              { label: t('silkscreen.settleTotalDue'), value: formatMoney(s.totalDueInt) },
              { label: t('silkscreen.settlePaid'), value: formatMoney(s.totalPaidInt) }
            ]}
          />
          <div className="grid grid-cols-2 gap-2.5">
            <KpiTile label={t('silkscreen.settleTotalDue')} value={formatMoney(s.totalDueInt)} unit={t('common.currencyEgp')} />
            <KpiTile label={t('silkscreen.settlePaid')} value={formatMoney(s.totalPaidInt)} unit={t('common.currencyEgp')} tone="primary" />
          </div>

          {/* الفاتورة المحاسبية (حل 11): التحصيل بيتقفل على حساب العملاء مش على الإيراد مباشرة */}
          <div className="grid grid-cols-2 gap-2.5 items-end">
            <KpiTile
              label={t('silkscreen.invoiceNumber')}
              value={s.invoice ? s.invoice.invoiceNumber : t('silkscreen.noInvoice')}
              unit={s.invoice ? t('silkscreen.invoiceTotal') + ' ' + formatMoney(s.invoice.totalAmountInt) : undefined}
            />
            <div className="flex justify-end">
              {s.needsInvoice && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={invoiceMut.isPending}
                  onClick={() => invoiceMut.mutate()}
                >
                  {t('silkscreen.issueInvoice')}
                </Button>
              )}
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

          <div className="sys-notice">
            <span>{t('silkscreen.settleAfterPayment')}</span>
            <b className="tabular-nums" style={{ color: postRem === 0 ? 'var(--primary)' : 'var(--warning)' }}>
              <span dir="ltr">{new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(postRem)}</span> {t('common.currencyEgp')}
            </b>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={onClose}>
              {t('common.close')}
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
                  className="flex items-center justify-between px-3 h-9 rounded-[var(--radius-control)] bg-surface border border-border text-[12.5px]"
                >
                  <span className="text-text-muted">
                    {p.paymentDate} — {p.cashBoxName} ({PAYMENT_METHOD_LABEL[p.paymentMethod] ?? p.paymentMethod})
                  </span>
                  <div className="flex items-center gap-2">
                    <b className="tabular-nums" style={{ color: 'var(--primary)' }}>
                      {formatMoney(p.amountInt)} {t('common.currencyEgp')}
                    </b>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void printReceipt(p.id)}
                    >
                      <Printer size={13} />
                      {t('silkscreen.printReceipt')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
