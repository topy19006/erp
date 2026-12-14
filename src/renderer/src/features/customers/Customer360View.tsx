import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, FileDown, Plus } from 'lucide-react'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { Tabs } from '@renderer/components/ui/Tabs'

export function Customer360View({
  partyId,
  onBack
}: {
  partyId: number
  onBack: () => void
}) {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'overview' | 'orders' | 'financial' | 'custody' | 'designs' | 'activity' | 'docs'>('overview')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [actType, setActType] = useState<'call' | 'visit' | 'complaint' | 'note'>('call')
  const [actSummary, setActSummary] = useState('')
  const [followUpDate, setFollowUpDate] = useState('')
  const [docTitle, setDocTitle] = useState('')
  const [docPath, setDocPath] = useState('')

  const dataQ = useQuery({
    queryKey: ['customer-360', partyId, fromDate, toDate],
    queryFn: () =>
      window.api.getCustomer360(partyId, {
        fromDate: fromDate || undefined,
        toDate: toDate || undefined
      })
  })

  const actMut = useMutation({
    mutationFn: () =>
      window.api.addPartyActivityLog({
        partyId,
        activityType: actType,
        summary: actSummary,
        followUpDate
      }),
    onSuccess: () => {
      setActSummary('')
      void qc.invalidateQueries({ queryKey: ['customer-360', partyId] })
    }
  })

  const docMut = useMutation({
    mutationFn: () =>
      window.api.addPartyDocument({
        partyId,
        title: docTitle,
        filePath: docPath
      }),
    onSuccess: () => {
      setDocTitle('')
      setDocPath('')
      void qc.invalidateQueries({ queryKey: ['customer-360', partyId] })
    }
  })

  const d = dataQ.data
  if (!d) return <div className="p-6 text-sm text-slate-500">جاري تحميل ملف العميل...</div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between bg-white p-4 rounded-xl border">
        <div>
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowRight className="w-4 h-4 ml-1" /> عودة للقائمة
          </Button>
          <h2 className="text-xl font-bold mt-1">
            {d.party.name} <span className="font-mono text-sm text-slate-500">({d.party.code})</span>
          </h2>
        </div>
        <Button
          variant="secondary"
          onClick={() =>
            void window.api.exportCustomerStatementPdf(partyId, {
              fromDate: fromDate || undefined,
              toDate: toDate || undefined
            })
          }
        >
          <FileDown className="w-4 h-4 ml-1" /> طباعة كشف حساب (PDF)
        </Button>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as typeof tab)}
        items={[
          { value: 'overview', label: 'نظرة عامة' },
          { value: 'orders', label: `الأوامر (${d.orders.length})` },
          { value: 'financial', label: 'كشف الحساب وأعمار الديون' },
          { value: 'custody', label: `العهدة (${d.custody.balances.length})` },
          { value: 'designs', label: `التصاميم (${d.designs.length})` },
          { value: 'activity', label: 'المتابعة والملاحظات' },
          { value: 'docs', label: 'المستندات' }
        ]}
      />

      {tab === 'overview' && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Section title="الرصيد الحالي">
            <div className="text-lg font-bold">
              {d.overview.balanceInt === null ? '—' : `${fromMoneyInt(d.overview.balanceInt).toFixed(2)} ج.م`}
            </div>
          </Section>
          <Section title="المتأخرات">
            <div className="text-lg font-bold text-rose-600">
              {d.overview.overdueInt === null ? '—' : `${fromMoneyInt(d.overview.overdueInt).toFixed(2)} ج.م`}
            </div>
          </Section>
          <Section title="استهلاك الحد الائتماني">
            <div className="text-lg font-bold">
              {d.overview.creditUsedPct === null ? '—' : `${d.overview.creditUsedPct}%`}
            </div>
          </Section>
          <Section title="إجمالي المبيعات">
            <div className="text-lg font-bold">
              {d.overview.lifetimeSalesInt === null ? '—' : `${fromMoneyInt(d.overview.lifetimeSalesInt).toFixed(2)} ج.م`}
            </div>
          </Section>
          <Section title="متوسط أيام السداد">
            <div className="text-lg font-bold">{d.overview.avgPaymentDays} يوم</div>
          </Section>
          <Section title="آخر أمر تشغيل">
            <div className="text-lg font-bold">{d.overview.lastOrderDate ?? '—'}</div>
          </Section>
        </div>
      )}

      {tab === 'orders' && (
        <Section title="أوامر العميل عبر كافة الأقسام">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">رقم الأمر</th>
                <th className="p-2">القسم</th>
                <th className="p-2">الحالة</th>
                <th className="p-2">الكمية</th>
                <th className="p-2">سعر البيع</th>
                <th className="p-2">الربح</th>
              </tr>
            </thead>
            <tbody>
              {d.orders.map((o) => (
                <tr key={o.id} className="border-b">
                  <td className="p-2 font-mono">{o.orderNumber}</td>
                  <td className="p-2">{o.department}</td>
                  <td className="p-2">{o.status}</td>
                  <td className="p-2">{o.qty}</td>
                  <td className="p-2">{fromMoneyInt(o.sellingPriceInt).toFixed(2)} ج.م</td>
                  <td className="p-2">
                    {o.profitInt === null ? '—' : `${fromMoneyInt(o.profitInt).toFixed(2)} ج.م`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {tab === 'financial' && (
        <div className="space-y-4">
          <Section title="نطاق كشف الحساب">
            <div className="grid grid-cols-2 gap-3 max-w-md">
              <Input label="من تاريخ" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              <Input label="إلى تاريخ" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </Section>
          {d.financial.aging && (
            <Section title="أعمار الديون (Aging)">
              <div className="grid grid-cols-4 gap-3 text-sm">
                <div>0-30 يوم: <strong>{fromMoneyInt(d.financial.aging.b0_30).toFixed(2)} ج.م</strong></div>
                <div>31-60 يوم: <strong>{fromMoneyInt(d.financial.aging.b31_60).toFixed(2)} ج.م</strong></div>
                <div>61-90 يوم: <strong>{fromMoneyInt(d.financial.aging.b61_90).toFixed(2)} ج.م</strong></div>
                <div>+90 يوم: <strong>{fromMoneyInt(d.financial.aging.b90Plus).toFixed(2)} ج.م</strong></div>
              </div>
            </Section>
          )}
          <Section title="حركة كشف الحساب">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b text-slate-600">
                  <th className="p-2">التاريخ</th>
                  <th className="p-2">البيان</th>
                  <th className="p-2">مدين</th>
                  <th className="p-2">دائن</th>
                  <th className="p-2">الرصيد التراكمي</th>
                </tr>
              </thead>
              <tbody>
                {d.financial.statement.map((s, i) => (
                  <tr key={i} className="border-b">
                    <td className="p-2">{s.date}</td>
                    <td className="p-2">{s.ref}</td>
                    <td className="p-2">{s.debitInt > 0 ? fromMoneyInt(s.debitInt).toFixed(2) : '—'}</td>
                    <td className="p-2">{s.creditInt > 0 ? fromMoneyInt(s.creditInt).toFixed(2) : '—'}</td>
                    <td className="p-2 font-bold">{fromMoneyInt(s.runningBalanceInt).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </div>
      )}

      {tab === 'custody' && (
        <Section title="أرصدة وتسوية عهدة العميل">
          <div className="grid grid-cols-5 gap-2 mb-4 text-sm bg-slate-50 p-3 rounded border">
            <div>مستلم: {fromQtyInt(d.custody.reconciliation.receivedInt).toNumber()}</div>
            <div>مستخدم: {fromQtyInt(d.custody.reconciliation.usedInt).toNumber()}</div>
            <div>مرتجع: {fromQtyInt(d.custody.reconciliation.returnedInt).toNumber()}</div>
            <div>هالك: {fromQtyInt(d.custody.reconciliation.wasteInt).toNumber()}</div>
            <div><strong>متبقٍ: {fromQtyInt(d.custody.reconciliation.remainingInt).toNumber()}</strong></div>
          </div>
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">الصنف</th>
                <th className="p-2">المخزن</th>
                <th className="p-2">الكمية</th>
                <th className="p-2">أيام البقاء</th>
              </tr>
            </thead>
            <tbody>
              {d.custody.balances.map((b) => (
                <tr key={b.id} className="border-b">
                  <td className="p-2">{b.itemName}</td>
                  <td className="p-2">{b.locationName}</td>
                  <td className="p-2">{fromQtyInt(b.qtyInt).toNumber()} {b.unit}</td>
                  <td className="p-2">{b.daysHeld} يوم</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {tab === 'designs' && (
        <Section title="تصاميم العميل">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            {d.designs.map((des, i) => (
              <div key={i} className="p-3 border rounded bg-slate-50">
                <div className="font-bold">{String(des.designName)}</div>
                <div className="text-xs text-slate-500">{String(des.department)} — {String(des.orderNumber)}</div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {tab === 'activity' && (
        <Section title="سجل المتابعة والملاحظات">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
            <Select label="النوع" value={actType} onChange={(e) => setActType(e.target.value as typeof actType)}>
              <option value="call">مكالمة</option>
              <option value="visit">زيارة</option>
              <option value="complaint">شكوى</option>
              <option value="note">ملاحظة</option>
            </Select>
            <Input label="الملخص" value={actSummary} onChange={(e) => setActSummary(e.target.value)} />
            <Input label="تاريخ المتابعة" type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} />
            <div className="pt-6">
              <Button onClick={() => actMut.mutate()} disabled={!actSummary.trim()}>
                <Plus className="w-4 h-4 ml-1" /> إضافة
              </Button>
            </div>
          </div>
          <div className="space-y-2 text-sm">
            {d.activities.map((a) => {
              const row = a as Record<string, unknown>
              return (
                <div key={String(row.id)} className="p-2 border rounded flex justify-between">
                  <span>[{String(row.activityType)}] {String(row.summary)}</span>
                  <span className="text-xs text-slate-500">متابعة: {String(row.followUpDate || '—')}</span>
                </div>
              )
            })}
          </div>
        </Section>
      )}

      {tab === 'docs' && (
        <Section title="المستندات المحلية">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
            <Input label="العنوان" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
            <Input label="المسار" value={docPath} onChange={(e) => setDocPath(e.target.value)} />
            <div className="pt-6">
              <Button onClick={() => docMut.mutate()} disabled={!docTitle.trim() || !docPath.trim()}>
                إرفاق
              </Button>
            </div>
          </div>
          <div className="space-y-1 text-sm">
            {d.documents.map((doc) => {
              const row = doc as Record<string, unknown>
              return (
                <div key={String(row.id)} className="p-2 border rounded">
                  {String(row.title)} — <span className="text-xs text-slate-500">{String(row.filePath)}</span>
                </div>
              )
            })}
          </div>
        </Section>
      )}
    </div>
  )
}
