import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Button } from '@renderer/components/ui/Button'
import { useToastStore } from '@renderer/components/ui/Toast'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/**
 * مصفوفة السعر (حل 5) + حارس الهامش (7) + نسخ الكمية (6) + المستويات (8) + مدة التسليم (9).
 *
 * كل خلية بتتعرض بسعرها وتكلفتها وهامشها، والمكوّنات اللي دخلت الحساب مكتوبة
 * فوق الجدول. الفلوس بتتعرض بخانتين عشريتين؛ الحساب جوه المحرك بـDecimal من
 * غير تقريب وسطي.
 */

const money = (value: number): string => value.toFixed(2)

function parseNumbers(raw: string): number[] {
  return raw
    .split(/[,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
}

/**
 * عروض محتاجة متابعة (حل 10): الصالحية من الإعدادات، والعرض المنتهي لازم
 * يتعاد تسعيره بسعر اليوم قبل ما يتحول لأمر.
 */
function FollowUpQuotes(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const quotesQ = useQuery({ queryKey: ['quotes-followup'], queryFn: () => window.api.listQuotesForFollowUp() })
  const quotes = quotesQ.data ?? []

  const repriceMut = useMutation({
    mutationFn: (quotationId: number) => window.api.repriceLcQuotation(quotationId),
    onSuccess: () => {
      pushToast('success', t('priceMatrix.quotes.repriced'))
      void qc.invalidateQueries({ queryKey: ['quotes-followup'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <Section title={t('priceMatrix.quotes.title')}>
      {quotes.length === 0 ? (
        <div className="text-[12px] text-text-muted">{t('priceMatrix.quotes.none')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr>
                {['number', 'customer', 'quoteDate', 'validUntil', 'total', 'status', ''].map((key) => (
                  <th
                    key={key}
                    className="border border-border bg-surface-subtle px-2 py-1 text-right text-[11px] text-text-muted"
                  >
                    {key ? t(`priceMatrix.quotes.${key}`) : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {quotes.map((quote) => (
                <tr key={`${quote.source}-${quote.id}`} className={quote.expired ? 'bg-warn-bg' : ''}>
                  <td className="border border-border px-2 py-1 tabular-nums">{quote.quoteNumber}</td>
                  <td className="border border-border px-2 py-1">{quote.customerName}</td>
                  <td className="border border-border px-2 py-1 tabular-nums">{quote.quoteDate}</td>
                  <td className="border border-border px-2 py-1 tabular-nums">{quote.validUntil}</td>
                  <td className="border border-border px-2 py-1 tabular-nums">{money(quote.totalEgp)} ج</td>
                  <td className={`border border-border px-2 py-1 ${quote.expired ? 'text-warn' : ''}`}>
                    {quote.expired ? t('priceMatrix.quotes.expired') : quote.status}
                  </td>
                  <td className="border border-border px-2 py-1 text-center">
                    {quote.expired && quote.source === 'lc' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => repriceMut.mutate(quote.id)}
                        disabled={repriceMut.isPending}
                      >
                        {t('priceMatrix.quotes.reprice')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 text-[11px] text-text-subtle">{t('priceMatrix.quotes.note')}</div>
        </div>
      )}
    </Section>
  )
}

/**
 * نسبة تحويل العروض (حل 28): كام عرض اتقدم واتحول واترفض لكل قسم، ومين لسه
 * مردّش وفات ميعاد متابعته.
 */
function QuoteConversion(): JSX.Element {
  const { t } = useTranslation()
  const [from, setFrom] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    return d.toISOString().slice(0, 10)
  })
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10))
  const statsQ = useQuery({
    queryKey: ['quote-conversion', from, to],
    queryFn: () => window.api.getQuoteConversionStats({ from, to })
  })
  const stats = statsQ.data

  return (
    <Section title={t('priceMatrix.quotes.conversionTitle')}>
      <div className="flex flex-wrap items-end gap-3 mb-3">
        <Input label={t('priceMatrix.quotes.fromDate')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input label={t('priceMatrix.quotes.toDate')} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {stats && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr>
                  {['colSource', 'convTotal', 'converted', 'rejected', 'open', 'pct', 'openValue'].map((key) => (
                    <th key={key} className="border border-border bg-surface-subtle px-2 py-1 text-right text-[11px] text-text-muted">
                      {t(`priceMatrix.quotes.${key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...stats.rows, stats.totals].map((row, idx) => (
                  <tr key={`${row.source}-${idx}`} className={idx === stats.rows.length ? 'font-bold' : ''}>
                    <td className="border border-border px-2 py-1">
                      {idx === stats.rows.length ? t('priceMatrix.quotes.all') : t(`priceMatrix.quotes.source.${row.source}`)}
                    </td>
                    <td className="border border-border px-2 py-1 tabular-nums">{row.total}</td>
                    <td className="border border-border px-2 py-1 tabular-nums">{row.converted}</td>
                    <td className="border border-border px-2 py-1 tabular-nums">{row.rejected}</td>
                    <td className="border border-border px-2 py-1 tabular-nums">{row.open}</td>
                    <td className="border border-border px-2 py-1 tabular-nums">{row.conversionPct}%</td>
                    <td className="border border-border px-2 py-1 tabular-nums">{money(row.openValueEgp)} ج</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4">
            <div className="text-[12px] font-bold text-text-muted mb-1">{t('priceMatrix.quotes.awaitingTitle')}</div>
            {stats.awaitingReply.length === 0 ? (
              <div className="text-[12px] text-text-subtle">{t('priceMatrix.quotes.noAwaiting')}</div>
            ) : (
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr>
                    {['number', 'customer', 'phone', 'followUpDue', 'total', ''].map((key) => (
                      <th key={key} className="border border-border bg-surface-subtle px-2 py-1 text-right text-[11px] text-text-muted">
                        {key ? t(`priceMatrix.quotes.${key}`) : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {stats.awaitingReply.map((row) => (
                    <tr key={`${row.source}-${row.quoteNumber}`} className={row.expired ? 'bg-warn-bg' : ''}>
                      <td className="border border-border px-2 py-1 tabular-nums">{row.quoteNumber}</td>
                      <td className="border border-border px-2 py-1">{row.customerName}</td>
                      <td className="border border-border px-2 py-1 tabular-nums">{row.customerPhone || '—'}</td>
                      <td className="border border-border px-2 py-1 tabular-nums">{row.followUpDue}</td>
                      <td className="border border-border px-2 py-1 tabular-nums">{money(row.totalEgp)} ج</td>
                      <td className={`border border-border px-2 py-1 ${row.expired ? 'text-warn' : ''}`}>
                        {row.expired ? t('priceMatrix.quotes.expired') : t(`priceMatrix.quotes.source.${row.source}`)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="mt-2 text-[11px] text-text-subtle">{t('priceMatrix.quotes.awaitingHint')}</div>
          </div>
        </>
      )}
    </Section>
  )
}


/**
 * سجل تغييرات الأسعار (حل 29): كل تغيير في رقم سعر بيتسجل بالقيمة القديمة
 * والجديدة ومين عمله وامتى.
 */
function PriceHistorySection(): JSX.Element {
  const { t } = useTranslation()
  const historyQ = useQuery({ queryKey: ['price-history'], queryFn: () => window.api.listPriceHistory({ limit: 100 }) })
  const rows = historyQ.data ?? []
  return (
    <Section title={t('priceMatrix.history.title')} description={t('priceMatrix.history.hint')}>
      {rows.length === 0 ? (
        <div className="text-[12px] text-text-muted">{t('priceMatrix.history.empty')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr>
                {['changedAt', 'entity', 'field', 'old', 'new', 'by', 'reason'].map((key) => (
                  <th key={key} className="border border-border bg-surface-subtle px-2 py-1 text-right text-[11px] text-text-muted">
                    {t(`priceMatrix.history.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="border border-border px-2 py-1 tabular-nums" dir="ltr">
                    {row.changedAt.slice(0, 16).replace('T', ' ')}
                  </td>
                  <td className="border border-border px-2 py-1">
                    {t(`priceMatrix.history.entity_${row.entityType}`, { defaultValue: row.entityType })} #{row.entityId}
                  </td>
                  <td className="border border-border px-2 py-1">{row.fieldName}</td>
                  <td className="border border-border px-2 py-1 tabular-nums" dir="ltr">
                    {row.oldValueInt ?? '—'}
                  </td>
                  <td className="border border-border px-2 py-1 tabular-nums" dir="ltr">
                    {row.newValueInt ?? '—'}
                  </td>
                  <td className="border border-border px-2 py-1">{row.changedByName || '—'}</td>
                  <td className="border border-border px-2 py-1">{row.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}

export function PriceMatrixPage(): JSX.Element {
  const { t } = useTranslation()
  const [recipeId, setRecipeId] = useState<number | null>(null)
  const [marginPct, setMarginPct] = useState('30')
  const [setupPerColor, setSetupPerColor] = useState('50')
  const [quantitiesRaw, setQuantitiesRaw] = useState('100, 250, 500, 1000')
  const [colorsRaw, setColorsRaw] = useState('1, 2, 3')
  const [minMargin, setMinMargin] = useState('15')
  const [priceLevelId, setPriceLevelId] = useState('')
  const [urgency, setUrgency] = useState<'normal' | 'fast' | 'urgent'>('normal')
  const [quickQtys, setQuickQtys] = useState(['200', '500', '1000'])
  const [quickColors, setQuickColors] = useState('2')

  const recipesQ = useQuery({ queryKey: ['cost-recipes'], queryFn: () => window.api.listCostRecipes() })
  const levelsQ = useQuery({ queryKey: ['price-levels'], queryFn: () => window.api.listPriceLevels() })
  const recipes = recipesQ.data ?? []
  const levels = levelsQ.data ?? []
  const activeRecipeId = recipeId ?? recipes[0]?.id ?? null

  const quantities = parseNumbers(quantitiesRaw)
  const colorCounts = parseNumbers(colorsRaw).map((n) => Math.floor(n))
  const margin = Number(marginPct)
  const setup = Number(setupPerColor)
  const floor = Number(minMargin)
  const levelId = priceLevelId ? Number(priceLevelId) : null

  const matrixQ = useQuery({
    queryKey: ['price-matrix', activeRecipeId, margin, setup, quantities, colorCounts, floor, levelId, urgency],
    queryFn: () =>
      window.api.priceMatrix({
        recipeId: activeRecipeId as number,
        marginPct: Number.isFinite(margin) ? margin : 0,
        setupPerColorEgp: Number.isFinite(setup) ? setup : 0,
        quantities,
        colorCounts,
        minMarginPct: Number.isFinite(floor) && floor > 0 ? floor : undefined,
        priceLevelId: levelId,
        urgency
      }),
    enabled: activeRecipeId !== null && quantities.length > 0 && colorCounts.length > 0
  })

  const quickNumbers = quickQtys.map((q) => Math.floor(Number(q) || 0)).filter((q) => q > 0)
  const quickQ = useQuery({
    queryKey: ['price-quick', activeRecipeId, margin, setup, quickNumbers, quickColors, levelId, urgency],
    queryFn: () =>
      window.api.priceMatrix({
        recipeId: activeRecipeId as number,
        marginPct: Number.isFinite(margin) ? margin : 0,
        setupPerColorEgp: Number.isFinite(setup) ? setup : 0,
        quantities: quickNumbers,
        colorCounts: [Math.floor(Number(quickColors) || 1)],
        priceLevelId: levelId,
        urgency
      }),
    enabled: activeRecipeId !== null && quickNumbers.length > 0
  })

  const view = matrixQ.data
  const quick = quickQ.data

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
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('priceMatrix.title')} />
      </div>

      <Section title={t('priceMatrix.inputs')}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.priceLevel')}</span>
            <Select value={priceLevelId} onChange={(e) => setPriceLevelId(e.target.value)}>
              <option value="">{t('priceMatrix.noLevel')}</option>
              {levels.map((level) => (
                <option key={level.id} value={String(level.id)}>
                  {level.nameAr} — {level.marginPct}%
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.margin')}</span>
            <Input
              value={levelId ? String(levels.find((l) => l.id === levelId)?.marginPct ?? marginPct) : marginPct}
              onChange={(e) => setMarginPct(e.target.value)}
              inputMode="decimal"
              disabled={levelId !== null}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.urgency')}</span>
            <Select value={urgency} onChange={(e) => setUrgency(e.target.value as typeof urgency)}>
              <option value="normal">{t('priceMatrix.urgencyNormal')}</option>
              <option value="fast">{t('priceMatrix.urgencyFast')}</option>
              <option value="urgent">{t('priceMatrix.urgencyUrgent')}</option>
            </Select>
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
              <span className="font-semibold text-text tabular-nums">{money(view.perPieceCostEgp)} ج</span>
              <div className="text-text-subtle tabular-nums">
                {t('priceMatrix.breakdownPerPiece', {
                  materials: money(view.perPieceBreakdown.materialsEgp),
                  labor: money(view.perPieceBreakdown.laborEgp),
                  waste: money(view.perPieceBreakdown.wasteEgp),
                  overhead: money(view.perPieceBreakdown.overheadEgp),
                  operations: money(view.perPieceBreakdown.operationsEgp)
                })}
              </div>
            </div>
            <div>
              {t('priceMatrix.fixedPerOrder')}:{' '}
              <span className="font-semibold text-text tabular-nums">{money(view.fixedPerOrderEgp)} ج</span>
              <div className="text-text-subtle tabular-nums">
                {t('priceMatrix.breakdownPerOrder', {
                  materials: money(view.perOrderBreakdown.materialsEgp),
                  waste: money(view.perOrderBreakdown.wasteEgp),
                  overhead: money(view.perOrderBreakdown.overheadEgp),
                  operations: money(view.perOrderBreakdown.operationsEgp)
                })}
              </div>
            </div>
            <div className="text-text-subtle">
              {t('priceMatrix.applied', {
                margin: view.appliedMarginPct,
                factor: view.priceFactor,
                urgency: t(
                  view.urgency === 'fast'
                    ? 'priceMatrix.urgencyFast'
                    : view.urgency === 'urgent'
                      ? 'priceMatrix.urgencyUrgent'
                      : 'priceMatrix.urgencyNormal'
                )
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
                        <div className="text-[13px] font-bold text-text tabular-nums">{money(cell.sellingPriceEgp)} ج</div>
                        <div className="text-[10.5px] text-text-muted tabular-nums">
                          {t('priceMatrix.cost')} {money(cell.costPerPieceEgp)}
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

      <FollowUpQuotes />
      <QuoteConversion />

      <Section title={t('priceMatrix.quickTitle')}>
        <div className="flex flex-wrap items-end gap-2">
          {quickQtys.map((value, index) => (
            <label key={index} className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('priceMatrix.quickQty', { index: index + 1 })}</span>
              <Input
                className="w-24"
                value={value}
                inputMode="numeric"
                onChange={(e) => setQuickQtys((prev) => prev.map((q, i) => (i === index ? e.target.value : q)))}
              />
            </label>
          ))}
          <label className="space-y-1">
            <span className="text-[11px] text-text-muted">{t('priceMatrix.colors')}</span>
            <Input className="w-20" value={quickColors} onChange={(e) => setQuickColors(e.target.value)} inputMode="numeric" />
          </label>
        </div>

        {quick && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr>
                  <th className="border border-border bg-surface-subtle px-2 py-1 text-right text-[11px] text-text-muted">
                    {t('priceMatrix.metric')}
                  </th>
                  {quick.quantities.map((qty) => (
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
                {(['costPerPieceEgp', 'sellingPriceEgp', 'profitPerPieceEgp', 'marginPct', 'orderRevenueEgp'] as const).map(
                  (metric) => (
                    <tr key={metric}>
                      <th className="border border-border px-2 py-1 text-right text-[11.5px] font-semibold text-text">
                        {t(`priceMatrix.quick.${metric}`)}
                      </th>
                      {quick.rows[0]!.cells.map((cell) => (
                        <td key={cell.qty} className="border border-border px-2 py-1 text-center tabular-nums">
                          {metric === 'marginPct' ? `${cell.marginPct.toFixed(1)}%` : `${money(cell[metric])} ج`}
                        </td>
                      ))}
                    </tr>
                  )
                )}
              </tbody>
            </table>
            <div className="mt-2 text-[11px] text-text-subtle">{t('priceMatrix.quickNote')}</div>
          </div>
        )}
      </Section>
      <PriceHistorySection />
    </div>
  )
}
