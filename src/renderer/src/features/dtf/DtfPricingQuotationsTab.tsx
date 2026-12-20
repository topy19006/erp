import { useEffect, useState } from 'react'
import { quotationStatusLabel } from '@renderer/lib/status'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDown, ArrowRightLeft, ShoppingCart } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

export function DtfPricingQuotationsTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const customersQ = useQuery({ queryKey: ['parties', 'customer'], queryFn: () => window.api.listParties('customer') })
  const quotesQ = useQuery({ queryKey: ['dtf-quotations'], queryFn: () => window.api.listDtfQuotations() })

  const [customerId, setCustomerId] = useState<number>(1)
  const [pricingMode, setPricingMode] = useState<'by_meter' | 'by_transfer_band' | 'by_pressed_piece'>('by_meter')
  const [qty, setQty] = useState('25')
  const [widthCm, setWidthCm] = useState('20')
  const [heightCm, setHeightCm] = useState('25')
  const [manualTotal, setManualTotal] = useState('')
  const [includeSetupFee, setIncludeSetupFee] = useState(true)
  const [isRush, setIsRush] = useState(false)

  const [preview, setPreview] = useState<Awaited<ReturnType<typeof window.api.previewDtfCommercialPrice>> | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      void window.api
        .previewDtfCommercialPrice({
          customerId: customerId > 0 ? customerId : null,
          pricingMode,
          qualityMode: 'normal',
          rollWidthCm: 60,
          isRush,
          isSpecialFilm: false,
          includeSetupFee,
          manualTotalPrice: manualTotal !== '' ? Number(manualTotal) : null,
          designs: [
            {
              designName: t('dtf.defaultQuoteDesign'),
              widthCm: Math.max(1, Number(widthCm) || 20),
              heightCm: Math.max(1, Number(heightCm) || 25),
              qty: Math.max(1, Number(qty) || 1)
            }
          ]
        })
        .then(setPreview)
        .catch(() => {})
    }, 150)
    return () => clearTimeout(timer)
  }, [customerId, pricingMode, qty, widthCm, heightCm, manualTotal, includeSetupFee, isRush])

  const today = localIsoDate()

  const handleCreateQuote = async () => {
    try {
      const q = await window.api.createDtfQuotation({
        customerId: customerId || (customersQ.data?.[0]?.id ?? 1),
        quoteDate: today,
        validUntil: today,
        notes: '',
        lines: [
          {
            description: t('dtf.quoteDescription', { qty }),
            pricingRequest: {
              pricingMode,
              qualityMode: 'normal',
              rollWidthCm: 60,
              isRush,
              isSpecialFilm: false,
              includeSetupFee,
              manualTotalPrice: manualTotal !== '' ? Number(manualTotal) : null,
              designs: [
                {
                  designName: t('dtf.defaultQuoteDesign'),
                  widthCm: Math.max(1, Number(widthCm) || 20),
                  heightCm: Math.max(1, Number(heightCm) || 25),
                  qty: Math.max(1, Number(qty) || 1)
                }
              ]
            }
          }
        ]
      })
      pushToast('success', t('dtf.quoteCreated', { number: q.quoteNumber }))
      await qc.invalidateQueries({ queryKey: ['dtf-quotations'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('dtf.pricingTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end mb-4">
          <Select label={t('sewing.customer')} value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
            {(customersQ.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select label={t('dtf.pricingModeLabel')} value={pricingMode} onChange={(e) => setPricingMode(e.target.value as 'by_meter' | 'by_transfer_band' | 'by_pressed_piece')}>
            <option value="by_meter">{t('dtf.modeByMeter')}</option>
            <option value="by_transfer_band">{t('dtf.modeByBand')}</option>
            <option value="by_pressed_piece">{t('dtf.modeByPiece')}</option>
          </Select>
          <Input label={t('dtf.widthCmLabel')} type="number" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
          <Input label={t('dtf.heightCmLabel')} type="number" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} />
          <Input label={t('dtf.qty')} type="number" value={qty} onChange={(e) => setQty(e.target.value)} />
          <Input label={t('dtf.manualPriceLabel')} type="number" value={manualTotal} onChange={(e) => setManualTotal(e.target.value)} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 text-xs">
          <div className="flex gap-4">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={includeSetupFee} onChange={(e) => setIncludeSetupFee(e.target.checked)} />
              <span>{t('dtf.setupFees')}</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
              <span>{t('silkscreen.rushFlagLabel')}</span>
            </label>
          </div>
          <Button size="sm" onClick={handleCreateQuote}>{t('dtf.createQuoteBtn')}</Button>
        </div>

        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">{t('dtf.bandLabel')}</div>
                <div className="font-bold">{preview.matchedTierName}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">{t('dtf.totalWithVat')}</div>
                <div className="font-bold text-primary text-sm tabular-nums">{fromMoneyInt(preview.totalWithVatInt).toFixed(2)}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">{t('dtf.estimatedCost')}</div>
                <div className="font-bold tabular-nums">{preview.estimatedCostInt !== null ? fromMoneyInt(preview.estimatedCostInt).toFixed(2) : '—'}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">{t('dtf.suggestedPrice')}</div>
                <div className="font-bold tabular-nums">{preview.suggestedPriceInt !== null ? fromMoneyInt(preview.suggestedPriceInt).toFixed(2) : '—'}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">{t('dtf.profitMargin')}</div>
                <div className="font-bold tabular-nums">{preview.marginPct !== null ? `${preview.marginPct}%` : '—'}</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {preview.minChargeApplied && <Badge tone="info">{t('dtf.minChargeApplied')}</Badge>}
              {preview.belowCostWarning && <Badge tone="danger">{t('dtf.warnBelowCost')}</Badge>}
              {preview.lowMarginWarning && <Badge tone="warning">{t('dtf.warnLowMargin')}</Badge>}
            </div>
          </div>
        )}
      </Section>

      <Section title={t('dtf.quotesTitle')}>
        <div className="sys-table-wrap">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                <th className="py-2 px-3">{t('dtf.colQuoteNo')}</th>
                <th className="py-2 px-3">{t('sewing.customer')}</th>
                <th className="py-2 px-3">{t('common.date')}</th>
                <th className="py-2 px-3">{t('dtf.colTotal')}</th>
                <th className="py-2 px-3">{t('common.status')}</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody>
              {(quotesQ.data ?? []).map((q) => (
                <tr key={q.id} className="border-b border-border/40">
                  <td className="py-2 px-3 font-mono font-bold">{q.quoteNumber}</td>
                  <td className="py-2 px-3">{q.customerName}</td>
                  <td className="py-2 px-3 tabular-nums">{q.quoteDate}</td>
                  <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(q.totalInt).toFixed(2)}</td>
                  <td className="py-2 px-3"><Badge tone="info">{quotationStatusLabel(t, q.status)}</Badge></td>
                  <td className="py-2 px-3 flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const res = await window.api.printDtfQuotationPdf(q.id)
                        if (!res.canceled) pushToast('success', t('common.exportedOk'))
                      }}
                    >
                      <FileDown className="w-3.5 h-3.5 ml-1" /> PDF
                    </Button>
                    {!q.convertedOrderId && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const ord = await window.api.convertDtfQuotation(q.id)
                          pushToast('success', t('dtf.convertedToOrder', { number: ord.orderNumber }))
                          await qc.invalidateQueries({ queryKey: ['dtf-quotations'] })
                          await qc.invalidateQueries({ queryKey: ['dtf-orders-v2'] })
                        }}
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5 ml-1" />{t('salesOrders.convertToProduction')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(q.convertedOrderId)}
                      title={t('salesOrders.badgeSales')}
                      onClick={async () => {
                        const order = await window.api.createSalesOrderFromQuote({
                          quoteKind: 'dtf',
                          quotationId: q.id
                        })
                        pushToast(
                          'success',
                          t('salesOrders.createdFromQuote', { number: order.orderNumber })
                        )
                        await qc.invalidateQueries({ queryKey: ['sales-orders'] })
                      }}
                    >
                      <ShoppingCart className="w-3.5 h-3.5 ml-1" />{t('salesOrders.createFromQuote')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}
