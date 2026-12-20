import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Factory, FileText, ShoppingCart, Truck, XCircle } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Input } from '@renderer/components/ui/FormControls'
import { useToastStore } from '@renderer/components/ui/Toast'
import type { SalesOrderDto } from '@main/modules/sales/orders'

/**
 * أوامر البيع: بيع منتج جاهز أو خدمة بسعر عرض السعر.
 * الشاشة بتوضّح الفرق عن أمر التشغيل صراحة، لأن الاتنين بيبتدوا من نفس العرض
 * وواحد بس منهم بيدخل الورشة.
 */
export function SalesOrdersPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [cancelId, setCancelId] = useState<number | null>(null)
  const [cancelReason, setCancelReason] = useState('')

  const ordersQ = useQuery({
    queryKey: ['sales-orders'],
    queryFn: () => window.api.listSalesOrders()
  })
  const orders = useMemo(() => ordersQ.data ?? [], [ordersQ.data])
  const selected = useMemo(
    () => orders.find((order) => order.id === selectedId) ?? orders[0] ?? null,
    [orders, selectedId]
  )

  const statusMut = useMutation({
    mutationFn: (input: {
      salesOrderId: number
      status: SalesOrderDto['status']
      reason?: string
    }) => window.api.setSalesOrderStatus(input),
    onSuccess: () => {
      pushToast('success', t('common.saved'))
      setCancelId(null)
      setCancelReason('')
      void qc.invalidateQueries({ queryKey: ['sales-orders'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  function statusTone(status: SalesOrderDto['status']) {
    if (status === 'delivered') return 'success' as const
    if (status === 'cancelled') return 'danger' as const
    if (status === 'confirmed') return 'info' as const
    return 'neutral' as const
  }

  return (
    <div className="space-y-space-lg">
      <PageHeader
        title={t('salesOrders.title')}
        subtitle={t('salesOrders.hint')}
        breadcrumbs={[{ label: t('nav.salesOrders') }]}
      />

      <Section
        title={t('salesOrders.differenceTitle')}
        hint={t('salesOrders.differenceHint')}
        icon={<ShoppingCart className="w-4 h-4" />}
      >
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-md border border-border bg-surface-subtle p-3">
            <div className="mb-1 flex items-center gap-2 text-[13px] font-bold">
              <ShoppingCart className="w-4 h-4 text-emerald-600" />
              {t('salesOrders.badgeSales')}
            </div>
            <p className="text-[12px] text-text-muted">{t('salesOrders.differenceSales')}</p>
          </div>
          <div className="rounded-md border border-border bg-surface-subtle p-3">
            <div className="mb-1 flex items-center gap-2 text-[13px] font-bold">
              <Factory className="w-4 h-4 text-blue-600" />
              {t('salesOrders.badgeProduction')}
            </div>
            <p className="text-[12px] text-text-muted">{t('salesOrders.differenceProduction')}</p>
          </div>
        </div>
      </Section>

      <Section
        title={t('salesOrders.title')}
        hint={t('salesOrders.lineCount', { count: orders.length })}
        icon={<FileText className="w-4 h-4" />}
      >
        {orders.length === 0 ? (
          <div className="text-[12px] text-text-muted">{t('salesOrders.empty')}</div>
        ) : (
          <div className="overflow-x-auto text-xs">
            <table className="w-full border-collapse text-right">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="px-3 py-2">{t('salesOrders.colNumber')}</th>
                  <th className="px-3 py-2">{t('salesOrders.customer')}</th>
                  <th className="px-3 py-2">{t('salesOrders.orderDate')}</th>
                  <th className="px-3 py-2">{t('salesOrders.deliveryDate')}</th>
                  <th className="px-3 py-2">{t('salesOrders.source')}</th>
                  <th className="px-3 py-2">{t('salesOrders.total')}</th>
                  <th className="px-3 py-2">{t('salesOrders.status')}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr
                    key={order.id}
                    className={`cursor-pointer border-b border-border/40 hover:bg-surface-subtle ${
                      selected?.id === order.id ? 'bg-surface-subtle' : ''
                    }`}
                    onClick={() => setSelectedId(order.id)}
                  >
                    <td className="px-3 py-2 font-mono font-bold">{order.orderNumber}</td>
                    <td className="px-3 py-2">{order.customerName}</td>
                    <td className="px-3 py-2 tabular-nums">{order.orderDate}</td>
                    <td className="px-3 py-2 tabular-nums">{order.deliveryDate || '—'}</td>
                    <td className="px-3 py-2 text-text-muted">
                      {order.sourceQuoteNumber
                        ? t('salesOrders.fromQuote', { number: order.sourceQuoteNumber })
                        : t('salesOrders.manual')}
                    </td>
                    <td className="px-3 py-2 font-bold tabular-nums">
                      {fromMoneyInt(order.totalInt).toFixed(2)}
                    </td>
                    <td className="px-3 py-2">
                      <Badge tone={statusTone(order.status)}>
                        {t(`salesOrders.statuses.${order.status}`)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {order.status === 'draft' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={statusMut.isPending}
                            onClick={(event) => {
                              event.stopPropagation()
                              statusMut.mutate({ salesOrderId: order.id, status: 'confirmed' })
                            }}
                          >
                            <CheckCircle2 className="ml-1 h-3.5 w-3.5" />
                            {t('salesOrders.confirm')}
                          </Button>
                        )}
                        {order.status === 'confirmed' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={statusMut.isPending}
                            onClick={(event) => {
                              event.stopPropagation()
                              statusMut.mutate({ salesOrderId: order.id, status: 'delivered' })
                            }}
                          >
                            <Truck className="ml-1 h-3.5 w-3.5" />
                            {t('salesOrders.deliver')}
                          </Button>
                        )}
                        {(order.status === 'draft' || order.status === 'confirmed') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(event) => {
                              event.stopPropagation()
                              setCancelId(order.id)
                              setCancelReason('')
                            }}
                          >
                            <XCircle className="ml-1 h-3.5 w-3.5" />
                            {t('salesOrders.cancel')}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {cancelId !== null && (
          <div className="mt-3 flex items-end gap-2">
            <Input
              label={t('salesOrders.cancelReason')}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!cancelReason.trim() || statusMut.isPending}
              onClick={() =>
                statusMut.mutate({
                  salesOrderId: cancelId,
                  status: 'cancelled',
                  reason: cancelReason
                })
              }
            >
              {t('common.save')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelId(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        )}
      </Section>

      {selected && (
        <Section
          title={`${t('salesOrders.detailsTitle')} — ${selected.orderNumber}`}
          hint={t('salesOrders.noProductionOrder')}
          icon={<ShoppingCart className="w-4 h-4" />}
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge tone="info">{t('salesOrders.badgeSales')}</Badge>
            <span className="text-[12px] text-text-muted">{selected.customerName}</span>
            {selected.sourceQuoteNumber && (
              <span className="text-[12px] text-text-muted">
                {t('salesOrders.fromQuote', { number: selected.sourceQuoteNumber })}
              </span>
            )}
          </div>
          <div className="overflow-x-auto text-xs">
            <table className="w-full border-collapse text-right">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">{t('salesOrders.colDescription')}</th>
                  <th className="px-3 py-2">{t('salesOrders.colQty')}</th>
                  <th className="px-3 py-2">{t('salesOrders.colUnitPrice')}</th>
                  <th className="px-3 py-2">{t('salesOrders.colDiscount')}</th>
                  <th className="px-3 py-2">{t('salesOrders.colNet')}</th>
                </tr>
              </thead>
              <tbody>
                {selected.lines.map((line) => (
                  <tr key={line.id} className="border-b border-border/40">
                    <td className="px-3 py-2 tabular-nums">{line.lineNo}</td>
                    <td className="px-3 py-2">{line.description}</td>
                    <td className="px-3 py-2 tabular-nums">{line.qty}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {fromMoneyInt(line.unitPriceInt).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {line.discountInt > 0 ? fromMoneyInt(line.discountInt).toFixed(2) : '—'}
                    </td>
                    <td className="px-3 py-2 font-bold tabular-nums">
                      {fromMoneyInt(line.netInt).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 grid gap-1 text-[12px] sm:grid-cols-4">
            <div className="flex justify-between gap-2 border-t border-border/40 pt-1">
              <span className="text-text-muted">{t('salesOrders.subtotal')}</span>
              <span className="tabular-nums">{fromMoneyInt(selected.subtotalInt).toFixed(2)}</span>
            </div>
            <div className="flex justify-between gap-2 border-t border-border/40 pt-1">
              <span className="text-text-muted">{t('salesOrders.discount')}</span>
              <span className="tabular-nums">
                {fromMoneyInt(selected.discountAmountInt).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-t border-border/40 pt-1">
              <span className="text-text-muted">{t('salesOrders.vat')}</span>
              <span className="tabular-nums">{fromMoneyInt(selected.vatInt).toFixed(2)}</span>
            </div>
            <div className="flex justify-between gap-2 border-t border-border/40 pt-1 font-bold">
              <span>{t('salesOrders.total')}</span>
              <span className="tabular-nums">{fromMoneyInt(selected.totalInt).toFixed(2)}</span>
            </div>
          </div>
          {selected.notes && <p className="mt-2 text-[12px] text-text-muted">{selected.notes}</p>}
        </Section>
      )}
    </div>
  )
}
