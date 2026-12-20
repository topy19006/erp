import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowRightLeft, Check, Send, ShoppingCart, X } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * عروض أسعار السلك سكرين (حل 12).
 *
 * العرض بيتعمل من حاسبة السعر (زرار «حفظ كعرض سعر») عشان ياخد معاه المقاسات
 * والألوان والمواضع؛ والشاشة دي بتتابع الحالة وتحوّل العرض لأمر أو ترفضه.
 * العرض المنتهي ما بيتحولش — لازم إعادة تسعير بسعر اليوم.
 */
export function SilkScreenQuotesTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [rejectId, setRejectId] = useState<number | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const quotesQ = useQuery({ queryKey: ['silk-quotations'], queryFn: () => window.api.listSilkQuotations() })
  const quotes = quotesQ.data ?? []
  // أمر البيع مسار تاني غير أمر التشغيل: العرض بيتحول لواحد منهم بس.
  const salesQ = useQuery({ queryKey: ['sales-orders'], queryFn: () => window.api.listSalesOrders() })
  const salesByQuote = new Map(
    (salesQ.data ?? [])
      .filter((order) => order.sourceQuoteKind === 'silk' && order.sourceQuoteId !== null)
      .map((order) => [order.sourceQuoteId as number, order])
  )

  const statusMut = useMutation({
    mutationFn: (input: { quotationId: number; status: 'sent' | 'accepted' | 'rejected'; reason?: string }) =>
      window.api.setSilkQuotationStatus(input),
    onSuccess: () => {
      pushToast('success', t('silkscreen.quoteStatusSaved'))
      void qc.invalidateQueries({ queryKey: ['silk-quotations'] })
      setRejectId(null)
      setRejectReason('')
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const salesMut = useMutation({
    mutationFn: (quotationId: number) =>
      window.api.createSalesOrderFromQuote({ quoteKind: 'silk', quotationId }),
    onSuccess: (order) => {
      pushToast('success', t('salesOrders.createdFromQuote', { number: order.orderNumber }))
      void qc.invalidateQueries({ queryKey: ['sales-orders'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const convertMut = useMutation({
    mutationFn: (quotationId: number) => window.api.convertSilkQuotationToOrder(quotationId),
    onSuccess: (order) => {
      pushToast('success', t('silkscreen.convertedToOrder', { number: order.orderNumber }))
      void qc.invalidateQueries({ queryKey: ['silk-quotations'] })
      void qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <Section title={t('silkscreen.quotesTitle')} hint={t('silkscreen.quotesHint')}>
      {quotes.length === 0 ? (
        <div className="text-[12px] text-text-muted">{t('silkscreen.quotesEmpty')}</div>
      ) : (
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('silkscreen.colQuoteNo')}</th>
                <th className="py-2 px-3">{t('sewing.customer')}</th>
                <th className="py-2 px-3">{t('approval.designName')}</th>
                <th className="py-2 px-3">{t('silkscreen.colQty')}</th>
                <th className="py-2 px-3">{t('silkscreen.colUnitPrice')}</th>
                <th className="py-2 px-3">{t('silkscreen.colTotal')}</th>
                <th className="py-2 px-3">{t('silkscreen.colValidUntil')}</th>
                <th className="py-2 px-3">{t('common.status')}</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id} className={`border-b border-border/40 ${q.expired && !q.convertedOrderId ? 'bg-warn-bg' : ''}`}>
                  <td className="py-2 px-3 font-mono font-bold">{q.quoteNumber}</td>
                  <td className="py-2 px-3">{q.customerName}</td>
                  <td className="py-2 px-3">
                    {q.designName}
                    {q.colorCount > 0 && <span className="text-text-muted"> ({q.colorCount})</span>}
                  </td>
                  <td className="py-2 px-3 tabular-nums">{q.qty}</td>
                  <td className="py-2 px-3 tabular-nums">{fromMoneyInt(q.unitPriceInt).toFixed(2)}</td>
                  <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(q.totalInt).toFixed(2)}</td>
                  <td className={`py-2 px-3 tabular-nums ${q.expired ? 'text-warn' : ''}`}>{q.validUntil}</td>
                  <td className="py-2 px-3">
                    <Badge tone={q.convertedOrderId ? 'success' : q.status === 'rejected' ? 'danger' : q.expired ? 'warning' : 'info'}>
                      {q.convertedOrderId ? t('silkscreen.quoteConverted') : q.expired && q.status !== 'rejected' ? t('silkscreen.quoteExpired') : t(`silkscreen.quoteStatus.${q.status}`)}
                    </Badge>
                  </td>
                  <td className="py-2 px-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {q.status === 'draft' && !q.convertedOrderId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => statusMut.mutate({ quotationId: q.id, status: 'sent' })}
                          disabled={statusMut.isPending}
                        >
                          <Send className="w-3.5 h-3.5 ml-1" />{t('silkscreen.quoteMarkSent')}
                        </Button>
                      )}
                      {!q.convertedOrderId && q.status !== 'rejected' && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => convertMut.mutate(q.id)}
                            disabled={convertMut.isPending || !q.convertible || salesByQuote.has(q.id)}
                            title={
                              salesByQuote.has(q.id)
                                ? t('salesOrders.noProductionOrder')
                                : q.convertible
                                  ? t('salesOrders.badgeProduction')
                                  : t('silkscreen.quotePayloadMissing')
                            }
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5 ml-1" />{t('salesOrders.convertToProduction')}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => salesMut.mutate(q.id)}
                            disabled={salesMut.isPending || Boolean(q.convertedOrderId) || salesByQuote.has(q.id)}
                            title={t('salesOrders.badgeSales')}
                          >
                            <ShoppingCart className="w-3.5 h-3.5 ml-1" />{t('salesOrders.createFromQuote')}
                          </Button>
                          {q.status !== 'accepted' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => statusMut.mutate({ quotationId: q.id, status: 'accepted' })}
                              disabled={statusMut.isPending}
                            >
                              <Check className="w-3.5 h-3.5 ml-1" />{t('silkscreen.quoteAccepted')}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setRejectId(q.id)
                              setRejectReason('')
                            }}
                          >
                            <X className="w-3.5 h-3.5 ml-1" />{t('silkscreen.quoteReject')}
                          </Button>
                        </>
                      )}
                      {q.convertedOrderId && (
                        <span className="text-text-muted">
                          {t('salesOrders.badgeProduction')}: {q.convertedOrderNumber}
                        </span>
                      )}
                      {salesByQuote.has(q.id) && (
                        <span className="text-text-muted">
                          {t('salesOrders.badgeSales')}: {salesByQuote.get(q.id)?.orderNumber}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rejectId !== null && (
        <div className="mt-3 flex items-end gap-2">
          <Input
            label={t('silkscreen.quoteRejectReason')}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={!rejectReason.trim() || statusMut.isPending}
            onClick={() => statusMut.mutate({ quotationId: rejectId, status: 'rejected', reason: rejectReason })}
          >
            {t('common.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRejectId(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      )}
    </Section>
  )
}
