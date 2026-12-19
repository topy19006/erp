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
      className="inline-flex items-center gap-1.5 tabular-nums"
      title={`${t('costing.unitCost')}: ${formatMoney(Math.round(snapshot.unitCostEgp * 10000))} · ${t('costing.totalCost')}: ${formatMoney(Math.round(snapshot.totalCostEgp * 10000))}`}
    >
      <b className="text-[13px] font-semibold text-text">
        {formatMoney(Math.round(snapshot.unitCostEgp * 10000))}
      </b>
      <span
        className="px-1.5 h-[18px] inline-flex items-center rounded-full text-[11px] font-medium"
        style={{
          background: 'var(--primary-container)',
          color: 'var(--primary)'
        }}
      >
        {snapshot.marginPct.toFixed(0)}%
      </span>
    </span>
  )
}
