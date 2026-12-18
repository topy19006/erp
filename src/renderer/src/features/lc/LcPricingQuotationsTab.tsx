import { useState } from 'react'
import { useRememberedId } from '@renderer/lib/lastUsed'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowRightLeft, FileText, Plus } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

export function LcPricingQuotationsTab() {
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
  const [designName, setDesignName] = useState('عرض سعر قص ونقش')
  const [validUntil, setValidUntil] = useState(new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10))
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
      setMsg(`تم إنشاء عرض السعر ${res.quoteNumber}`)
      void qc.invalidateQueries({ queryKey: ['lc-quotations'] })
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const convertMut = useMutation({
    mutationFn: (quotationId: number) => window.api.convertLcQuotationToOrder(quotationId),
    onSuccess: (res) => {
      setMsg(`تم التحويل إلى أمر تشغيل ${res.orderNumber}`)
      void qc.invalidateQueries({ queryKey: ['lc-quotations'] })
      void qc.invalidateQueries({ queryKey: ['lc-orders'] })
    }
  })

  return (
    <div className="space-y-4">
      <Section title="حاسبة التسعير التجاري وعروض الأسعار">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Select label="العميل" value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
            {(customersQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select label="الماكينة" value={machineId} onChange={(e) => setMachineId(Number(e.target.value))}>
            <option value={0}>— اختر الماكينة —</option>
            {(machinesQ.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <Select label="الخامة" value={materialId} onChange={(e) => setMaterialId(Number(e.target.value))}>
            <option value={0}>— اختر الخامة —</option>
            {(materialsQ.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <Select label="أساس التسعير" value={pricingBasis} onChange={(e) => setPricingBasis(e.target.value as typeof pricingBasis)}>
            <option value="per_minute">بالدقيقة التشغيلية</option>
            <option value="per_area_cm2">بالمساحة (سم²)</option>
            <option value="per_piece">بالقطعة</option>
            <option value="per_cut_meter">بالمتر المقطوع</option>
          </Select>
          <Input label="اسم التصميم" value={designName} onChange={(e) => setDesignName(e.target.value)} />
          <div className="grid grid-cols-3 gap-2">
            <Input label="عرض مم" value={widthMm} onChange={(e) => setWidthMm(e.target.value)} />
            <Input label="ارتفاع مم" value={heightMm} onChange={(e) => setHeightMm(e.target.value)} />
            <Input label="كمية" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <Input label="طول القص مم" value={cutLenMm} onChange={(e) => setCutLenMm(e.target.value)} />
          <Input label="سعر يدوي (اختياري)" value={manualPrice} onChange={(e) => setManualPrice(e.target.value)} placeholder="تلقائي من الشرائح" />
          <Input label="صلاحية العرض" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          <label className="flex items-center gap-2 text-sm pt-5">
            <input type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
            استعجال (Rush)
          </label>
          <label className="flex items-center gap-2 text-sm pt-5">
            <input type="checkbox" checked={isSpecial} onChange={(e) => setIsSpecial(e.target.checked)} />
            خامة خاصة
          </label>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 items-center">
          <Button
            onClick={() => calcMut.mutate()}
            disabled={!customerId || !machineId || !materialId}
          >
            حساب السعر المقترح
          </Button>
          <Button variant="secondary" onClick={() => createQuoteMut.mutate()}>
            <Plus className="w-4 h-4 ml-1" /> حفظ كعرض سعر مجمد
          </Button>
          {msg && <span className="text-sm text-emerald-700 font-medium">{msg}</span>}
        </div>

        {priceRes && (
          <div className="mt-4 p-4 rounded-lg bg-slate-50 border space-y-2 text-sm">
            {(priceRes.belowCostWarning || priceRes.belowMinMarginWarning) && (
              <div className="flex items-center gap-2 text-rose-700 font-bold">
                <AlertTriangle className="w-4 h-4" />
                {priceRes.belowCostWarning
                  ? 'تحذير: السعر أقل من التكلفة التقديرية!'
                  : 'تحذير: الهامش أقل من الحد الأدنى المسموح!'}
              </div>
            )}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div>الإجمالي قبل الضريبة: <strong>{fromMoneyInt(priceRes.subtotalInt).toFixed(2)} ج.م</strong></div>
              <div>الضريبة ({priceRes.vatPct}%): <strong>{fromMoneyInt(priceRes.vatAmountInt).toFixed(2)} ج.م</strong></div>
              <div>الإجمالي بالضريبة: <strong>{fromMoneyInt(priceRes.totalWithVatInt).toFixed(2)} ج.م</strong></div>
              {priceRes.estimatedCostInt !== null && (
                <>
                  <div>التكلفة التقديرية: <strong>{fromMoneyInt(priceRes.estimatedCostInt).toFixed(2)} ج.م</strong></div>
                  <div>الهامش: <strong>{priceRes.marginPct}%</strong></div>
                </>
              )}
            </div>
          </div>
        )}
      </Section>

      <Section title="عروض الأسعار المحفوظة">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="p-2">رقم العرض</th>
                <th className="p-2">العميل</th>
                <th className="p-2">الإجمالي بالضريبة</th>
                <th className="p-2">التكلفة المجمدة</th>
                <th className="p-2">الحالة</th>
                <th className="p-2">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {(quotesQ.data ?? []).map((q) => (
                <tr key={q.id} className="border-b border-slate-100">
                  <td className="p-2 font-mono font-bold">{q.quoteNumber}</td>
                  <td className="p-2">{q.customerName}</td>
                  <td className="p-2">{fromMoneyInt(q.totalInt).toFixed(2)} ج.م</td>
                  <td className="p-2">{q.frozenCostInt === null ? '—' : `${fromMoneyInt(q.frozenCostInt)} ج.م`}</td>
                  <td className="p-2">
                    <Badge tone={q.status === 'converted' ? 'success' : 'info'}>{q.status}</Badge>
                  </td>
                  <td className="p-2 flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => void window.api.exportLcQuotationPdf(q.id)}>
                      <FileText className="w-4 h-4 ml-1" /> PDF للعميل
                    </Button>
                    {!q.convertedOrderId && (
                      <Button size="sm" variant="secondary" onClick={() => convertMut.mutate(q.id)}>
                        <ArrowRightLeft className="w-4 h-4 ml-1" /> تحويل لأمر قص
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
