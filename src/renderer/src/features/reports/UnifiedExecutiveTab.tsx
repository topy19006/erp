import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import { FileDown, FileSpreadsheet, Layers } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import {
  SectionExportBar,
  type ExportAction
} from '@renderer/components/shared/SectionExportBar'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'
import { localIsoDate } from '@renderer/lib/format'
import { statusLabel } from '@renderer/lib/status'

const DEPT_LABELS: Record<string, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'طباعة DTF',
  sewing_own: 'خياطة خاصة',
  sewing_cmt: 'خياطة CMT',
  lc: 'قص ونقش'
}

function cssVar(name: string, fallback = '#0b7a57') {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

export function UnifiedExecutiveTab({ reportActions }: { reportActions?: ExportAction[] } = {}) {
  const { t } = useTranslation()
  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [department, setDepartment] = useState('')
  const [includeElim, setIncludeElim] = useState(true)
  const [drillDept, setDrillDept] = useState<string | null>(null)

  const repQ = useQuery({
    queryKey: ['unified-exec-report', fromDate, toDate, department, includeElim],
    queryFn: () =>
      window.api.getUnifiedExecutiveReport({
        fromDate,
        toDate,
        department: department || undefined,
        includeElimination: includeElim
      })
  })

  const drillQ = useQuery({
    queryKey: ['unified-dept-drilldown', drillDept, fromDate, toDate],
    enabled: Boolean(drillDept),
    queryFn: () =>
      window.api.getDepartmentOrdersDrilldown({
        department: drillDept!,
        fromDate,
        toDate
      })
  })

  const chartRef = useRef<HTMLDivElement | null>(null)
  const trendChartRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = chartRef.current
    const depts = repQ.data?.departments ?? []
    if (!el || depts.length === 0) return
    const chart = echarts.init(el)
    const primary = cssVar('--primary')
    const textMuted = cssVar('--text-muted', '#6b7280')
    const border = cssVar('--border', '#e5e7eb')
    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: cssVar('--surface', '#ffffff'),
        borderColor: border,
        textStyle: { color: cssVar('--text', '#0f172a'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      grid: { left: 62, right: 16, top: 20, bottom: 28 },
      xAxis: {
        type: 'category',
        data: depts.map((d) => DEPT_LABELS[d.department] ?? d.department),
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        axisLine: { lineStyle: { color: border } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        splitLine: { lineStyle: { color: border, type: 'dashed' } }
      },
      series: [
        {
          name: 'الإيراد',
          type: 'bar',
          data: depts.map((d) => d.revenueEgp),
          itemStyle: { color: primary, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 38
        },
        {
          name: 'الربح',
          type: 'bar',
          data: depts.map((d) => d.profitEgp ?? 0),
          itemStyle: { color: cssVar('--chart-muted-strong', '#9ca3af'), borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 38
        }
      ]
    })
    return () => chart.dispose()
  }, [repQ.data])

  useEffect(() => {
    const el = trendChartRef.current
    const trend = repQ.data?.monthlyTrend ?? []
    if (!el || trend.length === 0) return
    const chart = echarts.init(el)
    const primary = cssVar('--primary')
    const textMuted = cssVar('--text-muted', '#6b7280')
    const border = cssVar('--border', '#e5e7eb')
    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: cssVar('--surface', '#ffffff'),
        borderColor: border,
        textStyle: { color: cssVar('--text', '#0f172a'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      legend: {
        data: ['الإيراد', 'المصروفات', 'الصافي'],
        textStyle: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        icon: 'roundRect',
        itemWidth: 10,
        itemHeight: 10
      },
      grid: { left: 62, right: 16, top: 34, bottom: 28 },
      xAxis: {
        type: 'category',
        data: trend.map((m) => m.month),
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        axisLine: { lineStyle: { color: border } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textMuted, fontSize: 11, fontFamily: 'IBM Plex Sans Arabic' },
        splitLine: { lineStyle: { color: border, type: 'dashed' } }
      },
      series: [
        {
          name: 'الإيراد',
          type: 'bar',
          data: trend.map((m) => m.revenueEgp),
          itemStyle: { color: primary, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 34
        },
        {
          name: 'المصروفات',
          type: 'bar',
          data: trend.map((m) => m.expensesEgp),
          itemStyle: { color: cssVar('--chart-muted-strong', '#9ca3af'), borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 34
        },
        {
          name: 'الصافي',
          type: 'line',
          data: trend.map((m) => m.netEgp ?? 0),
          smooth: true,
          symbolSize: 5,
          lineStyle: { color: primary, width: 2 },
          itemStyle: { color: primary }
        }
      ]
    })
    return () => chart.dispose()
  }, [repQ.data])

  const rep = repQ.data
  // الرسم بمحور 0..1 من غير أعمدة بيبان كأن البرنامج بايظ — بنعرض رسالة بدل المحور
  const hasDeptData = (rep?.departments ?? []).some(
    (d) => d.revenueEgp !== 0 || d.profitEgp !== 0
  )
  const hasTrendData = (rep?.monthlyTrend ?? []).some(
    (m) => m.revenueEgp !== 0 || m.expensesEgp !== 0 || (m.netEgp ?? 0) !== 0
  )

  return (
    <Section
      icon={<Icon icon={Layers} size={15} />}
      title={t('reports.execTitle')}
      hint={t('reports.execHint')}
      bodyClassName="flex flex-col gap-4"
      actions={<SectionExportBar actions={[
              ...(reportActions ?? []),
              {
                key: 'excel',
                label: t('export.summaryExcel'),
                icon: <FileSpreadsheet size={14} />,
                onClick: () =>
                  void window.api.exportUnifiedReport(
                    {
                      fromDate,
                      toDate,
                      department: department || undefined,
                      includeElimination: includeElim
                    },
                    'xlsx'
                  )
              },
              {
                key: 'pdf',
                label: t('export.summaryPdf'),
                icon: <FileDown size={14} />,
                onClick: () =>
                  void window.api.exportUnifiedReport(
                    {
                      fromDate,
                      toDate,
                      department: department || undefined,
                      includeElimination: includeElim
                    },
                    'pdf'
                  )
              },
              {
                key: 'word',
                label: t('export.summaryWord'),
                icon: <FileDown size={14} />,
                onClick: () =>
                  void window.api.exportUnifiedReport(
                    {
                      fromDate,
                      toDate,
                      department: department || undefined,
                      includeElimination: includeElim
                    },
                    'word'
                  )
              },
              {
                key: 'pack',
                label: t('export.execPack'),
                icon: <Layers size={14} />,
                primary: true,
                onClick: () =>
                  void window.api.exportExecutiveExcelPack({
                    fromDate,
                    toDate,
                    department: department || undefined,
                    includeElimination: includeElim
                  })
              }
            ]} />}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Input label={t('reports.execFrom')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        <Input label={t('reports.execTo')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        <Select label={t('reports.execDepartment')} value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="">{t('reports.execAllDepartments')}</option>
          <option value="sewing">{t('departments.sewing_own')}</option>
          <option value="silkscreen">{t('departments.silk_screen')}</option>
          <option value="dtf">{t('departments.dtf')}</option>
          <option value="lc">{t('departments.lc')}</option>
        </Select>
        <label className="flex items-center gap-2 text-[13px] pb-2 text-text-muted">
          <input
            type="checkbox"
            checked={includeElim}
            onChange={(e) => setIncludeElim(e.target.checked)}
            className="w-4 h-4 rounded accent-primary"
          />
          {t('reports.execIncludeElimination')}
        </label>
      </div>

      {rep && rep.incomeStatement && rep.incomeStatement.unpostedInvoicesCount > 0 && (
        <div className="rounded-[var(--radius-control)] border border-warning/40 bg-warning-container px-3 py-2 text-[12px] text-on-warning-container">
          فواتير صادرة من غير قيد محاسبي: {rep.incomeStatement.unpostedInvoicesCount} بقيمة{' '}
          {rep.incomeStatement.unpostedInvoicesTotalEgp.toFixed(2)} ج.م — مش محسوبة في صافي الدخل
          الدفتري لحد ما تترحّل.
        </div>
      )}

      {rep && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              title="صافي الدخل (الأستاذ)"
              subtitle={`نمو الإيراد: ${rep.popComparison.revenueChangePct > 0 ? '+' : ''}${rep.popComparison.revenueChangePct}%`}
              value={rep.incomeStatement ? rep.incomeStatement.netIncomeEgp.toFixed(2) : '—'}
              unit="ج.م"
              accentClass="text-primary"
            />
            <KpiCard
              title="إجمالي المصروفات"
              subtitle={`تغير المصروفات: ${rep.popComparison.expensesChangePct > 0 ? '+' : ''}${rep.popComparison.expensesChangePct}%`}
              value={rep.expenses.totalEgp.toFixed(2)}
              unit="ج.م"
            />
            <KpiCard
              title="تقييم المخزون المملوك"
              subtitle="قيمة المخزون الحالية"
              value={
                rep.inventoryWidgets.valuationTotalEgp == null
                  ? '—'
                  : rep.inventoryWidgets.valuationTotalEgp
              }
              unit="ج.م"
            />
            <KpiCard
              title="ذمم العملاء"
              subtitle="المستحق على العملاء"
              value={rep.totalReceivablesEgp == null ? '—' : rep.totalReceivablesEgp.toFixed(2)}
              unit="ج.م"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="sys-card p-[var(--card-p)] flex flex-col gap-1">
              <h2 className="text-[16px] font-semibold text-text">الإيراد والربح حسب القسم</h2>
              <p className="text-[12px] text-text-subtle">مقارنة مباشرة بين إيراد كل قسم وربحه</p>
              <div className="relative">
                {hasDeptData ? (
                  <div ref={chartRef} className="w-full h-64" />
                ) : (
                  <div className="h-64 flex items-center justify-center text-[13px] text-text-subtle">
                    {t('reports.noChartData')}
                  </div>
                )}
              </div>
            </div>
            <div className="sys-card p-[var(--card-p)] flex flex-col gap-1">
              <h2 className="text-[16px] font-semibold text-text">الاتجاه الشهري</h2>
              <p className="text-[12px] text-text-subtle">الإيراد والمصروفات والصافي على مدى الأشهر</p>
              <div className="relative">
                {hasTrendData ? (
                  <div ref={trendChartRef} className="w-full h-64" />
                ) : (
                  <div className="h-64 flex items-center justify-center text-[13px] text-text-subtle">
                    {t('reports.noChartData')}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="sys-card overflow-hidden">
            <div className="px-4 pt-4 pb-2">
              <h2 className="text-[16px] font-semibold text-text">أداء الأقسام</h2>
              <p className="text-[12px] text-text-subtle">اضغط على قسم لعرض أوامره</p>
            </div>
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="h-9 text-[12px] text-text-subtle border-b border-border">
                  <th className="px-4 font-medium">القسم</th>
                  <th className="px-4 font-medium">عدد الأوامر</th>
                  <th className="px-4 font-medium">الإيراد (ج.م)</th>
                  <th className="px-4 font-medium">التكلفة المقدّرة</th>
                  <th className="px-4 font-medium">التكلفة الفعلية</th>
                  <th className="px-4 font-medium">الربح</th>
                </tr>
              </thead>
              <tbody className="text-[13px] tabular-nums">
                {rep.departments.map((d) => (
                  <tr
                    key={d.department}
                    className="h-[var(--row-h)] border-b border-border hover:bg-surface-subtle cursor-pointer"
                    onClick={() => setDrillDept(d.department)}
                    title="اضغط لعرض تفاصيل أوامر القسم"
                  >
                    <td className="px-4 font-semibold text-primary">
                      {t(`departments.${d.department}`, { defaultValue: d.department })}
                    </td>
                    <td className="px-4">{d.orderCount}</td>
                    <td className="px-4">{d.revenueEgp.toFixed(2)}</td>
                    <td className="px-4">{d.estCostEgp === null ? '—' : d.estCostEgp.toFixed(2)}</td>
                    <td className="px-4">{d.actCostEgp === null ? '—' : d.actCostEgp.toFixed(2)}</td>
                    <td className="px-4 font-bold">{d.profitEgp === null ? '—' : d.profitEgp.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {drillDept && (
            <div className="sys-card p-[var(--card-p)] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <strong className="text-[14px]">تفاصيل أوامر قسم: {drillDept}</strong>
                <Button size="sm" variant="ghost" onClick={() => setDrillDept(null)}>
                  إغلاق
                </Button>
              </div>
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="h-9 text-[12px] text-text-subtle border-b border-border">
                    <th className="px-3 font-medium">رقم الأمر</th>
                    <th className="px-3 font-medium">العميل</th>
                    <th className="px-3 font-medium">الحالة</th>
                    <th className="px-3 font-medium">الكمية</th>
                    <th className="px-3 font-medium">سعر البيع</th>
                    <th className="px-3 font-medium">الربح</th>
                  </tr>
                </thead>
                <tbody className="text-[13px] tabular-nums">
                  {(drillQ.data ?? []).map((o) => (
                    <tr key={o.id} className="h-[var(--row-h)] border-b border-border">
                      <td className="px-3 font-mono">{o.orderNumber}</td>
                      <td className="px-3">{o.customerName}</td>
                      <td className="px-3">{statusLabel(t, o.status)}</td>
                      <td className="px-3">{o.qty}</td>
                      <td className="px-3">{o.sellingPriceEgp.toFixed(2)}</td>
                      <td className="px-3 font-bold">{o.profitEgp === null ? '—' : o.profitEgp.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Section>
  )
}
