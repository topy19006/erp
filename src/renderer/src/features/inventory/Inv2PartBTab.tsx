import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Barcode, ClipboardCheck, FileDown, FileSpreadsheet, QrCode, Search } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function Inv2PartBTab() {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const itemsQ = useQuery({ queryKey: ['inv2-items'], queryFn: () => window.api.listItemMaster() })
  const binsQ = useQuery({ queryKey: ['inv2-bins'], queryFn: () => window.api.listInvBins() })
  const widgetsQ = useQuery({
    queryKey: ['inv2-widgets'],
    queryFn: () => window.api.getInvDashboardWidgets()
  })

  const [binLoc, setBinLoc] = useState('MAIN')
  const [binCode, setBinCode] = useState('')
  const [scanInput, setScanInput] = useState('')
  const [scanRes, setScanRes] = useState<Awaited<ReturnType<typeof window.api.resolveScanBarcode>>>(null)

  const [countLoc, setCountLoc] = useState('MAIN')
  const [isBlind, setIsBlind] = useState(true)
  const [sessionId, setSessionId] = useState<number>(0)
  const countQ = useQuery({
    queryKey: ['inv2-count', sessionId],
    queryFn: () => window.api.getCountSession(sessionId),
    enabled: sessionId > 0
  })

  const [cardItemId, setCardItemId] = useState<number>(0)
  const cardQ = useQuery({
    queryKey: ['inv2-card', cardItemId],
    queryFn: () => window.api.getStockCard({ itemId: cardItemId }),
    enabled: cardItemId > 0
  })

  const [repKind, setRepKind] = useState<
    | 'stock_by_location_owner'
    | 'valuation_vs_ledger'
    | 'low_stock_reorder'
    | 'slow_dead_stock'
    | 'abc_by_value'
    | 'expiring_lots'
    | 'quarantine_rejected'
  >('valuation_vs_ledger')
  const repQ = useQuery({
    queryKey: ['inv2-report', repKind],
    queryFn: () => window.api.getInv2Report(repKind)
  })

  const binMut = useMutation({
    mutationFn: () => window.api.saveInvBin({ locationCode: binLoc, binCode }),
    onSuccess: () => {
      setBinCode('')
      pushToast('success', 'تم إضافة الرف')
      void qc.invalidateQueries({ queryKey: ['inv2-bins'] })
    }
  })

  return (
    <div className="space-y-4">
      {widgetsQ.data && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
          <div className="p-3 bg-white border rounded-lg">نواقص: <strong>{widgetsQ.data.lowStockCount}</strong></div>
          <div className="p-3 bg-white border rounded-lg">إعادة طلب: <strong>{widgetsQ.data.itemsToReorder}</strong></div>
          <div className="p-3 bg-white border rounded-lg">جرد مفتوح: <strong>{widgetsQ.data.pendingCounts}</strong></div>
          <div className="p-3 bg-white border rounded-lg">مرفوضات/حجر: <strong>{widgetsQ.data.quarantineItems}</strong></div>
          <div className="p-3 bg-white border rounded-lg">لوطات تنتهي: <strong>{widgetsQ.data.expiringLots}</strong></div>
          <div className="p-3 bg-white border rounded-lg">
            التقييم: <strong>{widgetsQ.data.valuationTotalEgp === null ? '—' : `${widgetsQ.data.valuationTotalEgp} ج.م`}</strong>
          </div>
        </div>
      )}

      <Section title="الماسح الضوئي (USB Barcode) وطباعة ملصقات Code128">
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label="امسح باركود (صنف / لوط / رول / رف)"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && scanInput.trim()) {
                const res = await window.api.resolveScanBarcode(scanInput)
                setScanRes(res)
              }
            }}
          />
          <Button
            variant="secondary"
            onClick={async () => setScanRes(await window.api.resolveScanBarcode(scanInput))}
          >
            <Search className="w-4 h-4 ml-1" /> بحث بالكود
          </Button>
          <Button
            onClick={() => {
              const labels = (itemsQ.data ?? []).slice(0, 12).map((i) => ({
                code: String(i.code || i.sku),
                title: String(i.name),
                subtitle: String(i.sku)
              }))
              if (labels.length > 0) void window.api.exportBarcodeLabelsPdf(labels, 'a4_grid')
            }}
          >
            <Barcode className="w-4 h-4 ml-1" /> طباعة ملصقات A4
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              const labels = (itemsQ.data ?? []).slice(0, 6).map((i) => ({
                code: String(i.code || i.sku),
                title: String(i.name)
              }))
              if (labels.length > 0) void window.api.exportBarcodeLabelsPdf(labels, 'thermal')
            }}
          >
            <QrCode className="w-4 h-4 ml-1" /> ملصق حراري
          </Button>
        </div>
        {scanRes && (
          <div className="mt-2 p-2 bg-emerald-50 border border-emerald-200 rounded text-xs">
            نتيجة المسح: <strong>{scanRes.kind}</strong> — {JSON.stringify(scanRes)}
          </div>
        )}
      </Section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title="الأرفف داخل المخازن (Bins)">
          <div className="flex gap-2 items-end mb-3">
            <Select label="المخزن" value={binLoc} onChange={(e) => setBinLoc(e.target.value)}>
              <option value="MAIN">المخزن الرئيسي</option>
              <option value="SEWING">الخياطة</option>
              <option value="SILKSCREEN">السلك سكرين</option>
              <option value="DTF">DTF</option>
              <option value="LC">القص والنقش</option>
            </Select>
            <Input label="كود الرف (مثال A-03-2)" value={binCode} onChange={(e) => setBinCode(e.target.value)} />
            <Button onClick={() => binMut.mutate()} disabled={!binCode.trim()}>إضافة رف</Button>
          </div>
          <div className="text-xs space-y-1">
            {(binsQ.data ?? []).map((b) => {
              const row = b as Record<string, unknown>
              return (
                <div key={String(row.id)} className="p-2 bg-slate-50 rounded border flex justify-between">
                  <span>{String(row.locationName)}</span>
                  <strong className="font-mono">{String(row.binCode)}</strong>
                </div>
              )
            })}
          </div>
        </Section>

        <Section title="الجرد المخزني (أعمى / اعتيادي)">
          <div className="flex flex-wrap gap-2 items-end mb-3">
            <Select label="المخزن" value={countLoc} onChange={(e) => setCountLoc(e.target.value)}>
              <option value="MAIN">المخزن الرئيسي</option>
              <option value="SEWING">الخياطة</option>
              <option value="DTF">DTF</option>
              <option value="LC">القص والنقش</option>
            </Select>
            <label className="flex items-center gap-1 text-sm pb-2">
              <input type="checkbox" checked={isBlind} onChange={(e) => setIsBlind(e.target.checked)} />
              جرد أعمى
            </label>
            <Button
              onClick={async () => {
                const res = await window.api.createCountSession({ locationCode: countLoc, isBlind })
                setSessionId(res.sessionId)
                pushToast('success', `تم فتح جلسة الجرد ${res.sessionNumber}`)
              }}
            >
              <ClipboardCheck className="w-4 h-4 ml-1" /> بدء جلسة جرد
            </Button>
            {countQ.data && countQ.data.status === 'open' && (
              <Button
                variant="secondary"
                onClick={async () => {
                  await window.api.approveCountSession(countQ.data!.id)
                  pushToast('success', 'تم اعتماد الجرد وترحيل التسويات')
                  void qc.invalidateQueries({ queryKey: ['inv2-count', sessionId] })
                }}
              >
                اعتماد المدير
              </Button>
            )}
          </div>
          {countQ.data && (
            <div className="text-xs space-y-1">
              {countQ.data.lines.map((l) => (
                <div key={l.id} className="p-2 border rounded flex items-center justify-between gap-2">
                  <span>{l.itemName}</span>
                  <span>النظام: {l.systemQtyInt === null ? 'مخفي (أعمى)' : l.systemQtyInt / 1000}</span>
                  <input
                    type="number"
                    className="w-20 border rounded px-1 py-0.5"
                    placeholder="العد"
                    onBlur={async (e) => {
                      if (e.target.value !== '') {
                        await window.api.recordCountEntry(countQ.data!.id, l.itemId, Number(e.target.value), 'جرد دوري')
                        void qc.invalidateQueries({ queryKey: ['inv2-count', sessionId] })
                      }
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      <Section title="كارت الصنف (Stock Card)">
        <div className="flex gap-3 items-end mb-3">
          <Select label="الصنف" value={cardItemId} onChange={(e) => setCardItemId(Number(e.target.value))}>
            <option value={0}>— اختر صنفاً —</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={String(it.id)} value={Number(it.id)}>
                {String(it.code)} — {String(it.name)}
              </option>
            ))}
          </Select>
          {cardQ.data && (
            <div className="text-sm pb-2">
              الرصيد الختامي: <strong>{cardQ.data.closingQty} {cardQ.data.item.unit}</strong>
            </div>
          )}
        </div>
        {cardQ.data && (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">التاريخ</th>
                <th className="p-2">الحركة</th>
                <th className="p-2">المستند</th>
                <th className="p-2">وارد</th>
                <th className="p-2">منصرف</th>
                <th className="p-2">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {cardQ.data.lines.map((l, idx) => (
                <tr key={idx} className="border-b">
                  <td className="p-2">{l.date}</td>
                  <td className="p-2">{l.movementType}</td>
                  <td className="p-2">{l.documentNo}</td>
                  <td className="p-2">{l.qtyIn}</td>
                  <td className="p-2">{l.qtyOut}</td>
                  <td className="p-2 font-bold">{l.runningQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="تقارير المخازن (INV-2)">
        <div className="flex flex-wrap gap-3 items-end mb-3">
          <Select label="التقرير" value={repKind} onChange={(e) => setRepKind(e.target.value as typeof repKind)}>
            <option value="valuation_vs_ledger">التقييم ومطابقة الأستاذ</option>
            <option value="stock_by_location_owner">الأرصدة حسب المخزن والملكية</option>
            <option value="low_stock_reorder">النواقص وإعادة الطلب</option>
            <option value="slow_dead_stock">المخزون البطيء والراكد</option>
            <option value="abc_by_value">تصنيف ABC بالقيمة</option>
            <option value="expiring_lots">اللوطات قريبة الانتهاء</option>
            <option value="quarantine_rejected">المرفوضات ومرتجعات الموردين</option>
          </Select>
          <Button variant="secondary" onClick={() => void window.api.exportInv2Report(repKind, 'xlsx')}>
            <FileSpreadsheet className="w-4 h-4 ml-1" /> Excel
          </Button>
          <Button variant="secondary" onClick={() => void window.api.exportInv2Report(repKind, 'pdf')}>
            <FileDown className="w-4 h-4 ml-1" /> PDF
          </Button>
        </div>
        {repQ.data && (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                {repQ.data.columns.map((c) => (
                  <th key={c.key} className="p-2">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {repQ.data.rows.map((r, i) => {
                const row = r as Record<string, unknown>
                return (
                  <tr key={i} className="border-b">
                    {repQ.data!.columns.map((c) => (
                      <td key={c.key} className="p-2">{String(row[c.key] ?? '—')}</td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  )
}
