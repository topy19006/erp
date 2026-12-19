import { useTranslation } from 'react-i18next'
import type { CostSnapshotDto } from '@shared/contracts'
import { formatMoney } from '@renderer/lib/format'

/**
 * نسخة التكلفة المجمّدة لأمر الإنتاج: أرقام وقت الإنشاء لا تتغير مع تغيير أسعار الخامات.
 * هي رقم التكلفة الوحيد المعروض في الشاشة، عشان ما يبقاش فيه رقمين متضاربين لنفس الأمر.
 */
export function OrderCostSnapshotPanel({ snapshot }: { snapshot: CostSnapshotDto | null }) {
  const { t } = useTranslation()
  if (!snapshot) return null

  const money = (value: number) => `${formatMoney(Math.round(value * 10000))} ${t('app.currency')}`
  const cell = (label: string, value: string) => (
    <div className="flex flex-col gap-0.5 p-2.5 rounded-lg bg-bg border border-border">
      <span className="text-[11px] text-text-subtle">{label}</span>
      <strong className="text-[13px] text-text">{value}</strong>
    </div>
  )

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-text">{t('costing.snapshotTitle')}</span>
        <span className="text-[11px] text-text-subtle">{t('costing.snapshotNote')}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {cell(t('costing.unitCost'), money(snapshot.unitCostEgp))}
        {cell(t('costing.totalCost'), money(snapshot.totalCostEgp))}
        {cell(t('costing.totalSelling'), money(snapshot.totalSellingEgp))}
        {cell(t('costing.totalProfit'), money(snapshot.profitEgp))}
      </div>
      <div className="text-[11px] text-text-subtle">
        {snapshot.recipeName} · {t('costing.margin')} {snapshot.marginPct.toFixed(1)}%
      </div>
    </div>
  )
}
