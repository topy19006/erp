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
import { localIsoDate } from '@renderer/lib/format'

export function ExpensesPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const today = localIsoDate()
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
    const css = (name: string, fallback: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
    chart.setOption({
      color: [
        css('--primary', '#0b7a57'),
        css('--chart-muted-strong', '#9ca3af'),
        css('--warning', '#b45309'),
        css('--danger', '#dc2626')
      ],
      tooltip: {
        trigger: 'item',
        backgroundColor: css('--surface', '#ffffff'),
        borderColor: css('--border', '#e5e7eb'),
        textStyle: { color: css('--text', '#0f172a'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      legend: {
        textStyle: { color: css('--text-muted', '#6b7280'), fontSize: 11 },
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8
      },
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
      pushToast('success', t('expenses.savedOk'))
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
    mutationFn: (id: number) => window.api.reverseExpenseV2(id, t('expenses.reverseReason')),
    onSuccess: () => {
      pushToast('success', t('expenses.reversedOk'))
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
      pushToast('success', t('expenses.recurringSaved'))
      setRecTitle('')
      setRecAmount('')
      void qc.invalidateQueries({ queryKey: ['expenses-recurring'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const generateRecurringMut = useMutation({
    mutationFn: () => window.api.generateMonthlyRecurringExpenses(month),
    onSuccess: (res) => {
      pushToast('success', t('expenses.recurringGenerated', { count: res.generatedCount, month }))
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
      pushToast('success', t('expenses.accrualPosted'))
      void qc.invalidateQueries({ queryKey: ['expenses-accruals'] })
      void qc.invalidateQueries({ queryKey: ['expenses-v2'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('expenses.pageTitle')}
        subtitle={t('expenses.pageSubtitle')}
      />

      {momQ.data && (
        <div
          className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-sm ${
            momQ.data.categories.some((c) => c.exceedsAlert)
              ? 'sys-notice sys-notice-warn'
              : 'bg-surface-subtle border-border text-text'
          }`}
        >
          <div className="flex items-center gap-2">
            {momQ.data.categories.some((c) => c.exceedsAlert) && (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>
              {t('expenses.monthComparison', { month: momQ.data.month, prev: momQ.data.prevMonth })}{' '}
              <strong>{momQ.data.totalCurrentEgp.toFixed(2)} {t('common.currencyEgp')}</strong> {t('expenses.versus')}{' '}
              <strong>{momQ.data.totalPreviousEgp.toFixed(2)} {t('common.currencyEgp')}</strong> ({momQ.data.totalChangePct > 0 ? '+' : ''}
              {momQ.data.totalChangePct}%)
            </span>
          </div>
          {momQ.data.categories.some((c) => c.exceedsAlert) && (
            <span className="text-xs font-bold text-amber-800">
              {t('expenses.thresholdAlert', { amount: momQ.data.alertThresholdEgp.toLocaleString() })}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <Section title={t('expenses.newExpenseTitle')}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Input label={t('expenses.titleLabel')} value={title} onChange={(e) => setTitle(e.target.value)} />
              <Select label={t('expenses.categoryLabel')} value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`expenses.categories.${c}`)}
                  </option>
                ))}
              </Select>
              <Input label={t('expenses.amountBeforeVat')} value={amount} onChange={(e) => setAmount(e.target.value)} />
              <Select label={t('expenses.vatTreatment')} value={vatTreatment} onChange={(e) => setVatTreatment(e.target.value as typeof vatTreatment)}>
                <option value="exempt">{t('expenses.vatExempt')}</option>
                <option value="taxable">{t('expenses.vatTaxable')}</option>
                <option value="non_deductible">{t('expenses.vatNonDeductible')}</option>
              </Select>
              <Select label={t('expenses.departmentLabel')} value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">{t('expenses.deptGeneral')}</option>
                <option value="sewing">{t('expenses.deptSewing')}</option>
                <option value="silk_screen">{t('expenses.deptSilk')}</option>
                <option value="dtf">DTF</option>
                <option value="lc">{t('expenses.deptLc')}</option>
              </Select>
              <Select label={t('expenses.cashBoxLabel')} value={cashBoxId} onChange={(e) => setCashBoxId(Number(e.target.value))}>
                <option value={0}>{t('expenses.cashBoxAuto', { method: paymentMethod === 'cash' ? t('expenses.cashBoxName') : t('expenses.bankName') })}</option>
                {(boxesQ.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
              <Select label={t('expenses.paymentMethod')} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank')}>
                <option value="cash">{t('expenses.payCash')}</option>
                <option value="bank">{t('expenses.payBank')}</option>
              </Select>
              <Input label={t('expenses.dateLabel')} type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Button onClick={() => createMut.mutate()} disabled={!title.trim() || !amount}>
                <Plus className="w-4 h-4 ml-1" />{t('expenses.recordBtn')}
              </Button>
              {analyticsQ.data && (
                <span className="text-sm font-bold text-text">
                  {t('expenses.monthTotal')} {analyticsQ.data.totalEgp.toFixed(2)} {t('common.currencyEgp')}
                </span>
              )}
            </div>
          </Section>
        </div>

        <Section title={t('expenses.byCategoryTitle')}>
          {(analyticsQ.data?.byCategory ?? []).length === 0 ? (
            <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-border text-[13px] text-text-muted">
              {t('common.noData')}
            </div>
          ) : (
            <div ref={chartRef} className="w-full h-52" />
          )}
        </Section>
      </div>

      <Section title={t('expenses.logTitle')}>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
          <div className="flex flex-wrap gap-3">
            <Input label={t('expenses.monthLabel')} type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            <Select label={t('expenses.filterDept')} value={filterDept} onChange={(e) => setFilterDept(e.target.value)}>
              <option value="">{t('expenses.filterAll')}</option>
              <option value="sewing">{t('expenses.deptSewing')}</option>
              <option value="silk_screen">{t('expenses.deptSilk')}</option>
              <option value="dtf">DTF</option>
              <option value="lc">{t('expenses.deptLc')}</option>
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
              <FileSpreadsheet className="w-4 h-4 ml-1" />{t('expenses.exportExcel')}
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
              <FileDown className="w-4 h-4 ml-1" />{t('expenses.exportPdf')}
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('expenses.dateLabel')}</th>
                <th className="p-2">{t('expenses.colTitle')}</th>
                <th className="p-2">{t('expenses.colCategory')}</th>
                <th className="p-2">{t('expenses.colDepartment')}</th>
                <th className="p-2">{t('expenses.colVat')}</th>
                <th className="p-2">{t('expenses.colTotal')}</th>
                <th className="p-2">{t('expenses.colReverse')}</th>
              </tr>
            </thead>
            <tbody>
              {(expensesQ.data ?? []).length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-[13px] text-text-muted">
                    {t('common.noData')}
                  </td>
                </tr>
              )}
              {(expensesQ.data ?? []).map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="p-2">{r.expenseDate}</td>
                  <td className="p-2">{r.title}</td>
                  <td className="p-2">{t(`expenses.categories.${r.category}`)}</td>
                  <td className="p-2">{r.department || t('expenses.deptGeneralShort')}</td>
                  <td className="p-2">{fromMoneyInt(r.vatAmountInt).toFixed(2)} {t('common.currencyEgp')}</td>
                  <td className="p-2 font-bold">{fromMoneyInt(r.amountInt).toFixed(2)} {t('common.currencyEgp')}</td>
                  <td className="p-2">
                    <Button size="sm" variant="ghost" onClick={() => reverseMut.mutate(r.id)} title={t('expenses.reverseTitle')}>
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
        <Section title={t('expenses.recurringTitle')}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            <Input label={t('expenses.colTitle')} value={recTitle} onChange={(e) => setRecTitle(e.target.value)} />
            <Select
              label={t('expenses.categoryLabel')}
              value={recCategory}
              onChange={(e) => setRecCategory(e.target.value as ExpenseCategory)}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`expenses.categories.${c}`)}
                </option>
              ))}
            </Select>
            <Input label={t('expenses.colAmount')} value={recAmount} onChange={(e) => setRecAmount(e.target.value)} />
            <Select label={t('expenses.colDepartment')} value={recDept} onChange={(e) => setRecDept(e.target.value)}>
              <option value="">{t('expenses.deptGeneralShort')}</option>
              <option value="sewing">{t('expenses.deptSewing')}</option>
              <option value="silk_screen">{t('expenses.deptSilk')}</option>
              <option value="dtf">DTF</option>
              <option value="lc">{t('expenses.deptLc')}</option>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2 mb-3">
            <Button
              size="sm"
              onClick={() => saveRecurringMut.mutate()}
              disabled={!recTitle.trim() || !recAmount}
            >
              <Plus className="w-4 h-4 ml-1" />{t('expenses.addRecurring')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => generateRecurringMut.mutate()}
              disabled={(recurringQ.data ?? []).length === 0}
            >
              <RefreshCw className="w-4 h-4 ml-1" /> {t('expenses.generateMonth', { month })}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b text-text-muted">
                  <th className="p-2">{t('expenses.colTitle')}</th>
                  <th className="p-2">{t('expenses.colCategory')}</th>
                  <th className="p-2">{t('expenses.colAmount')}</th>
                  <th className="p-2">{t('expenses.colLastGenerated')}</th>
                </tr>
              </thead>
              <tbody>
                {(recurringQ.data ?? []).map((r) => (
                  <tr key={r.id} className="border-b">
                    <td className="p-2">{r.title}</td>
                    <td className="p-2">{t(`expenses.categories.${r.category}`)}</td>
                    <td className="p-2 font-bold">{fromMoneyInt(r.amountInt).toFixed(2)} {t('common.currencyEgp')}</td>
                    <td className="p-2">{r.lastGeneratedMonth ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title={t('expenses.accrualsTitle')}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b text-text-muted">
                  <th className="p-2">{t('expenses.colItem')}</th>
                  <th className="p-2">{t('expenses.colTotal')}</th>
                  <th className="p-2">{t('expenses.colConsumed')}</th>
                  <th className="p-2">{t('expenses.colAction')}</th>
                </tr>
              </thead>
              <tbody>
                {(accrualsQ.data ?? []).map((a) => (
                  <tr key={a.id} className="border-b">
                    <td className="p-2">{a.name}</td>
                    <td className="p-2">{fromMoneyInt(a.totalAmountInt).toFixed(2)} {t('common.currencyEgp')}</td>
                    <td className="p-2">
                      <span dir="ltr">{a.monthsAmortized} / {a.monthsTotal}</span> {t('expenses.monthsUnit')}
                    </td>
                    <td className="p-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={a.monthsAmortized >= a.monthsTotal}
                        onClick={() => amortizeMut.mutate(a.id)}
                      >
                        <CalendarClock className="w-3 h-3 ml-1" />{t('expenses.amortizeMonth')}
                      </Button>
                    </td>
                  </tr>
                ))}
                {(accrualsQ.data ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-3 text-center text-text-subtle">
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
