import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, Wrench, Sliders } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'

export function LcShopFloorTab() {
  const qc = useQueryClient()
  const sheetsQ = useQuery({ queryKey: ['lc-sheets'], queryFn: () => window.api.listLcSheets() })
  const ordersQ = useQuery({ queryKey: ['lc-orders'], queryFn: () => window.api.listLcOrders() })
  const machinesQ = useQuery({ queryKey: ['lc-machines'], queryFn: () => window.api.listLcMachines() })
  const materialsQ = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })
  const maintQ = useQuery({
    queryKey: ['lc-maint'],
    queryFn: () => window.api.getLcMaintenanceStatus()
  })

  const [selectedOrderId, setSelectedOrderId] = useState<number>(0)
  const [sheetId, setSheetId] = useState<number>(0)
  const [operatorName, setOperatorName] = useState('')
  const [actualMinutes, setActualMinutes] = useState('15')
  const [finishingMinutes, setFinishingMinutes] = useState('5')
  const [goodPieces, setGoodPieces] = useState('10')
  const [defectPieces, setDefectPieces] = useState('0')
  const [spoiledPieces, setSpoiledPieces] = useState('0')
  const [spoilReason, setSpoilReason] = useState('')
  const [usedQty, setUsedQty] = useState('0.5')
  const [spoiledQty, setSpoiledQty] = useState('0')
  const [remW, setRemW] = useState('0')
  const [remL, setRemL] = useState('0')
  const [msg, setMsg] = useState<string | null>(null)

  const [maintMachineId, setMaintMachineId] = useState(1)
  const [maintType, setMaintType] = useState<'tube_replacement' | 'lens_cleaning' | 'blade_change' | 'general'>('lens_cleaning')
  const [maintCost, setMaintCost] = useState('0')

  const [calResult, setCalResult] = useState<{
    calibrationId: number
    sampleSize: number
    avgEstMinutes: number
    avgActualMinutes: number
    suggestedSpeedMmS: number
    actualDefectRatePct: number
  } | null>(null)

  const createSheetMut = useMutation({
    mutationFn: () => {
      const ord = (ordersQ.data ?? []).find((o) => o.id === selectedOrderId)
      if (!ord) throw new Error('اختر أمراً معتمداً أولاً')
      return window.api.createLcSheet({
        orderIds: [ord.id],
        machineId: ord.machineId ?? 1,
        materialId: (materialsQ.data ?? [])[0]?.id ?? 1,
        ownerType: 'own'
      })
    },
    onSuccess: (res) => {
      setSheetId(res.sheetId)
      setMsg(`تم إنشاء اللوح ${res.sheetNumber}`)
      void qc.invalidateQueries({ queryKey: ['lc-sheets'] })
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const logMut = useMutation({
    mutationFn: () =>
      window.api.recordLcShopfloor({
        sheetId: sheetId || ((sheetsQ.data ?? [])[0]?.id as number) || 1,
        operatorName: operatorName.trim() || 'فني التشغيل',
        actualMinutes: Number(actualMinutes) || 0,
        finishingMinutes: Number(finishingMinutes) || 0,
        goodPieces: Number(goodPieces) || 0,
        defectPieces: Number(defectPieces) || 0,
        spoiledPieces: Number(spoiledPieces) || 0,
        spoilReason,
        usedQty: Number(usedQty) || 0,
        spoiledQty: Number(spoiledQty) || 0,
        remnantWidthMm: Number(remW) || 0,
        remnantLengthMm: Number(remL) || 0
      }),
    onSuccess: (res) => {
      setMsg(`تم التسجيل — المتبقي على اللوح: ${res.balance.remaining}`)
      void qc.invalidateQueries({ queryKey: ['lc-sheets'] })
      void qc.invalidateQueries({ queryKey: ['lc-orders'] })
      void qc.invalidateQueries({ queryKey: ['lc-maint'] })
      void qc.invalidateQueries({ queryKey: ['lc-remnants'] })
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const maintMut = useMutation({
    mutationFn: () =>
      window.api.recordLcMaintenance({
        machineId: maintMachineId,
        eventType: maintType,
        costEgp: Number(maintCost) || 0
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lc-maint'] })
  })

  return (
    <div className="space-y-4">
      {(maintQ.data?.alerts ?? []).length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 space-y-1">
          {maintQ.data!.alerts.map((a, i) => (
            <div key={i} className="flex items-center gap-2 text-sm font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              {a.message}
            </div>
          ))}
        </div>
      )}

      <Section title="تخطيط لوح / رول من أمر معتمد">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="الأمر المعتمد"
            value={selectedOrderId}
            onChange={(e) => setSelectedOrderId(Number(e.target.value))}
          >
            <option value={0}>— اختر أمراً —</option>
            {(ordersQ.data ?? [])
              .filter((o) => o.status === 'approved' || o.status === 'in_progress')
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderNumber} — {o.jobName}
                </option>
              ))}
          </Select>
          <Button onClick={() => createSheetMut.mutate()}>توليد لوح إنتاج</Button>
        </div>
      </Section>

      <Section title="إدخال أرضية المصنع السريع (لوحة المفاتيح)">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Select label="اللوح" value={sheetId} onChange={(e) => setSheetId(Number(e.target.value))}>
            <option value={0}>أحدث لوح</option>
            {(sheetsQ.data ?? []).map((s) => (
              <option key={String(s.id)} value={Number(s.id)}>
                {String(s.sheetNumber)} ({String(s.materialName)})
              </option>
            ))}
          </Select>
          <Input label="المشغّل" value={operatorName} onChange={(e) => setOperatorName(e.target.value)} />
          <Input label="دقائق الماكينة" value={actualMinutes} onChange={(e) => setActualMinutes(e.target.value)} />
          <Input label="دقائق التشطيب" value={finishingMinutes} onChange={(e) => setFinishingMinutes(e.target.value)} />
          <Input label="قطع جيدة" value={goodPieces} onChange={(e) => setGoodPieces(e.target.value)} />
          <Input label="قطع معيبة" value={defectPieces} onChange={(e) => setDefectPieces(e.target.value)} />
          <Input label="قطع تالفة" value={spoiledPieces} onChange={(e) => setSpoiledPieces(e.target.value)} />
          <Input label="سبب التلف" value={spoilReason} onChange={(e) => setSpoilReason(e.target.value)} />
          <Input label="مستخدم (لوح/م)" value={usedQty} onChange={(e) => setUsedQty(e.target.value)} />
          <Input label="تالف (لوح/م)" value={spoiledQty} onChange={(e) => setSpoiledQty(e.target.value)} />
          <Input label="بقية راجعة عرض مم" value={remW} onChange={(e) => setRemW(e.target.value)} />
          <Input label="بقية راجعة طول مم" value={remL} onChange={(e) => setRemL(e.target.value)} />
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button onClick={() => logMut.mutate()}>
            <Check className="w-4 h-4 ml-1" /> حفظ تسجيل الإنتاج
          </Button>
          {msg && <span className="text-sm text-emerald-700 font-medium">{msg}</span>}
        </div>
      </Section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title="سجل الصيانة والعدادات">
          <div className="flex flex-wrap items-end gap-2 mb-3">
            <Select label="الماكينة" value={maintMachineId} onChange={(e) => setMaintMachineId(Number(e.target.value))}>
              {(machinesQ.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
            <Select label="نوع الصيانة" value={maintType} onChange={(e) => setMaintType(e.target.value as typeof maintType)}>
              <option value="lens_cleaning">تنظيف عدسات</option>
              <option value="tube_replacement">تغيير أنبوب ليزر</option>
              <option value="blade_change">تغيير شفرة بلوتر</option>
              <option value="general">صيانة عامة</option>
            </Select>
            <Input label="التكلفة ج.م" value={maintCost} onChange={(e) => setMaintCost(e.target.value)} />
            <Button onClick={() => maintMut.mutate()}>
              <Wrench className="w-4 h-4 ml-1" /> تسجيل صيانة
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="p-2">الماكينة</th>
                  <th className="p-2">ساعات الأنبوب</th>
                  <th className="p-2">ساعات العدسة</th>
                  <th className="p-2">أمتار الشفرة</th>
                </tr>
              </thead>
              <tbody>
                {(maintQ.data?.summary ?? []).map((r) => (
                  <tr key={r.machineId} className="border-b border-slate-100">
                    <td className="p-2">{r.machineName}</td>
                    <td className="p-2">{r.tubeHours}</td>
                    <td className="p-2">{r.lensHours}</td>
                    <td className="p-2">{r.bladeMeters}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="معايرة معاملات التشغيل">
          <div className="flex items-center gap-2 mb-3">
            <Button
              variant="secondary"
              onClick={async () => {
                try {
                  const res = await window.api.suggestLcCalibration(
                    (machinesQ.data ?? [])[0]?.id ?? 1,
                    (materialsQ.data ?? [])[0]?.id ?? 1,
                    'cut'
                  )
                  setCalResult(res)
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : String(err))
                }
              }}
            >
              <Sliders className="w-4 h-4 ml-1" /> حساب اقتراح المعايرة
            </Button>
            {calResult && (
              <Button
                onClick={async () => {
                  await window.api.approveLcCalibration(calResult.calibrationId)
                  setMsg('تم اعتماد المعايرة وتحديث جدول المعاملات')
                  setCalResult(null)
                }}
              >
                اعتماد المدير وتطبيق
              </Button>
            )}
          </div>
          {calResult && (
            <div className="text-sm space-y-1 bg-slate-50 p-3 rounded-lg border">
              <div>حجم العينة: {calResult.sampleSize}</div>
              <div>متوسط الدقائق التقديري: {calResult.avgEstMinutes} | الفعلي: {calResult.avgActualMinutes}</div>
              <div>السرعة المقترحة: {calResult.suggestedSpeedMmS} مم/ث</div>
              <div>نسبة التلف الفعلية: {calResult.actualDefectRatePct}%</div>
            </div>
          )}
        </Section>
      </div>
    </div>
  )
}
