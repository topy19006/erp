import { useEffect, useMemo } from 'react'
import { AlertTriangle, Calculator, CheckCircle2 } from 'lucide-react'
import {
  MAX_PROFIT_PCT,
  MIN_PROFIT_PCT,
  PROFIT_MARGIN_PRESETS,
  calculateRealPricingAndBreakEven
} from '@shared/pricingMath'
import { Input } from '@renderer/components/ui/FormControls'
import { useTranslation } from 'react-i18next'

export interface ProfitBreakEvenCardProps {
  qty: number
  unitLabel?: string
  materialCostTotalEgp: number | null
  onMaterialCostChange: (nextEgp: number | null) => void
  fixedSetupCostEgp?: number
  otherVariableCostTotalEgp?: number
  profitPct: number | null
  onProfitPctChange: (nextPct: number) => void
  onApplySellingPrice: (res: { unitPriceEgp: number; totalPriceEgp: number }) => void
}

export function ProfitBreakEvenCard({
  qty,
  unitLabel,
  materialCostTotalEgp,
  onMaterialCostChange,
  fixedSetupCostEgp = 0,
  otherVariableCostTotalEgp = 0,
  profitPct,
  onProfitPctChange,
  onApplySellingPrice
}: ProfitBreakEvenCardProps) {
  const { t } = useTranslation()
  const unit = unitLabel ?? t('costing.unitPiece')
  const hasInputs =
    materialCostTotalEgp !== null &&
    materialCostTotalEgp > 0 &&
    profitPct !== null &&
    profitPct >= MIN_PROFIT_PCT

  const calc = useMemo(() => {
    if (!hasInputs) return null
    return calculateRealPricingAndBreakEven({
      qty,
      materialCostTotalEgp: materialCostTotalEgp!,
      fixedSetupCostEgp,
      otherVariableCostTotalEgp,
      profitPct: profitPct!
    })
  }, [hasInputs, qty, materialCostTotalEgp, fixedSetupCostEgp, otherVariableCostTotalEgp, profitPct])

  useEffect(() => {
    if (!calc) return
    onApplySellingPrice({
      unitPriceEgp: calc.unitSellingPriceEgp,
      totalPriceEgp: calc.sellingTotalEgp
    })
  }, [calc, onApplySellingPrice])

  return (
    <div className="p-4 rounded-xl border border-primary/30 bg-surface-subtle space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-sm text-text">
          <Calculator size={16} className="text-primary" />
          <span>{t('costing.realPricingTitle')}</span>
        </div>
        <span className="text-xs text-text-muted">{t('costing.qtyLabel')} {qty > 0 ? qty : '—'} {unit}</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
        <Input
          label={t('costing.materialCost')}
          type="number"
          min="0"
          step="0.01"
          placeholder={t('costing.materialCostPlaceholder')}
          value={
            materialCostTotalEgp === null
              ? ''
              : String(Math.round(materialCostTotalEgp * 100) / 100)
          }
          onChange={(e) => {
            const raw = e.target.value.trim()
            onMaterialCostChange(raw === '' ? null : Math.max(0, Number(raw) || 0))
          }}
        />
        <div className="p-2.5 rounded-lg bg-surface border border-border text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-text-muted">{t('costing.fixedSetup')}</span>
            <strong className="tabular-nums">{fixedSetupCostEgp.toFixed(2)} {t('common.currencyEgp')}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">{t('costing.otherVariable')}</span>
            <strong className="tabular-nums">{otherVariableCostTotalEgp.toFixed(2)} {t('common.currencyEgp')}</strong>
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-surface border border-border text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-text-muted">{t('costing.totalRealCost')}</span>
            <strong className="tabular-nums text-text">
              {calc ? `${calc.totalCostEgp.toFixed(2)} ${t('common.currencyEgp')}` : '—'}
            </strong>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">{t('costing.unitCostOf')} {unit}:</span>
            <strong className="tabular-nums">{calc ? `${calc.unitCostEgp.toFixed(2)} ${t('common.currencyEgp')}` : '—'}</strong>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-text-muted">{t('costing.chooseMargin')}</span>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={MIN_PROFIT_PCT}
              max={MAX_PROFIT_PCT}
              step={1}
              value={profitPct ?? MIN_PROFIT_PCT}
              onChange={(e) => onProfitPctChange(Number(e.target.value))}
              className="w-36 accent-primary"
            />
            <span className="px-2 py-0.5 rounded bg-primary text-white text-xs font-bold tabular-nums">
              {profitPct === null ? '—' : `${profitPct}%`}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PROFIT_MARGIN_PRESETS.map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => onProfitPctChange(pct)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                profitPct === pct
                  ? 'bg-primary text-white border-primary'
                  : 'bg-surface text-text border-border hover:border-primary'
              }`}
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>

      {!calc ? (
        <div className="text-xs px-3 py-2.5 rounded-lg border border-border bg-surface text-text-muted">
          {t('costing.hint')}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-lg bg-surface border border-border">
              <div className="text-text-muted">{t('costing.sellingPriceOf')} {unit}</div>
              <strong className="text-sm text-primary tabular-nums">{calc.unitSellingPriceEgp.toFixed(2)} {t('common.currencyEgp')}</strong>
            </div>
            <div className="p-2.5 rounded-lg bg-surface border border-border">
              <div className="text-text-muted">{t('costing.totalSellingPrice')}</div>
              <strong className="text-sm text-primary tabular-nums">{calc.sellingTotalEgp.toFixed(2)} {t('common.currencyEgp')}</strong>
            </div>
            <div className="p-2.5 rounded-lg bg-surface border border-border">
              <div className="text-text-muted">{t('costing.realNetProfit')}</div>
              <strong className="text-sm text-emerald-700 tabular-nums">{calc.profitEgp.toFixed(2)} {t('common.currencyEgp')}</strong>
            </div>
            <div className="sys-notice sys-notice-warn p-2.5">
              <div className="text-amber-900">{t('costing.breakEven')}</div>
              <strong className="text-sm text-amber-950 tabular-nums">
                {calc.breakEvenUnits === null
                  ? t('costing.notReached')
                  : `${calc.breakEvenUnits} ${unit} (${calc.breakEvenRevenueEgp?.toFixed(2)} ${t('common.currencyEgp')})`}
              </strong>
            </div>
          </div>

          <div
            className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg border ${
              calc.safetyStatus === 'safe'
                ? 'sys-notice sys-notice-success'
                : calc.safetyStatus === 'low_margin'
                  ? 'sys-notice sys-notice-warn'
                  : 'sys-notice sys-notice-danger'
            }`}
          >
            {calc.safetyStatus === 'safe' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
            <span>{calc.safetyMessage}</span>
          </div>
        </>
      )}
    </div>
  )
}
