import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Layers, Plus, Save, Trash2 } from 'lucide-react'
import { SEWING_STAGES, type SewingStage } from '@shared/constants'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'
import { fromMoneyInt } from '@shared/money'

interface BatchRowDraft {
  stage: SewingStage
  employeeId: number
  pieceRateEgp: string
  qtyGood: string
  qtyDefect: string
  deductDefects: boolean
  notes: string
}

const STAGE_LABELS: Record<SewingStage, string> = {
  cutting: 'قص',
  sewing: 'خياطة',
  finishing: 'تشطيب',
  ironing: 'كي',
  packing: 'تعبئة'
}

export function SewingPipelineBatchSection({
  employees,
  onRecorded
}: {
  employees: Array<{ id: number; fullName: string }>
  onRecorded: () => void
}) {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()

  const flowQ = useQuery({
    queryKey: ['sewing-pipeline-flow'],
    queryFn: () => window.api.getSewingPipelineFlow()
  })

  const [batchOrderId, setBatchOrderId] = useState<number | null>(null)
  const [workDate, setWorkDate] = useState(today)
  const workerCardsQ = useQuery({
    queryKey: ['sewing-worker-cards', workDate],
    queryFn: () => window.api.getSewingWorkerCards(workDate)
  })
  const workerCardById = useMemo(() => {
    const map = new Map<number, NonNullable<typeof workerCardsQ.data>[number]>()
    for (const c of workerCardsQ.data ?? []) map.set(c.employeeId, c)
    return map
  }, [workerCardsQ.data])
  const [rows, setRows] = useState<BatchRowDraft[]>([])

  function openBatchForOrder(orderId: number, totalQty: number) {
    setBatchOrderId(orderId)
    setRows(
      SEWING_STAGES.map((st) => ({
        stage: st,
        employeeId: employees[0]?.id ?? 0,
        pieceRateEgp: '',
        qtyGood: String(totalQty),
        qtyDefect: '0',
        deductDefects: false,
        notes: ''
      }))
    )
  }

  const rowEarnings = useMemo(
    () =>
      rows.map((r) => {
        const rate = Math.max(0, Number(r.pieceRateEgp) || 0)
        const good = Math.max(0, Number(r.qtyGood) || 0)
        const def = Math.max(0, Number(r.qtyDefect) || 0)
        const payable = r.deductDefects ? Math.max(0, good - def) : good
        return Number((payable * rate).toFixed(2))
      }),
    [rows]
  )

  const totalBatchEarned = useMemo(
    () => rowEarnings.reduce((s, v) => s + v, 0),
    [rowEarnings]
  )

  // تجهيز صف لكل مرحلة من الخمس بكمية تارجت الأوردر
  function prepareFiveStages(): void {
    const qty = currentOrderQty()
    setRows(
      SEWING_STAGES.map((st) => ({
        stage: st,
        employeeId: 0,
        pieceRateEgp: '',
        qtyGood: String(qty),
        qtyDefect: '0',
        deductDefects: false,
        notes: ''
      }))
    )
  }

  // ملء تارجت الأوردر في كل الصفوف الحالية (الكمية المطلوبة لكل مرحلة)
  function fillOrderTarget(): void {
    const qty = currentOrderQty()
    if (qty <= 0) {
      pushToast('warning', 'اختر أمر تشغيل أولًا لملء المستهدف')
      return
    }
    setRows((prev) => prev.map((r) => ({ ...r, qtyGood: String(qty) })))
    pushToast('success', `اتملأ التارجت: ${qty} قطعة في كل صف`)
  }

  function currentOrderQty(): number {
    const order = (flowQ.data ?? []).find((o) => o.orderId === batchOrderId)
    return Math.max(0, Math.round(order?.totalQty ?? 0))
  }

  const saveBatchMut = useMutation({
    mutationFn: () =>
      window.api.recordBatchFiveStages({
        productionOrderId: batchOrderId!,
        workDate,
        entries: rows
          .filter((r) => r.employeeId > 0 && (Number(r.qtyGood) || 0) > 0)
          .map((r) => ({
            stage: r.stage,
            employeeId: r.employeeId,
            pieceRateEgp: Number(r.pieceRateEgp) || 0,
            qtyGood: Math.max(0, Math.round(Number(r.qtyGood) || 0)),
            qtyDefect: Math.max(0, Math.round(Number(r.qtyDefect) || 0)),
            deductDefects: r.deductDefects,
            notes: r.notes
          }))
      }),
    onSuccess: (res) => {
      pushToast('success', `تم حفظ ${res.insertedCount} سجل في كشف خط المراحل الخمسة`)
      setBatchOrderId(null)
      void qc.invalidateQueries({ queryKey: ['sewing-pipeline-flow'] })
      onRecorded()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <Section title="تدفق خط المراحل الخمسة (قص، خياطة، تشطيب، كي، تعبئة) وكشف المستحقات اللحظية">
      <div className="space-y-4">
        {(flowQ.data ?? []).map((ord) => (
          <div key={ord.orderId} className="p-4 rounded-xl border border-border bg-surface space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-mono font-bold text-primary">#{ord.orderNumber}</span>
                <span className="font-semibold">{ord.customerName}</span>
                <Badge tone="neutral">المطلوب: {ord.totalQty} قطعة</Badge>
                <Badge tone="success">إنجاز كلي: {ord.totalCompletionPct}%</Badge>
              </div>
              <Button
                size="sm"
                type="button"
                onClick={() => openBatchForOrder(ord.orderId, ord.totalQty)}
              >
                <Layers size={14} />
                <span>تسجيل كشف خط المراحل الخمسة</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {ord.stages.map((st) => (
                <div
                  key={st.stage}
                  className={`p-3 rounded-lg border text-xs space-y-2 ${
                    st.isBottleneck
                      ? 'border-amber-400 bg-amber-50/70'
                      : 'border-border bg-surface-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>{st.stageNameAr}</span>
                    <span className="font-mono">{st.completionPct}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-border overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        st.completionPct >= 100
                          ? 'bg-emerald-500'
                          : st.isBottleneck
                            ? 'bg-amber-500'
                            : 'bg-primary'
                      }`}
                      style={{ width: `${Math.min(100, st.completionPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-text-muted">
                    <span>منجز: {st.qtyCompleted}</span>
                    {st.isBottleneck ? (
                      <span className="text-amber-700 font-bold flex items-center gap-1">
                        <AlertTriangle size={12} /> عنق زجاجة
                      </span>
                    ) : (
                      <span>متاح: {st.availableBuffer}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
        {(flowQ.data ?? []).length === 0 && (
          <div className="text-xs text-text-muted py-4 text-center">
            لا توجد أوامر خياطة نشطة حالياً
          </div>
        )}
      </div>

      <Modal
        open={batchOrderId !== null}
        onOpenChange={(o) => !o && setBatchOrderId(null)}
        title="كشف خط المراحل الخمسة وحساب المستحقات اللحظية"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-44">
              <Input
                label="تاريخ التشغيل"
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
              />
            </div>
            <div className="sys-notice sys-notice-success p-2.5">
              إجمالي المستحق اللحظي للكشف:{' '}
              <strong className="text-sm text-emerald-800 tabular-nums">
                {totalBatchEarned.toFixed(2)} ج.م
              </strong>
            </div>
          </div>

          <div className="overflow-x-auto max-h-80 border border-border rounded-lg">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="bg-surface-subtle text-text-muted">
                <tr className="border-b border-border">
                  <th className="p-2">المرحلة</th>
                  <th className="p-2">العامل</th>
                  <th className="p-2">أجر القطعة</th>
                  <th className="p-2">الكمية</th>
                  <th className="p-2">عيوب</th>
                  <th className="p-2">خصم العيوب</th>
                  <th className="p-2">المستحق اللحظي</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => (
                  <tr key={idx} className="border-b border-border">
                    <td className="p-1.5">
                      <select
                        value={r.stage}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, stage: e.target.value as SewingStage } : x
                            )
                          )
                        }
                        className="h-8 px-2 rounded border border-border bg-surface text-xs"
                      >
                        {SEWING_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {STAGE_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <select
                        value={r.employeeId}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, employeeId: Number(e.target.value) } : x
                            )
                          )
                        }
                        className="h-8 px-2 rounded border border-border bg-surface text-xs"
                      >
                        <option value={0}>اختر العامل...</option>
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.fullName}
                          </option>
                        ))}
                      </select>
                      {r.employeeId > 0 && workerCardById.get(r.employeeId) && (
                        <div className="mt-1 text-[10.5px] leading-tight text-text-muted tabular-nums">
                          <div>
                            اليوم: <b>{workerCardById.get(r.employeeId)!.todayPieces}</b> قطعة ·{' '}
                            <b>{fromMoneyInt(workerCardById.get(r.employeeId)!.todayWageInt).toFixed(2)}</b> ج
                          </div>
                          <div>
                            الشهر: <b>{workerCardById.get(r.employeeId)!.monthPieces}</b> قطعة ·{' '}
                            <b>{fromMoneyInt(workerCardById.get(r.employeeId)!.monthWageInt).toFixed(2)}</b> ج
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        step="0.1"
                        placeholder="0"
                        value={r.pieceRateEgp}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, pieceRateEgp: e.target.value } : x))
                          )
                        }
                        className="w-20 h-8 px-2 rounded border border-border bg-surface text-xs"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        value={r.qtyGood}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, qtyGood: e.target.value } : x))
                          )
                        }
                        className="w-20 h-8 px-2 rounded border border-border bg-surface text-xs"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        value={r.qtyDefect}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, qtyDefect: e.target.value } : x))
                          )
                        }
                        className="w-16 h-8 px-2 rounded border border-border bg-surface text-xs"
                      />
                    </td>
                    <td className="p-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={r.deductDefects}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, deductDefects: e.target.checked } : x
                            )
                          )
                        }
                      />
                    </td>
                    <td className="p-1.5 font-bold text-emerald-700 tabular-nums">
                      {rowEarnings[idx]?.toFixed(2)} ج.م
                    </td>
                    <td className="p-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={13} className="text-rose-600" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={() => prepareFiveStages()}
            >
              <Layers size={13} />
              تجهيز المراحل الخمسة
            </Button>
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={() => fillOrderTarget()}
            >
              ملء تارجت الأوردر
            </Button>
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  {
                    stage: 'sewing',
                    employeeId: employees[0]?.id ?? 0,
                    pieceRateEgp: '',
                    qtyGood: '',
                    qtyDefect: '0',
                    deductDefects: false,
                    notes: ''
                  }
                ])
              }
            >
              <Plus size={14} /> إضافة صف
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" type="button" onClick={() => setBatchOrderId(null)}>
                إلغاء
              </Button>
              <Button
                type="button"
                loading={saveBatchMut.isPending}
                onClick={() => saveBatchMut.mutate()}
              >
                <Save size={14} /> حفظ كشف خط المراحل
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </Section>
  )
}
