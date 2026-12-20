import { useState } from 'react'
import { quotationStatusLabel } from '@renderer/lib/status'
import { useRememberedId } from '@renderer/lib/lastUsed'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowRightLeft, FileText, Plus, ShoppingCart } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { localIsoDate } from '@renderer/lib/format'

export function LcPricingQuotationsTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const machinesQ = useQuery({ queryKey: ['lc-machines'], queryFn: () => window.api.listLcMachines() })
  const materialsQ = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })
  const customersQ = useQuery({ queryKey: ['parties-customers'], queryFn: () => window.api.listParties('customer') })
  const quotesQ = useQuery({ queryKey: ['lc-quotations'], queryFn: () => window.api.listLcQuotations() })

  // بدون قيمة افتراضية: آخر اختيار صالح فقط
  const [customerId, setCustomerId] = useRememberedId('lc.pricing.customerId', customersQ.data ?? [])
  const [machineId, setMachineId] = useRememberedId('lc.pricing.machineId', machinesQ.data ?? [])
  const [materialId, setMaterialId] = useRememberedId('lc.pricing.materialId', materialsQ.data ?? [])
  const [pricingBasis, setPricingBasis] = useState<'per_minute' | 'per_area_cm2' | 'per_piece' | 'per_cut_meter'>('per_minute')
  const [widthMm, setWidthMm] = useState('150')
  const [heightMm, setHeightMm] = useState('100')
  const [qty, setQty] = useState('20')
  const [cutLenMm, setCutLenMm] = useState('500')
  const [manualPrice, setManualPrice] = useState('')
  const [isRush, setIsRush] = useState(false)
  const [isSpecial, setIsSpecial] = useState(false)
  const [designName, setDesignName] = useState(t('lc.defaultQuoteName'))
  const [validUntil, setValidUntil] = useState(localIsoDate(new Date(Date.now() + 86400000 * 7)))
  const [priceRes, setPriceRes] = useState<Awaited<ReturnType<typeof window.api.calculateLcCommercialPrice>> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const calcMut = useMutation({
    mutationFn: () =>
      window.api.calculateLcCommercialPrice({
        customerId,
        machineId,
        materialId,
        processType: 'laser_cut',
        pricingBasis,
        widthMm: Number(widthMm) || 100,
        heightMm: Number(heightMm) || 100,
        qty: Number(qty) || 1,
        cutLengthMm: Number(cutLenMm) || 0,
        engraveAreaCm2: 0,
        pierceCount: 2,
        isRush,
        isSpecialMaterial: isSpecial,
        includeSetupFee: true,
        manualTotalPriceEgp: manualPrice.trim() ? Number(manualPrice) : null
      }),
    onSuccess: (res) => {
      setPriceRes(res)
      setMsg(null)
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const createQuoteMut = useMutation({
    mutationFn: () =>
      window.api.createLcQuotation({
        customerId,
        validUntil,
        lines: [
          {
            designName,
            machineId,
            materialId,
            operation: 'cut',
            pricingBasis,
            widthMm: Number(widthMm) || 100,
            heightMm: Number(heightMm) || 100,
            qty: Number(qty) || 1,
            cutLengthMm: Number(cutLenMm) || 0,
            engraveAreaCm2: 0,
            pierceCount: 2,
            isRush,
            isSpecialMaterial: isSpecial,
            manualTotalPriceEgp: manualPrice.trim() ? Number(manualPrice) : null
          }
        ]
      }),
    onSuccess: (res) => {
      setMsg(t('lc.msgQuoteCreated', { number: res.quoteNumber }))
      void qc.invalidateQueries({ queryKey: ['lc-quotations'] })
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const convertMut = useMutation({
    mutationFn: (quotationId: number) => window.api.convertLcQuotationToOrder(quotationId),
    onSuccess: (res) => {
      setMsg(t('lc.msgConverted', { number: res.orderNumber }))
      void qc.invalidateQueries({ queryKey: ['lc-quotations'] })
      void qc.invalidateQueries({ queryKey: ['lc-orders'] })
    }
  })

  return (
    <div className="space-y-4">
      <Section title={t('lc.pricingSectionTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Select label={t('lc.customerLabel')} value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
            {(customersQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select label={t('lc.machineLabel')} value={machineId} onChange={(e) => setMachineId(Number(e.target.value))}>
            <option value={0}>{t('lc.selectMachine')}</option>
            {(machinesQ.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <Select label={t('lc.materialLabel')} value={materialId} onChange={(e) => setMaterialId(Number(e.target.value))}>
            <option value={0}>{t('lc.selectMaterial')}</option>
            {(materialsQ.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <Select label={t('lc.basisLabel')} value={pricingBasis} onChange={(e) => setPricingBasis(e.target.value as typeof pricingBasis)}>
            <option value="per_minute">{t('lc.basisMinute')}</option>
            <option value="per_area_cm2">{t('lc.basisArea')}</option>
            <option value="per_piece">{t('lc.basisPiece')}</option>
            <option value="per_cut_meter">{t('lc.basisCutMeter')}</option>
          </Select>
          <Input label={t('lc.designNameLabel')} value={designName} onChange={(e) => setDesignName(e.target.value)} />
          <div className="grid grid-cols-3 gap-2">
            <Input label={t('lc.widthMmLabel')} value={widthMm} onChange={(e) => setWidthMm(e.target.value)} />
            <Input label={t('lc.heightMmLabel')} value={heightMm} onChange={(e) => setHeightMm(e.target.value)} />
            <Input label={t('lc.qtyShortLabel')} value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <Input label={t('lc.cutLenLabel')} value={cutLenMm} onChange={(e) => setCutLenMm(e.target.value)} />
          <Input label={t('lc.manualPriceLabel')} value={manualPrice} onChange={(e) => setManualPrice(e.target.value)} placeholder={t('lc.manualPricePlaceholder')} />
          <Input label={t('lc.validUntilLabel')} type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          <label className="flex items-center gap-2 text-sm pt-5">
            <input type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
            {t('lc.rushLabel')}
          </label>
          <label className="flex items-center gap-2 text-sm pt-5">
            <input type="checkbox" checked={isSpecial} onChange={(e) => setIsSpecial(e.target.checked)} />
            {t('lc.specialMaterialLabel')}
          </label>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 items-center">
          <Button
            onClick={() => calcMut.mutate()}
            disabled={!customerId || !machineId || !materialId}
          >
            {t('lc.calcPriceBtn')}
          </Button>
          <Button variant="secondary" onClick={() => createQuoteMut.mutate()}>
            <Plus className="w-4 h-4 ml-1" />{t('lc.saveQuoteBtn')}
          </Button>
          {msg && <span className="text-sm text-emerald-700 font-medium">{msg}</span>}
        </div>

        {priceRes && (
          <div className="mt-4 p-4 rounded-lg bg-surface-subtle border space-y-2 text-sm">
            {(priceRes.belowCostWarning || priceRes.belowMinMarginWarning) && (
              <div className="flex items-center gap-2 text-rose-700 font-bold">
                <AlertTriangle className="w-4 h-4" />
                {priceRes.belowCostWarning
                  ? t('lc.warnBelowCost')
                  : t('lc.warnLowMargin')}
              </div>
            )}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div>{t('lc.subtotalLabel')} <strong>{fromMoneyInt(priceRes.subtotalInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              <div>{t('lc.vatLabel', { pct: priceRes.vatPct })} <strong>{fromMoneyInt(priceRes.vatAmountInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              <div>{t('lc.totalLabel')} <strong>{fromMoneyInt(priceRes.totalWithVatInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
              {priceRes.estimatedCostInt !== null && (
                <>
                  <div>{t('lc.estCostLabel')} <strong>{fromMoneyInt(priceRes.estimatedCostInt).toFixed(2)} {t('common.currencyEgp')}</strong></div>
                  <div>{t('lc.marginLabel')} <strong>{priceRes.marginPct}%</strong></div>
                </>
              )}
            </div>
          </div>
        )}
      </Section>

      <Section title={t('lc.quotesSectionTitle')}>
        <div className="sys-table-wrap">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                <th className="p-2">{t('lc.colQuoteNo')}</th>
                <th className="p-2">{t('lc.customerLabel')}</th>
                <th className="p-2">{t('lc.colTotalWithVat')}</th>
                <th className="p-2">{t('lc.colFrozenCost')}</th>
                <th className="p-2">{t('lc.colStatus')}</th>
                <th className="p-2">{t('lc.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {(quotesQ.data ?? []).map((q) => (
                <tr key={q.id} className="border-b border-slate-100">
                  <td className="p-2 font-mono font-bold">{q.quoteNumber}</td>
                  <td className="p-2">{q.customerName}</td>
                  <td className="p-2">{fromMoneyInt(q.totalInt).toFixed(2)} {t('common.currencyEgp')}</td>
                  <td className="p-2">{q.frozenCostInt === null ? '—' : `${fromMoneyInt(q.frozenCostInt)} ${t('common.currencyEgp')}`}</td>
                  <td className="p-2">
                    <Badge tone={q.status === 'converted' ? 'success' : 'info'}>{quotationStatusLabel(t, q.status)}</Badge>
                  </td>
                  <td className="p-2 flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => void window.api.exportLcQuotationPdf(q.id)}>
                      <FileText className="w-4 h-4 ml-1" />{t('lc.pdfForCustomer')}
                    </Button>
                    {!q.convertedOrderId && (
                      <Button size="sm" variant="secondary" onClick={() => convertMut.mutate(q.id)}>
                        <ArrowRightLeft className="w-4 h-4 ml-1" /> {t('salesOrders.convertToProduction')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(q.convertedOrderId)}
                      title={t('salesOrders.badgeSales')}
                      onClick={async () => {
                        const order = await window.api.createSalesOrderFromQuote({
                          quoteKind: 'lc',
                          quotationId: q.id
                        })
                        setMsg(t('salesOrders.createdFromQuote', { number: order.orderNumber }))
                        await qc.invalidateQueries({ queryKey: ['sales-orders'] })
                      }}
                    >
                      <ShoppingCart className="w-4 h-4 ml-1" />{t('salesOrders.createFromQuote')}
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
