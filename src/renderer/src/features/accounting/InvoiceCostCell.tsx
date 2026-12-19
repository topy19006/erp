import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { formatMoney } from '@renderer/lib/format'

/**
 * تكلفة الفاتورة المجمّدة: بتتقرأ من snapshot وقت الإصدار، فمش بتتغير لما أسعار الخامات تتغير.
 * بتظهر «—» للفواتير اللي مش مربوطة بأمر إنتاج أو اللي اتissuedت قبل تشغيل المحرك.
 */
export function InvoiceCostCell({
  invoiceId,
  orderId
}: {
  invoiceId: number
  orderId: number | null
}) {
  const { t } = useTranslation()
  const snapshotQ = useQuery({
    queryKey: ['cost-snapshot', 'invoice', invoiceId],
    queryFn: () => window.api.getCostSnapshot('invoice', invoiceId),
    enabled: orderId !== null
  })
  const snapshot = snapshotQ.data
  if (!snapshot) return <span className="text-text-subtle">—</span>
  return (
    <span
      className="tabular-nums text-text-muted"
      title={`${t('costing.unitCost')}: ${formatMoney(Math.round(snapshot.unitCostEgp * 10000))} · ${t('costing.totalCost')}: ${formatMoney(Math.round(snapshot.totalCostEgp * 10000))}`}
    >
      <strong className="text-text">{formatMoney(Math.round(snapshot.unitCostEgp * 10000))}</strong>
      <span className="ms-1 text-[11px] text-text-subtle">{snapshot.marginPct.toFixed(0)}%</span>
    </span>
  )
}
