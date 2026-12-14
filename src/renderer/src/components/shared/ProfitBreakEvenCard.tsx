import { useEffect, useMemo } from 'react'
import { AlertTriangle, Calculator, CheckCircle2 } from 'lucide-react'
import {
  MAX_PROFIT_PCT,
  MIN_PROFIT_PCT,
  PROFIT_MARGIN_PRESETS,
  calculateRealPricingAndBreakEven
} from '@shared/pricingMath'
import { Input } from '@renderer/components/ui/FormControls'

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
  unitLabel = 'قطعة',
  materialCostTotalEgp,
  onMaterialCostChange,
  fixedSetupCostEgp = 0,
  otherVariableCostTotalEgp = 0,
  profitPct,
  onProfitPctChange,
  onApplySellingPrice
}: ProfitBreakEvenCardProps) {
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
          <span>التسعير الحقيقي من تكلفة المواد ونقطة التعادل (ربح 10% – 100%)</span>
        </div>
        <span className="text-xs text-text-muted">الكمية: {qty > 0 ? qty : '—'} {unitLabel}</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
        <Input
          label="تكلفة المواد الفعلية (ج.م)"
          type="number"
          min="0"
          step="0.01"
          placeholder="أدخل تكلفة المواد..."
          value={materialCostTotalEgp === null ? '' : String(materialCostTotalEgp)}
          onChange={(e) => {
            const raw = e.target.value.trim()
            onMaterialCostChange(raw === '' ? null : Math.max(0, Number(raw) || 0))
          }}
        />
        <div className="p-2.5 rounded-lg bg-surface border border-border text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-text-muted">تكلفة ثابتة / تجهيز:</span>
            <strong className="tabular-nums">{fixedSetupCostEgp.toFixed(2)} ج.م</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">تشغيل / عمالة إضافية:</span>
            <strong className="tabular-nums">{otherVariableCostTotalEgp.toFixed(2)} ج.م</strong>
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-surface border border-border text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-text-muted">إجمالي التكلفة الحقيقية:</span>
            <strong className="tabular-nums text-text">
              {calc ? `${calc.totalCostEgp.toFixed(2)} ج.م` : '—'}
            </strong>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">تكلفة الـ{unitLabel}:</span>
            <strong className="tabular-nums">{calc ? `${calc.unitCostEgp.toFixed(2)} ج.م` : '—'}</strong>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-text-muted">اختر نسبة الربح (10% إلى 100%):</span>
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
          أدخل تكلفة المواد الفعلية واختر نسبة الربح (من 10% إلى 100%) لحساب سعر البيع الحقيقي ونقطة التعادل.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-lg bg-surface border border-border">
              <div className="text-text-muted">سعر بيع الـ{unitLabel}</div>
              <strong className="text-sm text-primary tabular-nums">{calc.unitSellingPriceEgp.toFixed(2)} ج.م</strong>
            </div>
            <div className="p-2.5 rounded-lg bg-surface border border-border">
              <div className="text-text-muted">إجمالي سعر البيع</div>
              <strong className="text-sm text-primary tabular-nums">{calc.sellingTotalEgp.toFixed(2)} ج.م</strong>
            </div>
            <div className="p-2.5 rounded-lg bg-surface border border-border">
              <div className="text-text-muted">صافي الربح الحقيقي</div>
              <strong className="text-sm text-emerald-700 tabular-nums">{calc.profitEgp.toFixed(2)} ج.م</strong>
            </div>
            <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-300">
              <div className="text-amber-900">نقطة التعادل</div>
              <strong className="text-sm text-amber-950 tabular-nums">
                {calc.breakEvenUnits === null
                  ? 'غير محقق'
                  : `${calc.breakEvenUnits} ${unitLabel} (${calc.breakEvenRevenueEgp?.toFixed(2)} ج.م)`}
              </strong>
            </div>
          </div>

          <div
            className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg border ${
              calc.safetyStatus === 'safe'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : calc.safetyStatus === 'low_margin'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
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
