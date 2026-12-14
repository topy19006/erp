import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Lock, Plus, Unlock, Wallet } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function AccPartATab() {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const treeQ = useQuery({ queryKey: ['acc-tree'], queryFn: () => window.api.listAccountTree() })
  const periodsQ = useQuery({ queryKey: ['acc-periods'], queryFn: () => window.api.listFiscalPeriods() })
  const boxesQ = useQuery({ queryKey: ['acc-boxes'], queryFn: () => window.api.listCashBoxes() })

  const today = new Date().toISOString().slice(0, 10)
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const taxQ = useQuery({
    queryKey: ['acc-tax-summary', fromDate, toDate],
    queryFn: () => window.api.getPeriodTaxSummary(fromDate, toDate)
  })

  const [assetName, setAssetName] = useState('')
  const [assetCost, setAssetCost] = useState('50000')
  const [assetLife, setAssetLife] = useState('60')

  const assetMut = useMutation({
    mutationFn: () =>
      window.api.registerFixedAsset({
        name: assetName.trim(),
        category: 'معدات إنتاج',
        costEgp: Number(assetCost) || 0,
        usefulLifeMonths: Number(assetLife) || 60,
        purchaseDate: today
      }),
    onSuccess: (res) => {
      setAssetName('')
      pushToast('success', `تم تسجيل الأصل ${res.assetCode}`)
    }
  })

  const deprMut = useMutation({
    mutationFn: () => window.api.runMonthlyDepreciation(today),
    onSuccess: (res) => {
      pushToast('success', `تم ترحيل إهلاك شهري بقيمة ${fromMoneyInt(res.totalDeprInt).toFixed(2)} ج.م`)
      void qc.invalidateQueries({ queryKey: ['acc-tree'] })
    }
  })

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-xs">
        تنبيه: شجرة الحسابات الافتراضية مُدرجة كمقترح قابل للتعديل ومراجعة المحاسب القانوني قبل الاعتماد النهائي.
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title="الخزن والحسابات البنكية">
          <div className="space-y-2 text-sm">
            {(boxesQ.data ?? []).map((b) => (
              <div key={b.id} className="p-2 border rounded flex justify-between items-center">
                <span>
                  <Wallet className="w-4 h-4 inline ml-1 text-slate-500" />
                  {b.name} ({b.accountCode})
                </span>
                <strong>{fromMoneyInt(b.balanceInt).toFixed(2)} ج.م</strong>
              </div>
            ))}
          </div>
        </Section>

        <Section title="الملخص الضريبي للفترة (مراجعة داخلية فقط)">
          <div className="grid grid-cols-2 gap-2 mb-3">
            <Input label="من" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            <Input label="إلى" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          {taxQ.data && (
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded border">
              <div>مخرجات ق.م: <strong>{fromMoneyInt(taxQ.data.vatOutputInt).toFixed(2)} ج.م</strong></div>
              <div>مدخلات ق.م: <strong>{fromMoneyInt(taxQ.data.vatInputInt).toFixed(2)} ج.م</strong></div>
              <div>صافي الضريبة: <strong>{fromMoneyInt(taxQ.data.netVatPayableInt).toFixed(2)} ج.م</strong></div>
              <div>خصم وتحصيل دائن: <strong>{fromMoneyInt(taxQ.data.whtPayableInt).toFixed(2)} ج.م</strong></div>
            </div>
          )}
        </Section>
      </div>

      <Section title="الأصول الثابتة والإهلاك الشهري">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <Input label="اسم الأصل" value={assetName} onChange={(e) => setAssetName(e.target.value)} />
          <Input label="التكلفة (ج.م)" value={assetCost} onChange={(e) => setAssetCost(e.target.value)} />
          <Input label="العمر (بالشهور)" value={assetLife} onChange={(e) => setAssetLife(e.target.value)} />
          <div className="flex gap-2">
            <Button onClick={() => assetMut.mutate()} disabled={!assetName.trim()}>
              <Plus className="w-4 h-4 ml-1" /> تسجيل أصل
            </Button>
            <Button variant="secondary" onClick={() => deprMut.mutate()}>
              <Building2 className="w-4 h-4 ml-1" /> تشغيل الإهلاك
            </Button>
          </div>
        </div>
      </Section>

      <Section title="الفترات المالية وإقفال الفترات">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          {(periodsQ.data ?? []).map((p) => {
            const row = p as Record<string, unknown>
            const isOpen = row.status === 'open'
            return (
              <div key={String(row.id)} className="p-2 border rounded flex justify-between items-center">
                <div>
                  <div className="font-bold">{String(row.nameAr)}</div>
                  <Badge tone={isOpen ? 'success' : 'warning'}>{String(row.status)}</Badge>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await window.api.setFiscalPeriodStatus(
                      Number(row.id),
                      isOpen ? 'closed' : 'open',
                      isOpen ? undefined : 'إعادة فتح للمراجعة'
                    )
                    void qc.invalidateQueries({ queryKey: ['acc-periods'] })
                  }}
                >
                  {isOpen ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </Button>
              </div>
            )
          })}
        </div>
      </Section>

      <Section title="شجرة الحسابات الموسّعة">
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">الكود</th>
                <th className="p-2">الحساب</th>
                <th className="p-2">النوع</th>
                <th className="p-2">الطبيعة</th>
                <th className="p-2">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {(treeQ.data ?? []).map((a) => (
                <tr key={a.id} className="border-b">
                  <td className="p-2 font-mono">{a.code}</td>
                  <td className="p-2">{a.name}</td>
                  <td className="p-2">{a.accountType}</td>
                  <td className="p-2">{a.normalSide}</td>
                  <td className="p-2">{fromMoneyInt(a.balanceInt).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}
