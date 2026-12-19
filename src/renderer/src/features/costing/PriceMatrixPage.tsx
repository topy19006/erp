import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'

/**
 * مصفوفة السعر (الحل 5 + حارس الهامش في الحل 7).
 *
 * العميل بيسأل «بكام ٢٠٠؟ وبكام ١٠٠٠؟» — الجواب نفس المعادلة بكميات مختلفة.
 * كل خلية بتتعرض بسعرها وتكلفتها وهامشها، والمكوّنات اللي دخلت الحساب مكتوبة
 * فوق الجدول: تكلفة القطعة المتغيرة وثابت الأمر من الوصفة، وتجهيز اللون من
 * إدخال المستخدم. فالخلية تتحسب بالإيد من اللي مكتوب على الشاشة.
 */

function parseNumbers(raw: string): number[] {
  return raw
    .split(/[,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
}

export function PriceMatrixPage(): JSX.Element {
  const { t } = useTranslation()
  const [recipeId, setRecipeId] = useState<number | null>(null)
  const [marginPct, setMarginPct] = useState('30')
  const [setupPerColor, setSetupPerColor] = useState('50')
  const [quantitiesRaw, setQuantitiesRaw] = useState('100, 250, 500, 1000')
  const [colorsRaw, setColorsRaw] = useState('1, 2, 3')
  const [minMargin, setMinMargin] = useState('15')

  const recipesQ = useQuery({ queryKey: ['cost-recipes'], queryFn: () => window.api.listCostRecipes() })
  const recipes = recipesQ.data ?? []
  const activeRecipeId = recipeId ?? recipes[0]?.id ?? null

  const quantities = parseNumbers(quantitiesRaw)
  const colorCounts = parseNumbers(colorsRaw).map((n) => Math.floor(n))
  const margin = Number(marginPct)
  const setup = Number(setupPerColor)
  const floor = Number(minMargin)

  const matrixQ = useQuery({
    queryKey: ['price-matrix', activeRecipeId, margin, setup, quantities, colorCounts, floor],
    queryFn: () =>
      window.api.priceMatrix({
        recipeId: activeRecipeId as number,
        marginPct: Number.isFinite(margin) ? margin : 0,
        setupPerColorEgp: Number.isFinite(setup) ? setup : 0,
        quantities,
        colorCounts,
        minMarginPct: Number.isFinite(floor) && floor > 0 ? floor : undefined
      }),
    enabled: activeRecipeId !== null && quantities.length > 0 && colorCounts.length > 0
  })

  const view = matrixQ.data

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('priceMatrix.title')}
        subtitle={t('priceMatrix.subtitle')}
        actions={
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.recipe')}</span>
            <Select
              value={activeRecipeId ? String(activeRecipeId) : ''}
              onChange={(e) => setRecipeId(Number(e.target.value))}
            >
              {recipes.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.nameAr}
                </option>
              ))}
            </Select>
          </label>
        }
      />

      <Section title={t('priceMatrix.inputs')}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.margin')}</span>
            <Input value={marginPct} onChange={(e) => setMarginPct(e.target.value)} inputMode="decimal" />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.setupPerColor')}</span>
            <Input value={setupPerColor} onChange={(e) => setSetupPerColor(e.target.value)} inputMode="decimal" />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.quantities')}</span>
            <Input value={quantitiesRaw} onChange={(e) => setQuantitiesRaw(e.target.value)} dir="ltr" />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.colors')}</span>
            <Input value={colorsRaw} onChange={(e) => setColorsRaw(e.target.value)} dir="ltr" />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.minMargin')}</span>
            <Input value={minMargin} onChange={(e) => setMinMargin(e.target.value)} inputMode="decimal" />
          </label>
        </div>

        {view && (
          <div className="mt-3 rounded-[10px] bg-surface-subtle border border-border px-3 py-2 text-[11.5px] text-text-muted space-y-1">
            <div>
              {t('priceMatrix.perPieceCost')}:{' '}
              <span className="font-semibold text-text tabular-nums">{view.perPieceCostEgp.toFixed(4)} ج</span>
              <div className="text-text-subtle tabular-nums" dir="rtl">
                {t('priceMatrix.breakdownPerPiece', {
                  materials: view.perPieceBreakdown.materialsEgp.toFixed(4),
                  labor: view.perPieceBreakdown.laborEgp.toFixed(4),
                  waste: view.perPieceBreakdown.wasteEgp.toFixed(4),
                  overhead: view.perPieceBreakdown.overheadEgp.toFixed(4),
                  operations: view.perPieceBreakdown.operationsEgp.toFixed(4)
                })}
              </div>
            </div>
            <div>
              {t('priceMatrix.fixedPerOrder')}:{' '}
              <span className="font-semibold text-text tabular-nums">{view.fixedPerOrderEgp.toFixed(4)} ج</span>
              <div className="text-text-subtle tabular-nums" dir="rtl">
                {t('priceMatrix.breakdownPerOrder', {
                  materials: view.perOrderBreakdown.materialsEgp.toFixed(4),
                  waste: view.perOrderBreakdown.wasteEgp.toFixed(4),
                  overhead: view.perOrderBreakdown.overheadEgp.toFixed(4),
                  operations: view.perOrderBreakdown.operationsEgp.toFixed(4)
                })}
              </div>
            </div>
            <div className="text-text-subtle">
              {t('priceMatrix.formula', {
                setup: view.setupPerColorEgp.toFixed(2),
                margin: view.marginPct
              })}
            </div>
          </div>
        )}

        {matrixQ.isError && (
          <div className="mt-3 rounded-[10px] bg-warn-bg px-3 py-2 text-[11.5px] text-warn">
            {matrixQ.error instanceof Error ? matrixQ.error.message : String(matrixQ.error)}
          </div>
        )}

        {view?.warnings.map((warning) => (
          <div key={warning} className="mt-2 rounded-[10px] bg-warn-bg px-3 py-2 text-[11.5px] text-warn">
            {warning}
          </div>
        ))}
      </Section>

      {view && (
        <Section title={t('priceMatrix.matrix')}>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr>
                  <th className="border border-border bg-surface-subtle px-2 py-1 text-right text-[11px] text-text-muted">
                    {t('priceMatrix.colorsCol')}
                  </th>
                  {view.quantities.map((qty) => (
                    <th
                      key={qty}
                      className="border border-border bg-surface-subtle px-2 py-1 text-center text-[11px] text-text-muted tabular-nums"
                    >
                      {qty}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={row.colorCount}>
                    <th className="border border-border px-2 py-1 text-right text-[11.5px] font-semibold text-text">
                      {t('priceMatrix.colorRow', { count: row.colorCount })}
                    </th>
                    {row.cells.map((cell) => (
                      <td
                        key={`${row.colorCount}-${cell.qty}`}
                        className={`border border-border px-2 py-1.5 text-center align-top ${
                          cell.belowFloor ? 'bg-warn-bg' : ''
                        }`}
                      >
                        <div className="text-[13px] font-bold text-text tabular-nums">
                          {cell.sellingPriceEgp.toFixed(2)} ج
                        </div>
                        <div className="text-[10.5px] text-text-muted tabular-nums">
                          {t('priceMatrix.cost')} {cell.costPerPieceEgp.toFixed(2)}
                        </div>
                        <div
                          className={`text-[10.5px] tabular-nums ${cell.belowFloor ? 'text-warn' : 'text-text-subtle'}`}
                        >
                          {t('priceMatrix.marginShort')} {cell.marginPct.toFixed(1)}%
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 text-[11px] text-text-subtle">{t('priceMatrix.footer')}</div>
        </Section>
      )}
    </div>
  )
}
