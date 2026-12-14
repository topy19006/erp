import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import { AlertTriangle, CalendarClock, FileDown, FileSpreadsheet, Plus, RefreshCw, RotateCcw } from 'lucide-react'
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'

export function ExpensesPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const today = new Date().toISOString().slice(0, 10)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [filterDept, setFilterDept] = useState('')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState<ExpenseCategory>('electricity')
  const [amount, setAmount] = useState('')
  const [vatTreatment, setVatTreatment] = useState<'taxable' | 'exempt' | 'non_deductible'>('exempt')
  const [department, setDepartment] = useState('')
  const [cashBoxId, setCashBoxId] = useState<number>(0)
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank'>('cash')
  const [expenseDate, setExpenseDate] = useState(today)
  const [notes, setNotes] = useState('')

  const expensesQ = useQuery({
    queryKey: ['expenses-v2', month, filterDept],
    queryFn: () =>
      window.api.listExpensesV2({
        month: month || undefined,
        department: filterDept || undefined
      })
  })
  const boxesQ = useQuery({
    queryKey: ['acc-boxes'],
    queryFn: () => window.api.listCashBoxes()
  })
  const analyticsQ = useQuery({
    queryKey: ['expenses-analytics', month],
    queryFn: () =>
      window.api.getExpenseAnalytics(`${month}-01`, `${month}-31`)
  })
  const momQ = useQuery({
    queryKey: ['expenses-mom', month],
    queryFn: () => window.api.getExpenseMoMComparison(month)
  })
  const recurringQ = useQuery({
    queryKey: ['expenses-recurring'],
    queryFn: () => window.api.listRecurringExpenses()
  })
  const accrualsQ = useQuery({
    queryKey: ['expenses-accruals'],
    queryFn: () => window.api.listExpenseAccruals()
  })

  const [recTitle, setRecTitle] = useState('')
  const [recCategory, setRecCategory] = useState<ExpenseCategory>('rent')
  const [recAmount, setRecAmount] = useState('')
  const [recDept, setRecDept] = useState('')

  const chartRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = chartRef.current
    const cats = analyticsQ.data?.byCategory ?? []
    if (!el || cats.length === 0) return
    const chart = echarts.init(el)
    chart.setOption({
      tooltip: { trigger: 'item' },
      series: [
        {
          type: 'pie',
          radius: '65%',
          data: cats.map((c) => ({ name: t(`expenses.categories.${c.category}`), value: c.totalEgp }))
        }
      ]
    })
    return () => chart.dispose()
  }, [analyticsQ.data, t])

  const createMut = useMutation({
    mutationFn: () =>
      window.api.createExpenseV2({
        title: title.trim(),
        category,
        amount: Number(amount) || 0,
        vatTreatment,
        department,
        cashBoxId: cashBoxId > 0 ? cashBoxId : null,
        paymentMethod,
        expenseDate,
        notes
      }),
    onSuccess: () => {
      pushToast('success', 'تم تسجيل المصروف وترحيل القيد المحاسبي')
      setTitle('')
      setAmount('')
      setNotes('')
      void qc.invalidateQueries({ queryKey: ['expenses-v2'] })
      void qc.invalidateQueries({ queryKey: ['expenses-analytics'] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const reverseMut = useMutation({
    mutationFn: (id: number) => window.api.reverseExpenseV2(id, 'عكس مصروف من شاشة المصروفات'),
    onSuccess: () => {
      pushToast('success', 'تم عكس قيد المصروف بنجاح')
      void qc.invalidateQueries({ queryKey: ['expenses-v2'] })
      void qc.invalidateQueries({ queryKey: ['expenses-analytics'] })
      void qc.invalidateQueries({ queryKey: ['expenses-mom'] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const saveRecurringMut = useMutation({
    mutationFn: () =>
      window.api.saveRecurringExpense({
        title: recTitle.trim(),
        category: recCategory,
        amountEgp: Number(recAmount) || 0,
        department: recDept || undefined
      }),
    onSuccess: () => {
      pushToast('success', 'تم حفظ قاعدة المصروف المتكرر')
      setRecTitle('')
      setRecAmount('')
      void qc.invalidateQueries({ queryKey: ['expenses-recurring'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const generateRecurringMut = useMutation({
    mutationFn: () => window.api.generateMonthlyRecurringExpenses(month),
    onSuccess: (res) => {
      pushToast('success', `تم توليد ${res.generatedCount} مصروف متكرر للشهر ${month}`)
      void qc.invalidateQueries({ queryKey: ['expenses-v2'] })
      void qc.invalidateQueries({ queryKey: ['expenses-analytics'] })
      void qc.invalidateQueries({ queryKey: ['expenses-mom'] })
      void qc.invalidateQueries({ queryKey: ['expenses-recurring'] })
      void qc.invalidateQueries({ queryKey: ['acc-boxes'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const amortizeMut = useMutation({
    mutationFn: (accrualId: number) => window.api.amortizeAccrualMonth(accrualId, today),
    onSuccess: () => {
      pushToast('success', 'تم ترحيل قسط الاستحقاق الشهري بنجاح')
      void qc.invalidateQueries({ queryKey: ['expenses-accruals'] })
      void qc.invalidateQueries({ queryKey: ['expenses-v2'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="المصروفات التشغيلية (مراكز التكلفة والضريبة)"
        subtitle="تسجيل المصروفات بربط مباشر بالخزينة/البنك وضريبة المدخلات والقيود المحاسبية"
      />

      {momQ.data && (
        <div
          className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-sm ${
            momQ.data.categories.some((c) => c.exceedsAlert)
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-slate-50 border-slate-200 text-slate-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {momQ.data.categories.some((c) => c.exceedsAlert) && (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>
              مقارنة شهر {momQ.data.month} مع {momQ.data.prevMonth}:{' '}
              <strong>{momQ.data.totalCurrentEgp.toFixed(2)} ج.م</strong> مقابل{' '}
              <strong>{momQ.data.totalPreviousEgp.toFixed(2)} ج.م</strong> ({momQ.data.totalChangePct > 0 ? '+' : ''}
              {momQ.data.totalChangePct}%)
            </span>
          </div>
          {momQ.data.categories.some((c) => c.exceedsAlert) && (
            <span className="text-xs font-bold text-amber-800">
              تنبيه: فئة تجاوزت حد التنبيه ({momQ.data.alertThresholdEgp.toLocaleString()} ج.م)
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <Section title="تسجيل مصروف تشغيلي جديد">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Input label="البيان / العنوان" value={title} onChange={(e) => setTitle(e.target.value)} />
              <Select label="التصنيف" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`expenses.categories.${c}`)}
                  </option>
                ))}
              </Select>
              <Input label="المبلغ (قبل الضريبة)" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <Select label="معاملة ضريبة ق.م" value={vatTreatment} onChange={(e) => setVatTreatment(e.target.value as typeof vatTreatment)}>
                <option value="exempt">معفى (0%)</option>
                <option value="taxable">خاضع قابل للخصم (14%)</option>
                <option value="non_deductible">غير قابل للخصم (يُحمّل على المصروف)</option>
              </Select>
              <Select label="القسم (مركز التكلفة)" value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">عام / الإدارة</option>
                <option value="sewing">الخياطة</option>
                <option value="silk_screen">السلك سكرين</option>
                <option value="dtf">DTF</option>
                <option value="lc">القص والنقش</option>
              </Select>
              <Select label="الخزينة / البنك" value={cashBoxId} onChange={(e) => setCashBoxId(Number(e.target.value))}>
                <option value={0}>تلقائي ({paymentMethod === 'cash' ? 'الخزينة' : 'البنك'})</option>
                {(boxesQ.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
              <Select label="طريقة الدفع" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank')}>
                <option value="cash">نقدي</option>
                <option value="bank">بنكي</option>
              </Select>
              <Input label="التاريخ" type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Button onClick={() => createMut.mutate()} disabled={!title.trim() || !amount}>
                <Plus className="w-4 h-4 ml-1" /> تسجيل وترحيل المصروف
              </Button>
              {analyticsQ.data && (
                <span className="text-sm font-bold text-slate-700">
                  إجمالي مصروفات الشهر: {analyticsQ.data.totalEgp.toFixed(2)} ج.م
                </span>
              )}
            </div>
          </Section>
        </div>

        <Section title="توزيع المصروفات حسب الفئة">
          <div ref={chartRef} className="w-full h-52" />
        </Section>
      </div>

      <Section title="سجل المصروفات التشغيلية">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
          <div className="flex flex-wrap gap-3">
            <Input label="الشهر" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            <Select label="تصفية القسم" value={filterDept} onChange={(e) => setFilterDept(e.target.value)}>
              <option value="">الكل</option>
              <option value="sewing">الخياطة</option>
              <option value="silk_screen">السلك سكرين</option>
              <option value="dtf">DTF</option>
              <option value="lc">القص والنقش</option>
            </Select>
          </div>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void window.api.exportExpensesFile(
                  { month: month || undefined, department: filterDept || undefined },
                  'xlsx'
                )
              }
            >
              <FileSpreadsheet className="w-4 h-4 ml-1" /> تصدير Excel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void window.api.exportExpensesFile(
                  { month: month || undefined, department: filterDept || undefined },
                  'pdf'
                )
              }
            >
              <FileDown className="w-4 h-4 ml-1" /> تصدير PDF
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-slate-600">
                <th className="p-2">التاريخ</th>
                <th className="p-2">البيان</th>
                <th className="p-2">الفئة</th>
                <th className="p-2">القسم</th>
                <th className="p-2">الضريبة</th>
                <th className="p-2">الإجمالي</th>
                <th className="p-2">عكس القيد</th>
              </tr>
            </thead>
            <tbody>
              {(expensesQ.data ?? []).map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="p-2">{r.expenseDate}</td>
                  <td className="p-2">{r.title}</td>
                  <td className="p-2">{t(`expenses.categories.${r.category}`)}</td>
                  <td className="p-2">{r.department || 'عام'}</td>
                  <td className="p-2">{fromMoneyInt(r.vatAmountInt).toFixed(2)} ج.م</td>
                  <td className="p-2 font-bold">{fromMoneyInt(r.amountInt).toFixed(2)} ج.م</td>
                  <td className="p-2">
                    <Button size="sm" variant="ghost" onClick={() => reverseMut.mutate(r.id)} title="عكس المصروف">
                      <RotateCcw className="w-4 h-4 text-rose-600" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section title="المصروفات المتكررة الشهرية">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            <Input label="البيان" value={recTitle} onChange={(e) => setRecTitle(e.target.value)} />
            <Select
              label="التصنيف"
              value={recCategory}
              onChange={(e) => setRecCategory(e.target.value as ExpenseCategory)}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`expenses.categories.${c}`)}
                </option>
              ))}
            </Select>
            <Input label="المبلغ" value={recAmount} onChange={(e) => setRecAmount(e.target.value)} />
            <Select label="القسم" value={recDept} onChange={(e) => setRecDept(e.target.value)}>
              <option value="">عام</option>
              <option value="sewing">الخياطة</option>
              <option value="silk_screen">السلك سكرين</option>
              <option value="dtf">DTF</option>
              <option value="lc">القص والنقش</option>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2 mb-3">
            <Button
              size="sm"
              onClick={() => saveRecurringMut.mutate()}
              disabled={!recTitle.trim() || !recAmount}
            >
              <Plus className="w-4 h-4 ml-1" /> إضافة قاعدة متكررة
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => generateRecurringMut.mutate()}
              disabled={(recurringQ.data ?? []).length === 0}
            >
              <RefreshCw className="w-4 h-4 ml-1" /> توليد مصروفات شهر {month}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b text-slate-600">
                  <th className="p-2">البيان</th>
                  <th className="p-2">الفئة</th>
                  <th className="p-2">المبلغ</th>
                  <th className="p-2">آخر توليد</th>
                </tr>
              </thead>
              <tbody>
                {(recurringQ.data ?? []).map((r) => (
                  <tr key={r.id} className="border-b">
                    <td className="p-2">{r.title}</td>
                    <td className="p-2">{t(`expenses.categories.${r.category}`)}</td>
                    <td className="p-2 font-bold">{fromMoneyInt(r.amountInt).toFixed(2)} ج.م</td>
                    <td className="p-2">{r.lastGeneratedMonth ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="جدول استهلاك المستحقات والمقدمات">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b text-slate-600">
                  <th className="p-2">البند</th>
                  <th className="p-2">الإجمالي</th>
                  <th className="p-2">المستهلك</th>
                  <th className="p-2">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {(accrualsQ.data ?? []).map((a) => (
                  <tr key={a.id} className="border-b">
                    <td className="p-2">{a.name}</td>
                    <td className="p-2">{fromMoneyInt(a.totalAmountInt).toFixed(2)} ج.م</td>
                    <td className="p-2">
                      {a.monthsAmortized} / {a.monthsTotal} شهر
                    </td>
                    <td className="p-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={a.monthsAmortized >= a.monthsTotal}
                        onClick={() => amortizeMut.mutate(a.id)}
                      >
                        <CalendarClock className="w-3 h-3 ml-1" /> إطفاء شهر
                      </Button>
                    </td>
                  </tr>
                ))}
                {(accrualsQ.data ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-3 text-center text-slate-400">
                      لا توجد مستحقات أو مقدمات مسجلة
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>
      </div>
    </div>
  )
}
