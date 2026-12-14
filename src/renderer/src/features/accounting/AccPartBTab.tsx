import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileDown, Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function AccPartBTab() {
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = new Date().toISOString().slice(0, 10)
  const curYr = Number(today.slice(0, 4))

  const [fromDate, setFromDate] = useState(`${curYr}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [dept, setDept] = useState('')
  const [includeElim, setIncludeElim] = useState(true)
  const [periodId, setPeriodId] = useState(1)

  const periodsQ = useQuery({ queryKey: ['acc-periods'], queryFn: () => window.api.listFiscalPeriods() })
  const isQ = useQuery({
    queryKey: ['acc-is', fromDate, toDate, dept, includeElim],
    queryFn: () =>
      window.api.getIncomeStatement(fromDate, toDate, {
        department: dept || undefined,
        includeElimination: includeElim
      })
  })
  const bsQ = useQuery({
    queryKey: ['acc-bs', toDate],
    queryFn: () => window.api.getBalanceSheet(toDate)
  })
  const chkQ = useQuery({
    queryKey: ['acc-close-chk', periodId],
    queryFn: () => window.api.getMonthEndCloseChecklist(periodId),
    enabled: periodId > 0
  })
  const intQ = useQuery({
    queryKey: ['acc-integrity'],
    queryFn: () => window.api.runAccountingIntegrityCheck()
  })

  return (
    <div className="space-y-4">
      <Section title="القوائم المالية والتقارير">
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <Input label="من تاريخ" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input label="إلى تاريخ" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <Select label="القسم (اختياري)" value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">كل الأقسام</option>
            <option value="sewing">الخياطة</option>
            <option value="silk_screen">السلك سكرين</option>
            <option value="dtf">DTF</option>
            <option value="lc">القص والنقش</option>
          </Select>
          <label className="flex items-center gap-2 text-xs pb-2">
            <input type="checkbox" checked={includeElim} onChange={(e) => setIncludeElim(e.target.checked)} />
            تضمين حساب المقاصة الداخلية
          </label>
          <Button variant="secondary" onClick={() => void window.api.exportFinancialStatementsPdf(fromDate, toDate)}>
            <FileDown className="w-4 h-4 ml-1" /> تصدير PDF
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          {isQ.data && (
            <div className="p-3 border rounded-lg bg-slate-50 space-y-1">
              <div className="font-bold border-b pb-1">قائمة الدخل</div>
              <div>إجمالي الإيرادات: <strong>{fromMoneyInt(isQ.data.totalRevenueInt).toFixed(2)} ج.م</strong></div>
              <div>إجمالي المصروفات: <strong>{fromMoneyInt(isQ.data.totalExpenseInt).toFixed(2)} ج.م</strong></div>
              <div>صافي الدخل: <strong className="text-emerald-700">{fromMoneyInt(isQ.data.netIncomeInt).toFixed(2)} ج.م</strong></div>
            </div>
          )}
          {bsQ.data && (
            <div className="p-3 border rounded-lg bg-slate-50 space-y-1">
              <div className="font-bold border-b pb-1">الميزانية العمومية</div>
              <div>إجمالي الأصول: <strong>{fromMoneyInt(bsQ.data.totalAssetsInt).toFixed(2)} ج.م</strong></div>
              <div>إجمالي الالتزامات: <strong>{fromMoneyInt(bsQ.data.totalLiabilitiesInt).toFixed(2)} ج.م</strong></div>
              <div>حقوق الملكية + صافي الفترة: <strong>{fromMoneyInt(bsQ.data.totalEquityInt).toFixed(2)} ج.م</strong></div>
            </div>
          )}
        </div>
      </Section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title="قائمة الإقفال الشهري والسنوي">
          <div className="flex gap-2 items-end mb-3">
            <Select label="الفترة" value={periodId} onChange={(e) => setPeriodId(Number(e.target.value))}>
              {(periodsQ.data ?? []).map((p) => {
                const row = p as Record<string, unknown>
                return (
                  <option key={String(row.id)} value={Number(row.id)}>
                    {String(row.nameAr)} ({String(row.status)})
                  </option>
                )
              })}
            </Select>
            <Button
              variant="secondary"
              onClick={async () => {
                try {
                  await window.api.lockPeriodWithChecklist(periodId)
                  pushToast('success', 'تم إقفال الفترة بنجاح')
                  void qc.invalidateQueries({ queryKey: ['acc-periods'] })
                } catch (err) {
                  pushToast('error', err instanceof Error ? err.message : String(err))
                }
              }}
            >
              <Lock className="w-4 h-4 ml-1" /> قفل الفترة
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await window.api.runYearEndClose(curYr)
                  pushToast('success', `تم إقفال السنة المالية ${curYr}`)
                  void qc.invalidateQueries({ queryKey: ['acc-periods'] })
                } catch (err) {
                  pushToast('error', err instanceof Error ? err.message : String(err))
                }
              }}
            >
              إقفال سنة {curYr}
            </Button>
          </div>
          {chkQ.data && (
            <div className="space-y-1 text-xs">
              {chkQ.data.steps.map((s) => (
                <div key={s.key} className="p-2 border rounded flex justify-between items-center">
                  <span>{s.label}</span>
                  {s.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-rose-600" />
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="فحص السلامة المحاسبية الشامل">
          {intQ.data && (
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-2 font-bold">
                {intQ.data.healthy ? (
                  <>
                    <ShieldCheck className="w-5 h-5 text-emerald-600" />
                    <span className="text-emerald-700">جميع الدفاتر والحسابات الفرعية والمخزون متطابقة</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-5 h-5 text-rose-600" />
                    <span className="text-rose-700">تم اكتشاف {intQ.data.issueCount} عدم تطابق</span>
                  </>
                )}
              </div>
              {intQ.data.issues.map((iss, i) => (
                <div key={i} className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-800">
                  [{iss.code}] {iss.message}
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  )
}
