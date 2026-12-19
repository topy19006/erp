import { useTranslation } from 'react-i18next'
import type { CostingPreviewDto } from '@shared/contracts'
import { formatMoney as formatMoneyRaw } from '@shared/money'
import { formatMoney, formatPercent } from '@renderer/lib/format'
import { Calculator } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'

interface CostingSummaryPanelProps {
  preview: CostingPreviewDto | null
  qty: number
  onApplyRecommendedPrice?: (unitPrice: number) => void
  unitLabel?: string
}

export function CostingSummaryPanel({
  preview,
  qty,
  onApplyRecommendedPrice,
  unitLabel
}: CostingSummaryPanelProps) {
  const { t } = useTranslation()
  const resolvedUnitLabel = unitLabel ?? t('costing.unitPiece')

  if (!preview) {
    return (
      <div className="xl:col-span-5 sys-card p-[var(--card-p)] flex flex-col gap-space-md">
        <h2 className="text-[15px] font-semibold text-text">{t('sewing.summaryTitle')}</h2>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-10 text-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-muted text-text-subtle">
            <Calculator size={16} />
          </span>
          <p className="text-[13px] font-medium text-text">{t('costing.noPreviewTitle')}</p>
          <p className="max-w-[220px] text-xs text-text-muted">{t('costing.noPreviewHint')}</p>
        </div>
      </div>
    )
  }

  const p = preview.profitability
  const statusBanner = !p
    ? null
    : p.isLoss
      ? {
          cls: 'bg-danger-container text-on-danger-container border-danger/30',
          text: t('costing.lossAlert')
        }
      : p.isLowMargin
        ? {
            cls: 'bg-warning-container text-on-warning-container border-warning/30',
            text: t('costing.lowMarginAlert', { pct: p.lowMarginThresholdPct })
          }
        : {
            cls: 'bg-primary-fixed text-on-primary-fixed border-primary/30',
            text: t('costing.healthyMarginAlert')
          }

  const toDecimalPrice = (scaledInt: number) => Number(formatMoneyRaw(scaledInt))

  const tiers = p
    ? [
        { pct: 20, val: p.recommendedPrice20Int },
        { pct: 30, val: p.recommendedPrice30Int },
        { pct: 40, val: p.recommendedPrice40Int },
        { pct: 50, val: p.recommendedPrice50Int }
      ]
    : []

  return (
    <div className="xl:col-span-5 sys-card p-[var(--card-p)] flex flex-col gap-space-md">
      <div className="flex items-center justify-between gap-space-sm">
        <h2 className="text-md font-bold text-text">{t('sewing.summaryTitle')}</h2>
        <span className="text-xs px-2.5 py-0.5 rounded-full bg-primary-fixed/60 text-on-primary-fixed font-semibold">
          {t('costing.liveBadge')}
        </span>
      </div>

      {statusBanner && (
        <div className={`rounded-xl border px-space-sm py-space-xs text-xs font-semibold ${statusBanner.cls}`}>
          {statusBanner.text}
        </div>
      )}

      {/* Cost breakdown lines (iOS Inset Grouped List) */}
      <div className="rounded-xl bg-surface-subtle border border-border divide-y divide-border overflow-hidden tabular-nums">
        {preview.lines.map((l) => {
          const perUnit =
            l.estimatedInt !== null && qty > 0 ? Math.round(l.estimatedInt / qty) : null
          return (
            <div
              key={l.category}
              className="flex items-center justify-between px-space-sm py-2 text-xs"
            >
              <span>{l.description}</span>
              <div className="flex items-center gap-space-sm">
                {perUnit !== null && (
                  <span className="text-xs text-text-subtle">
                    ({formatMoney(perUnit)} / {resolvedUnitLabel})
                  </span>
                )}
                <strong>
                  {l.estimatedInt === null
                    ? t('dashboard.hiddenByRole')
                    : `${formatMoney(l.estimatedInt)} ${t('app.currency')}`}
                </strong>
              </div>
            </div>
          )
        })}
      </div>

      {/* Unit vs Total KPIs */}
      <div className="grid grid-cols-2 gap-space-sm tabular-nums">
        <div className="p-space-sm rounded-xl bg-surface-subtle border border-border flex flex-col gap-0.5">
          <span className="text-xs text-text-subtle">{t('costing.unitCost')}</span>
          <strong className="text-sm font-semibold text-text">
            {p ? `${formatMoney(p.unitCostInt)} ${t('app.currency')}` : t('dashboard.hiddenByRole')}
          </strong>
        </div>
        <div className="p-space-sm rounded-xl bg-surface-subtle border border-border flex flex-col gap-0.5">
          <span className="text-xs text-text-subtle">{t('costing.profitPerPiece')}</span>
          <strong
            className={`text-sm font-semibold ${
              !p ? 'text-text' : p.profitPerPieceInt < 0 ? 'text-danger' : 'text-success'
            }`}
          >
            {p ? `${formatMoney(p.profitPerPieceInt)} ${t('app.currency')}` : t('dashboard.hiddenByRole')}
          </strong>
        </div>
      </div>

      {/* Totals */}
      <div className="border-t border-border pt-space-sm flex flex-col gap-space-xs tabular-nums text-sm">
        <div className="flex justify-between">
          <span>{t('production.estimatedCost')}</span>
          <strong>
            {preview.estimatedCostInt === null
              ? t('dashboard.hiddenByRole')
              : `${formatMoney(preview.estimatedCostInt)} ${t('app.currency')}`}
          </strong>
        </div>
        <div className="flex justify-between">
          <span>{t('production.sellingPrice')}</span>
          <strong>
            {formatMoney(preview.sellingPriceInt)} {t('app.currency')}
          </strong>
        </div>
        <div
          className={`flex justify-between ${
            preview.profitInt !== null && preview.profitInt < 0 ? 'text-danger' : 'text-success'
          }`}
        >
          <span>{t('production.profit')}</span>
          <strong>
            {preview.profitInt === null
              ? t('dashboard.hiddenByRole')
              : `${formatMoney(preview.profitInt)} ${t('app.currency')}`}
          </strong>
        </div>
        <div className="flex justify-between text-text-muted">
          <span>{t('production.margin')}</span>
          <strong>
            {preview.profitMarginPctInt === null
              ? t('dashboard.hiddenByRole')
              : formatPercent(preview.profitMarginPctInt)}
          </strong>
        </div>
        {p && (
          <div className="flex justify-between text-text-muted text-xs">
            <span>{t('costing.breakEven')}</span>
            <strong>
              {formatMoney(p.breakEvenPriceInt)} {t('app.currency')} / {resolvedUnitLabel}
            </strong>
          </div>
        )}
      </div>

      {/* Recommended Pricing Tiers (20/30/40/50%) */}
      {p && p.unitCostInt > 0 && (
        <div className="border-t border-border pt-space-sm flex flex-col gap-space-xs">
          <div className="text-xs text-text font-semibold">
            {t('costing.recommendedTitle')}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-space-xs tabular-nums">
            {tiers.map((tier) => (
              <Button
                key={tier.pct}
                variant="outline"
                type="button"
                onClick={() => onApplyRecommendedPrice?.(toDecimalPrice(tier.val))}
                className="!h-auto p-space-xs flex-col items-center gap-0.5 bg-surface-subtle hover:bg-primary-fixed/30"
                title={t('costing.applyPriceHint')}
              >
                <span className="text-xs text-text-subtle">{tier.pct}%</span>
                <strong className="text-xs text-primary">
                  {formatMoney(tier.val)}
                </strong>
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
