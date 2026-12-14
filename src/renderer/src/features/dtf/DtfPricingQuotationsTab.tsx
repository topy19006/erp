import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDown, ArrowRightLeft } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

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
              designName: 'تصميم عرض سعر',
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

  const today = new Date().toISOString().slice(0, 10)

  const handleCreateQuote = async () => {
    try {
      const q = await window.api.createDtfQuotation({
        customerId: customerId || (customersQ.data?.[0]?.id ?? 1),
        quoteDate: today,
        validUntil: today,
        notes: '',
        lines: [
          {
            description: `طباعة DTF (${qty} قطعة)`,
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
                  designName: 'تصميم عرض سعر',
                  widthCm: Math.max(1, Number(widthCm) || 20),
                  heightCm: Math.max(1, Number(heightCm) || 25),
                  qty: Math.max(1, Number(qty) || 1)
                }
              ]
            }
          }
        ]
      })
      pushToast('success', `تم إنشاء عرض السعر ${q.quoteNumber}`)
      await qc.invalidateQueries({ queryKey: ['dtf-quotations'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="space-y-4">
      <Section title="حاسبة التسعير التجاري وعروض الأسعار (DTF)">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end mb-4">
          <Select label={t('sewing.customer')} value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
            {(customersQ.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select label="نظام التسعير" value={pricingMode} onChange={(e) => setPricingMode(e.target.value as 'by_meter' | 'by_transfer_band' | 'by_pressed_piece')}>
            <option value="by_meter">بالمتر الطولي</option>
            <option value="by_transfer_band">بفئة مساحة الطبعة</option>
            <option value="by_pressed_piece">بالقطعة المكبوسة</option>
          </Select>
          <Input label={t('dtf.widthCmLabel')} type="number" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
          <Input label={t('dtf.heightCmLabel')} type="number" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} />
          <Input label={t('dtf.qty')} type="number" value={qty} onChange={(e) => setQty(e.target.value)} />
          <Input label="سعر يدوي (اختياري)" type="number" value={manualTotal} onChange={(e) => setManualTotal(e.target.value)} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 text-xs">
          <div className="flex gap-4">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={includeSetupFee} onChange={(e) => setIncludeSetupFee(e.target.checked)} />
              <span>رسوم التجهيز والملف</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
              <span>{t('silkscreen.rushFlagLabel')}</span>
            </label>
          </div>
          <Button size="sm" onClick={handleCreateQuote}>إنشاء عرض سعر (Quotation)</Button>
        </div>

        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">الشريحة</div>
                <div className="font-bold">{preview.matchedTierName}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">الإجمالي شامل الضريبة</div>
                <div className="font-bold text-primary text-sm tabular-nums">{fromMoneyInt(preview.totalWithVatInt).toFixed(2)}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">التكلفة التقديرية</div>
                <div className="font-bold tabular-nums">{preview.estimatedCostInt !== null ? fromMoneyInt(preview.estimatedCostInt).toFixed(2) : '—'}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">السعر المقترح</div>
                <div className="font-bold tabular-nums">{preview.suggestedPriceInt !== null ? fromMoneyInt(preview.suggestedPriceInt).toFixed(2) : '—'}</div>
              </div>
              <div className="p-2.5 rounded bg-surface-muted">
                <div className="text-text-muted">هامش الربح</div>
                <div className="font-bold tabular-nums">{preview.marginPct !== null ? `${preview.marginPct}%` : '—'}</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {preview.minChargeApplied && <Badge tone="info">تم تطبيق الحد الأدنى للطلب</Badge>}
              {preview.belowCostWarning && <Badge tone="danger">تحذير: السعر أقل من التكلفة!</Badge>}
              {preview.lowMarginWarning && <Badge tone="warning">تنبيه: الهامش أقل من الحد الأدنى!</Badge>}
            </div>
          </div>
        )}
      </Section>

      <Section title="عروض أسعار DTF">
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">رقم العرض</th>
                <th className="py-2 px-3">{t('sewing.customer')}</th>
                <th className="py-2 px-3">{t('common.date')}</th>
                <th className="py-2 px-3">الإجمالي</th>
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
                  <td className="py-2 px-3"><Badge tone="info">{q.status}</Badge></td>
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
                          pushToast('success', `تم التحويل لأمر ${ord.orderNumber}`)
                          await qc.invalidateQueries({ queryKey: ['dtf-quotations'] })
                          await qc.invalidateQueries({ queryKey: ['dtf-orders-v2'] })
                        }}
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5 ml-1" /> تحويل لأمر
                      </Button>
                    )}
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
