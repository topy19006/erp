import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, FileSpreadsheet, Layers, Plus, ShoppingCart } from 'lucide-react'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function Inv2PartATab() {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const itemsQ = useQuery({ queryKey: ['inv2-items'], queryFn: () => window.api.listItemMaster() })
  const reorderQ = useQuery({
    queryKey: ['inv2-reorder'],
    queryFn: () => window.api.getReorderSuggestions()
  })

  const [sku, setSku] = useState('')
  const [name, setName] = useState('')
  const [unit, setUnit] = useState('متر')
  const [itemType, setItemType] = useState('fabric')
  const [trackingMode, setTrackingMode] = useState<'none' | 'roll' | 'lot'>('none')
  const [minQty, setMinQty] = useState('10')
  const [maxQty, setMaxQty] = useState('100')
  const [reorderQty, setReorderQty] = useState('25')

  const [parentItemId, setParentItemId] = useState(0)
  const [colorsStr, setColorsStr] = useState('أسود,أبيض')
  const [sizesStr, setSizesStr] = useState('M,L,XL')

  const [recItemId, setRecItemId] = useState(0)
  const [recQty, setRecQty] = useState('10')
  const [recAccepted, setRecAccepted] = useState('10')
  const [recRejected, setRecRejected] = useState('0')
  const [recUnitPrice, setRecUnitPrice] = useState('50')
  const [recLandedCost, setRecLandedCost] = useState('0')
  const [recLandedMethod, setRecLandedMethod] = useState<'value' | 'weight' | 'qty'>('value')

  const saveMut = useMutation({
    mutationFn: () =>
      window.api.saveItemMaster({
        sku: sku.trim(),
        name: name.trim(),
        unit,
        itemType,
        trackingMode,
        minQty: Number(minQty) || 0,
        maxQty: Number(maxQty) || 0,
        reorderQty: Number(reorderQty) || 0
      }),
    onSuccess: () => {
      pushToast('success', 'تم حفظ الصنف بنجاح')
      setSku('')
      setName('')
      void qc.invalidateQueries({ queryKey: ['inv2-items'] })
      void qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
    },
    onError: (e) => pushToast('error', e instanceof Error ? e.message : String(e))
  })

  const variantsMut = useMutation({
    mutationFn: () =>
      window.api.generateItemVariants({
        parentItemId,
        colors: colorsStr.split(',').map((s) => s.trim()).filter(Boolean),
        sizes: sizesStr.split(',').map((s) => s.trim()).filter(Boolean)
      }),
    onSuccess: (res) => {
      pushToast('success', `تم توليد ${res.createdIds.length} متغير بنجاح`)
      void qc.invalidateQueries({ queryKey: ['inv2-items'] })
    }
  })

  const receiptMut = useMutation({
    mutationFn: async () => {
      const targetId = recItemId || Number((itemsQ.data ?? [])[0]?.id ?? 0)
      if (!targetId) throw new Error('اختر صنفاً أولاً')
      const rec = await window.api.createAndInspectReceipt({
        ownerType: 'own',
        landedCostMethod: recLandedMethod,
        landedCostTotalEgp: Number(recLandedCost) || 0,
        lines: [
          {
            itemId: targetId,
            unitName: unit,
            factorToBase: 1,
            receivedQty: Number(recQty) || 0,
            acceptedQty: Number(recAccepted) || 0,
            rejectedQty: Number(recRejected) || 0,
            unitPriceEgp: Number(recUnitPrice) || 0
          }
        ]
      })
      return window.api.postReceipt(rec.receiptId)
    },
    onSuccess: () => {
      pushToast('success', 'تم الاستلام والفحص والترحيل للمخزن')
      void qc.invalidateQueries({ queryKey: ['inv2-items'] })
      void qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
    },
    onError: (e) => pushToast('error', e instanceof Error ? e.message : String(e))
  })

  return (
    <div className="space-y-4">
      <Section title="دليل الأصناف المتقدم (ITM-NNNN)">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Input label="SKU" value={sku} onChange={(e) => setSku(e.target.value)} />
          <Input label="اسم الصنف" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="الوحدة الأساسية" value={unit} onChange={(e) => setUnit(e.target.value)} />
          <Select label="نوع الصنف" value={itemType} onChange={(e) => setItemType(e.target.value)}>
            <option value="fabric">قماش</option>
            <option value="thread">خيوط</option>
            <option value="trim">إكسسوارات</option>
            <option value="ink">أحبار</option>
            <option value="film">فيلم</option>
            <option value="powder">بودرة</option>
            <option value="laser_material">خامات ليزر/كتر</option>
            <option value="packaging">تغليف</option>
            <option value="finished_good">منتج تام</option>
          </Select>
          <Select label="التتبع" value={trackingMode} onChange={(e) => setTrackingMode(e.target.value as typeof trackingMode)}>
            <option value="none">بدون</option>
            <option value="roll">بالرول</option>
            <option value="lot">باللوط (FEFO)</option>
          </Select>
          <Input label="الحد الأدنى" value={minQty} onChange={(e) => setMinQty(e.target.value)} />
          <Input label="نقطة إعادة الطلب" value={reorderQty} onChange={(e) => setReorderQty(e.target.value)} />
          <Input label="الحد الأقصى" value={maxQty} onChange={(e) => setMaxQty(e.target.value)} />
        </div>
        <div className="mt-3">
          <Button onClick={() => saveMut.mutate()} disabled={!sku.trim() || !name.trim()}>
            <Plus className="w-4 h-4 ml-1" /> إضافة صنف
          </Button>
        </div>
      </Section>

      <Section title="توليد المتغيرات (ألوان × مقاسات)">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <Select label="الصنف الأب" value={parentItemId} onChange={(e) => setParentItemId(Number(e.target.value))}>
            <option value={0}>— اختر صنفاً —</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={String(it.id)} value={Number(it.id)}>
                {String(it.code)} — {String(it.name)}
              </option>
            ))}
          </Select>
          <Input label="الألوان (مفصولة بفاصلة)" value={colorsStr} onChange={(e) => setColorsStr(e.target.value)} />
          <Input label="المقاسات (مفصولة بفاصلة)" value={sizesStr} onChange={(e) => setSizesStr(e.target.value)} />
          <Button variant="secondary" onClick={() => variantsMut.mutate()} disabled={!parentItemId}>
            <Layers className="w-4 h-4 ml-1" /> توليد المتغيرات
          </Button>
        </div>
      </Section>

      <Section title="استلام وفحص وتكاليف إضافية (Landed Cost)">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Select label="الصنف" value={recItemId} onChange={(e) => setRecItemId(Number(e.target.value))}>
            <option value={0}>أول صنف</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={String(it.id)} value={Number(it.id)}>
                {String(it.name)}
              </option>
            ))}
          </Select>
          <Input label="الكمية المستلمة" value={recQty} onChange={(e) => setRecQty(e.target.value)} />
          <Input label="الكمية المقبولة" value={recAccepted} onChange={(e) => setRecAccepted(e.target.value)} />
          <Input label="الكمية المرفوضة" value={recRejected} onChange={(e) => setRecRejected(e.target.value)} />
          <Input label="سعر الوحدة (ج.م)" value={recUnitPrice} onChange={(e) => setRecUnitPrice(e.target.value)} />
          <Input label="تكاليف إضافية (شحن/جمارك)" value={recLandedCost} onChange={(e) => setRecLandedCost(e.target.value)} />
          <Select label="توزيع التكلفة الإضافية" value={recLandedMethod} onChange={(e) => setRecLandedMethod(e.target.value as typeof recLandedMethod)}>
            <option value="value">حسب القيمة</option>
            <option value="weight">حسب الوزن</option>
            <option value="qty">حسب الكمية</option>
          </Select>
          <div className="pt-6">
            <Button onClick={() => receiptMut.mutate()}>اعتماد الاستلام والترحيل</Button>
          </div>
        </div>
      </Section>

      <Section title="اقتراحات إعادة الطلب">
        <div className="mb-3 flex gap-2">
          <Button variant="secondary" onClick={() => void window.api.exportReorderSuggestionsExcel()}>
            <FileSpreadsheet className="w-4 h-4 ml-1" /> تصدير Excel
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">المورد</th>
                <th className="p-2">الصنف</th>
                <th className="p-2">الفعلي</th>
                <th className="p-2">المحجوز</th>
                <th className="p-2">المتاح</th>
                <th className="p-2">المقترح للطلب</th>
                <th className="p-2">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {(reorderQ.data ?? []).map((r) => (
                <tr key={r.itemId} className="border-b">
                  <td className="p-2">{r.supplierName}</td>
                  <td className="p-2">{r.name}</td>
                  <td className="p-2">{r.onHand}</td>
                  <td className="p-2">{r.reserved}</td>
                  <td className="p-2">{r.available}</td>
                  <td className="p-2 font-bold text-amber-700">{r.suggestedOrderQty}</td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const po = await window.api.createManualPurchaseOrder({
                          supplierId: r.supplierId,
                          itemId: r.itemId,
                          orderedQtyBase: r.suggestedOrderQty
                        })
                        pushToast('success', `تم إنشاء أمر شراء ${po.poNumber}`)
                        void qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
                      }}
                    >
                      <ShoppingCart className="w-3.5 h-3.5 ml-1" /> أمر شراء يدوي
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="قائمة الأصناف والمتغيرات">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">الكود</th>
                <th className="p-2">SKU</th>
                <th className="p-2">الاسم</th>
                <th className="p-2">النوع</th>
                <th className="p-2">الرصيد</th>
                <th className="p-2">WAC</th>
                <th className="p-2">أرشفة</th>
              </tr>
            </thead>
            <tbody>
              {(itemsQ.data ?? []).map((it) => (
                <tr key={String(it.id)} className="border-b">
                  <td className="p-2 font-mono">{String(it.code)}</td>
                  <td className="p-2 font-mono">{String(it.sku)}</td>
                  <td className="p-2">{String(it.name)}</td>
                  <td className="p-2">{String(it.itemType)}</td>
                  <td className="p-2">{fromQtyInt(Number(it.currentQtyInt)).toNumber()} {String(it.unit)}</td>
                  <td className="p-2">
                    {it.avgCostInt === null ? '—' : `${fromMoneyInt(Number(it.avgCostInt)).toFixed(2)} ج.م`}
                  </td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await window.api.archiveItem(Number(it.id))
                        void qc.invalidateQueries({ queryKey: ['inv2-items'] })
                      }}
                    >
                      <Archive className="w-3.5 h-3.5 text-slate-500" />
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
