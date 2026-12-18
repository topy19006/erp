import { useState } from 'react'
import { useRememberedId } from '@renderer/lib/lastUsed'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer, Plus, CheckCircle2, Play, Trash2 } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

const STATUS_AR: Record<string, string> = {
  draft: 'مسودة',
  approved: 'معتمد',
  in_progress: 'قيد التنفيذ',
  completed: 'منتهي',
  delivered: 'مُسلَّم',
  cancelled: 'ملغي'
}

export function LcOrdersTab() {
  const qc = useQueryClient()
  const ordersQ = useQuery({ queryKey: ['lc-orders'], queryFn: () => window.api.listLcOrders() })
  const machinesQ = useQuery({ queryKey: ['lc-machines'], queryFn: () => window.api.listLcMachines() })
  const materialsQ = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })
  const customersQ = useQuery({ queryKey: ['parties-customers'], queryFn: () => window.api.listParties('customer') })

  const [jobName, setJobName] = useState('')
  // بدون قيمة افتراضية: آخر اختيار صالح فقط، وإلا يبقى 0 لحد ما المستخدم يختار
  const [customerId, setCustomerId] = useRememberedId('lc.order.customerId', customersQ.data ?? [])
  const [machineId, setMachineId] = useRememberedId('lc.order.machineId', machinesQ.data ?? [])
  const [materialId, setMaterialId] = useRememberedId('lc.order.materialId', materialsQ.data ?? [])
  const [sourceType, setSourceType] = useState<'external' | 'internal'>('external')
  const [priority, setPriority] = useState<'normal' | 'urgent' | 'critical'>('normal')
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10))
  const [designName, setDesignName] = useState('')
  const [previewPath, setPreviewPath] = useState('')
  const [widthMm, setWidthMm] = useState('')
  const [heightMm, setHeightMm] = useState('')
  const [qty, setQty] = useState('')
  const [operation, setOperation] = useState<'cut' | 'engrave' | 'plotter_cut'>('cut')
  const [ownerType, setOwnerType] = useState<'own' | 'customer' | 'remnant'>('own')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const createMut = useMutation({
    mutationFn: () =>
      window.api.createLcOrder({
        sourceType,
        customerId,
        jobName: jobName.trim() || designName,
        machineId,
        priority,
        dueDate,
        lines: [
          {
            designName,
            previewImagePath: previewPath,
            operation,
            materialId,
            ownerType,
            widthMm: Math.max(1, Number(widthMm) || 100),
            heightMm: Math.max(1, Number(heightMm) || 100),
            qty: Math.max(1, Number(qty) || 1),
            cutLengthMm: 400,
            engraveAreaCm2: 0,
            pierceCount: 2,
            allowRotation: true
          }
        ]
      }),
    onSuccess: () => {
      setErrorMsg(null)
      setJobName('')
      void qc.invalidateQueries({ queryKey: ['lc-orders'] })
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : String(err))
  })

  const transitionMut = useMutation({
    mutationFn: (input: {
      orderId: number
      nextStatus: 'approved' | 'in_progress' | 'completed' | 'delivered' | 'cancelled'
      overrideReason?: string
      cancelReason?: string
    }) => window.api.transitionLcOrder(input),
    onSuccess: () => {
      setErrorMsg(null)
      void qc.invalidateQueries({ queryKey: ['lc-orders'] })
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : String(err))
  })

  const deleteMut = useMutation({
    mutationFn: (orderId: number) => window.api.deleteLcOrder(orderId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lc-orders'] }),
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <Section title="إنشاء أمر قص ونقش جديد (LC-YYYY-NNNN)">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Input label="اسم الشغلانة" value={jobName} onChange={(e) => setJobName(e.target.value)} />
          <Select label="العميل" value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
            {(customersQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select label="المصدر" value={sourceType} onChange={(e) => setSourceType(e.target.value as 'external' | 'internal')}>
            <option value="external">عميل خارجي</option>
            <option value="internal">أمر داخلي</option>
          </Select>
          <Select label="الأولوية" value={priority} onChange={(e) => setPriority(e.target.value as 'normal' | 'urgent' | 'critical')}>
            <option value="normal">عادي</option>
            <option value="urgent">عاجل</option>
            <option value="critical">حرج</option>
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
          <Select label="العملية" value={operation} onChange={(e) => setOperation(e.target.value as 'cut' | 'engrave' | 'plotter_cut')}>
            <option value="cut">قص</option>
            <option value="engrave">نقش</option>
            <option value="plotter_cut">كتر بلوتر</option>
          </Select>
          <Select label="ملكية الخامة" value={ownerType} onChange={(e) => setOwnerType(e.target.value as 'own' | 'customer' | 'remnant')}>
            <option value="own">ملك المصنع</option>
            <option value="customer">أمانة عميل</option>
            <option value="remnant">بواقي</option>
          </Select>
          <Input label="اسم التصميم" value={designName} onChange={(e) => setDesignName(e.target.value)} />
          <Input label="مسار صورة المعاينة" value={previewPath} onChange={(e) => setPreviewPath(e.target.value)} placeholder="C:\...\preview.png" />
          <div className="grid grid-cols-3 gap-2">
            <Input label="عرض مم" value={widthMm} onChange={(e) => setWidthMm(e.target.value)} />
            <Input label="ارتفاع مم" value={heightMm} onChange={(e) => setHeightMm(e.target.value)} />
            <Input label="الكمية" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <Input label="تاريخ التسليم" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button
            onClick={() => createMut.mutate()}
            disabled={createMut.isPending || !customerId || !machineId || !materialId}
          >
            <Plus className="w-4 h-4 ml-1" /> إنشاء أمر
          </Button>
          {errorMsg && <span className="text-sm text-rose-600">{errorMsg}</span>}
        </div>
      </Section>

      <Section title="أوامر قسم القص والنقش">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="p-2">رقم الأمر</th>
                <th className="p-2">الشغلانة</th>
                <th className="p-2">العميل</th>
                <th className="p-2">الماكينة</th>
                <th className="p-2">الكمية</th>
                <th className="p-2">الحالة</th>
                <th className="p-2">التقديرية</th>
                <th className="p-2">الفعلية</th>
                <th className="p-2">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {(ordersQ.data ?? []).map((r) => (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="p-2 font-mono font-bold">{r.orderNumber}</td>
                  <td className="p-2">{r.jobName}</td>
                  <td className="p-2">{r.customerName}</td>
                  <td className="p-2">{r.machineName}</td>
                  <td className="p-2">{r.totalQty}</td>
                  <td className="p-2">
                    <Badge tone={r.status === 'cancelled' ? 'danger' : r.status === 'completed' ? 'success' : 'info'}>
                      {STATUS_AR[r.status] ?? r.status}
                    </Badge>
                  </td>
                  <td className="p-2">
                    {r.estTotalCostInt === null ? '—' : `${fromMoneyInt(r.estTotalCostInt)} ج.م`}
                  </td>
                  <td className="p-2">
                    {r.actualTotalCostInt === null ? '—' : `${fromMoneyInt(r.actualTotalCostInt)} ج.م`}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {r.status === 'draft' && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => transitionMut.mutate({ orderId: r.id, nextStatus: 'approved' })}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 ml-1" /> اعتماد
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => deleteMut.mutate(r.id)}>
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                          </Button>
                        </>
                      )}
                      {r.status === 'approved' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => transitionMut.mutate({ orderId: r.id, nextStatus: 'in_progress' })}
                        >
                          <Play className="w-3.5 h-3.5 ml-1" /> بدء
                        </Button>
                      )}
                      {r.status === 'in_progress' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => transitionMut.mutate({ orderId: r.id, nextStatus: 'completed' })}
                        >
                          إنهاء
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void window.api.printLcTechSheet(r.id, 1)}
                        title="طباعة ورقة الفني PDF"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </Button>
                    </div>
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
