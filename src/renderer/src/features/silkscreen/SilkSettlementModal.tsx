import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'

export function SilkSettlementModal({
  orderId,
  onClose
}: {
  orderId: number | null
  onClose: () => void
}) {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = new Date().toISOString().slice(0, 10)

  const summaryQ = useQuery({
    queryKey: ['silk-settlement', orderId],
    enabled: orderId !== null && orderId > 0,
    queryFn: () => window.api.getSilkOrderSettlementSummary(orderId!)
  })
  const boxesQ = useQuery({
    queryKey: ['acc-boxes'],
    queryFn: () => window.api.listCashBoxes()
  })

  const [cashBoxId, setCashBoxId] = useState<number>(0)
  const [amountEgp, setAmountEgp] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank' | 'transfer'>('cash')
  const [paymentDate, setPaymentDate] = useState(today)
  const [notes, setNotes] = useState('')

  useEffect(() => {
    const boxes = boxesQ.data ?? []
    if (!cashBoxId && boxes.length > 0) setCashBoxId(boxes[0]!.id)
  }, [boxesQ.data, cashBoxId])

  useEffect(() => {
    if (summaryQ.data) {
      const rem = fromMoneyInt(summaryQ.data.remainingInt).toFixed(2)
      setAmountEgp(Number(rem) > 0 ? rem : '')
      setNotes(`تحصيل إيراد طباعة أمر #${summaryQ.data.orderNumber}`)
    }
  }, [summaryQ.data])

  const payMut = useMutation({
    mutationFn: () =>
      window.api.recordSilkOrderPayment({
        productionOrderId: orderId!,
        cashBoxId,
        amountEgp: Number(amountEgp) || 0,
        paymentMethod,
        paymentDate,
        notes
      }),
    onSuccess: () => {
      pushToast('success', 'تم تسجيل التحصيل وترحيل القيد المحاسبي بنجاح')
      void qc.invalidateQueries({ queryKey: ['silk-settlement', orderId] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const s = summaryQ.data
  const remEgp = s ? fromMoneyInt(s.remainingInt).toNumber() : 0
  const postRem = Math.max(0, remEgp - (Number(amountEgp) || 0))

  return (
    <Modal
      open={orderId !== null}
      onOpenChange={(o) => !o && onClose()}
      title="التسوية والتحصيل المالي — سلك سكرين"
    >
      {s && (
        <div className="space-y-4 text-xs">
          <div className="p-3 rounded-lg bg-surface-subtle border border-border grid grid-cols-3 gap-2">
            <div>
              <div className="text-text-muted">إجمالي المستحق</div>
              <strong className="text-sm">{fromMoneyInt(s.totalDueInt).toFixed(2)} ج.م</strong>
            </div>
            <div>
              <div className="text-text-muted">المحصل سابقاً</div>
              <strong className="text-sm text-emerald-700">
                {fromMoneyInt(s.totalPaidInt).toFixed(2)} ج.م
              </strong>
            </div>
            <div>
              <div className="text-text-muted">المتبقي الحالي</div>
              <strong className="text-sm text-rose-700">{remEgp.toFixed(2)} ج.م</strong>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="الخزينة / البنك"
              value={cashBoxId}
              onChange={(e) => setCashBoxId(Number(e.target.value))}
            >
              {(boxesQ.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Input
              label="المبلغ المحصل (ج.م)"
              type="number"
              step="0.01"
              value={amountEgp}
              onChange={(e) => setAmountEgp(e.target.value)}
            />
            <Select
              label="طريقة الدفع"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank' | 'transfer')}
            >
              <option value="cash">نقدي</option>
              <option value="bank">بنكي</option>
              <option value="transfer">تحويل</option>
            </Select>
            <Input
              label="التاريخ"
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
            />
          </div>
          <Input label="ملاحظات" value={notes} onChange={(e) => setNotes(e.target.value)} />

          <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-subtle border border-border">
            <span>المتبقي بعد الدفعة:</span>
            <strong className={postRem === 0 ? 'text-emerald-700' : 'text-amber-700'}>
              {postRem.toFixed(2)} ج.م
            </strong>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={onClose}>
              إغلاق
            </Button>
            <Button
              type="button"
              loading={payMut.isPending}
              disabled={!amountEgp || Number(amountEgp) <= 0 || cashBoxId <= 0}
              onClick={() => payMut.mutate()}
            >
              <Banknote size={14} /> ترحيل التحصيل للخزينة
            </Button>
          </div>

          {s.payments.length > 0 && (
            <div className="border-t border-border pt-3 space-y-1.5">
              <div className="font-bold text-text-muted">سجل الدفعات السابقة:</div>
              {s.payments.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between p-2 rounded bg-surface-subtle border border-border"
                >
                  <span>
                    {p.paymentDate} — {p.cashBoxName} ({p.paymentMethod})
                  </span>
                  <strong className="text-emerald-700">
                    {fromMoneyInt(p.amountInt).toFixed(2)} ج.م
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
