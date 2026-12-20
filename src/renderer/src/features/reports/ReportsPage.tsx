import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import type { ColumnDef } from '@tanstack/react-table'
import { BarChart3, Download, FileSpreadsheet } from 'lucide-react'
import { DEPARTMENTS, REPORT_TYPES, type Department, type ReportType } from '@shared/constants'
import type { ReportCellValue, ReportColumn } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { formatMoney, formatPercent, formatQty, localIsoDate } from '@renderer/lib/format'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { TabGroups } from '@renderer/components/ui/TabGroups'
import { useUiPrefsStore } from '@renderer/stores/uiPrefsStore'
import { UnifiedExecutiveTab } from './UnifiedExecutiveTab'
import { ReportsCenterTab } from './ReportsCenterTab'
import { VatReturnTab } from './VatReturnTab'
import { WasteReportTab } from './WasteReportTab'
import type { ExportAction } from '@renderer/components/shared/SectionExportBar'

function todayIso(): string {
  return localIsoDate()
}

function daysAgoIso(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return localIsoDate(d)
}

/** Read a CSS custom-property value from :root */
function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function ReportsPage() {
  const { t } = useTranslation()
  const resolvedTheme = useUiPrefsStore((s) => s.resolvedTheme)
  // 'center' = مركز التقارير، وأي نوع تاني = تقرير تفصيلي
  const [reportType, setReportType] = useState<ReportType | 'center' | 'waste' | 'vat_return'>(
    'center'
  )
  const [from, setFrom] = useState<string>(daysAgoIso(90))
  const [to, setTo] = useState<string>(todayIso())
  const [department, setDepartment] = useState<Department | ''>('')
  const [exportMsg, setExportMsg] = useState<string>('')

  const isCenter = reportType === 'center'
  const isWaste = reportType === 'waste'
  const isVatReturn = reportType === 'vat_return'
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['report', reportType, from, to, department],
    enabled: !isCenter && !isWaste && !isVatReturn,
    queryFn: () =>
      window.api.getReport({
        reportType: reportType as ReportType,
        from,
        to,
        department: department || undefined
      })
  })

  const columns = useMemo<ColumnDef<Record<string, ReportCellValue>, unknown>[]>(() => {
    if (!data) return []
    return data.columns.map((col: ReportColumn) => ({
      id: col.key,
      accessorKey: col.key,
      header: () => t(col.labelKey),
      meta:
        col.type === 'money' || col.type === 'percent' || col.type === 'qty'
          ? { align: 'numeric' }
          : undefined,
      cell: (ctx) => {
        const val = ctx.getValue() as ReportCellValue
        if (val === null || val === undefined) {
          return (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          )
        }
        if (col.type === 'money' && typeof val === 'number') {
          const colorCls =
            col.key === 'profitInt' ? (val < 0 ? 'text-danger' : 'text-primary') : ''
          return <span className={`font-bold tabular-nums ${colorCls}`}>{formatMoney(val)}</span>
        }
        if (col.type === 'percent' && typeof val === 'number') {
          const pctCls =
            val < 0 ? 'text-danger' : val < 150000 ? 'text-warning' : 'text-primary'
          return (
            <span className={`font-bold tabular-nums ${pctCls}`}>{formatPercent(val)}</span>
          )
        }
        if (col.type === 'qty' && typeof val === 'number') {
          return <span className="tabular-nums">{formatQty(val)}</span>
        }
        if (col.key === 'department' && typeof val === 'string') {
          return t(`departments.${val}`)
        }
        return <span className="tabular-nums">{String(val)}</span>
      }
    }))
  }, [data, t])

  const chartRef = useRef<HTMLDivElement | null>(null)
  const showProfitChart =
    !isCenter &&
    (reportType === 'profit_by_department' ||
      reportType === 'profit_by_order' ||
      reportType === 'production_profitability' ||
      reportType === 'top_customers' ||
      reportType === 'monthly_sales') &&
    (data?.rows.length ?? 0) > 0 &&
    !data?.redactedCostFields

  // محور 0..1 من غير أعمدة (كل القيم صفر) بيبان كأن البرنامج بايظ — رسالة بدل المحور
  const hasProfitChartData =
    showProfitChart &&
    (data?.rows ?? []).some((row) => {
      const r = row as Record<string, unknown>
      return [r.revenueInt, r.costInt, r.profitInt].some(
        (v) => typeof v === 'number' && v !== 0
      )
    })

  useEffect(() => {
    if (!hasProfitChartData || !chartRef.current || !data) return

    const primaryColor = cssVar('--primary')
    const textMuted = cssVar('--text-muted')
    const borderColor = cssVar('--border')
    const surfaceColor = cssVar('--surface')
    const textColor = cssVar('--text')

    const chart = echarts.init(chartRef.current)
    const slice = data.rows.slice(0, 12)
    const labels = slice.map((r) => {
      if (reportType === 'profit_by_department' && typeof r.department === 'string') {
        return t(`departments.${r.department}`)
      }
      if (reportType === 'monthly_sales' && typeof r.month === 'string') return r.month
      if (reportType === 'top_customers' && typeof r.customerName === 'string')
        return r.customerName
      return String(r.orderNumber ?? r.customerName ?? '')
    })
    const revenues = slice.map((r) =>
      typeof r.revenueInt === 'number' ? Number(fromMoneyInt(r.revenueInt).toFixed(2)) : 0
    )
    const costs = slice.map((r) =>
      typeof r.costInt === 'number' ? Number(fromMoneyInt(r.costInt).toFixed(2)) : 0
    )
    const profits = slice.map((r) =>
      typeof r.profitInt === 'number' ? Number(fromMoneyInt(r.profitInt).toFixed(2)) : 0
    )

    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: surfaceColor,
        borderColor,
        textStyle: { color: textColor, fontFamily: 'Cairo' }
      },
      legend: {
        data: [t('reports.col.revenue'), t('reports.col.cost'), t('reports.col.profit')],
        textStyle: { color: textMuted, fontFamily: 'Cairo' }
      },
      grid: { left: 48, right: 24, top: 36, bottom: 36 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: textMuted, fontFamily: 'Cairo' }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textMuted, fontFamily: 'Cairo' },
        splitLine: { lineStyle: { color: borderColor, type: 'dashed' } }
      },
      series: [
        {
          name: t('reports.col.revenue'),
          type: 'bar',
          data: revenues,
          itemStyle: { color: primaryColor, borderRadius: [8, 8, 0, 0] }
        },
        {
          name: t('reports.col.cost'),
          type: 'bar',
          data: costs,
          itemStyle: { color: cssVar('--text-subtle'), borderRadius: [8, 8, 0, 0] }
        },
        {
          name: t('reports.col.profit'),
          type: 'bar',
          data: profits,
          itemStyle: { color: cssVar('--success'), borderRadius: [8, 8, 0, 0] }
        }
      ]
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [showProfitChart, data, reportType, t, resolvedTheme])

  const kpiCards = useMemo(() => {
    const totals = data?.totals
    if (!totals) return []
    const cards: Array<{ label: string; value: string; accentClass?: string }> = []
    const addMoney = (key: string, labelKey: string, accentClass?: string) => {
      const val = totals[key]
      if (val === undefined) return
      cards.push({
        label: t(labelKey),
        value:
          val === null
            ? t('dashboard.hiddenByRole')
            : `${formatMoney(Number(val))} ${t('app.currency')}`,
        accentClass: typeof val === 'number' && val < 0 ? 'text-danger' : accentClass
      })
    }
    addMoney('revenueInt', 'reports.col.revenue', 'text-text')
    addMoney('costInt', 'reports.col.cost', 'text-text-muted')
    addMoney('profitInt', 'reports.col.profit', 'text-primary')
    if (totals.marginPctInt !== undefined) {
      const m = totals.marginPctInt
      cards.push({
        label: t('reports.col.marginPct'),
        value: m === null ? t('dashboard.hiddenByRole') : `${formatMoney(Number(m))}%`,
        accentClass: typeof m === 'number' && m < 0 ? 'text-danger' : 'text-warning'
      })
    }
    addMoney('valuationInt', 'reports.col.valuation', 'text-primary')
    addMoney('remainingInt', 'reports.col.remaining', 'text-warning')
    return cards
  }, [data, t])

  async function handleExport(format: 'excel' | 'pdf') {
    setExportMsg('')
    if (isWaste) {
      const wasteRes = await window.api.exportWasteReport(
        { from, to, department: department || undefined },
        format
      )
      if (!wasteRes.canceled && wasteRes.filePath) setExportMsg(wasteRes.filePath)
      return
    }
    if (isVatReturn) return
    const res = await window.api.exportReport({
      reportType: (isCenter ? 'financial_summary' : reportType) as ReportType,
      from,
      to,
      department: department || undefined,
      format
    })
    if (!res.canceled && res.filePath) {
      setExportMsg(res.filePath)
    }
  }

  const reportExportActions: ExportAction[] = [
    {
      key: 'report-excel',
      label: t('export.reportExcel'),
      icon: <FileSpreadsheet size={14} />,
      onClick: () => void handleExport('excel')
    },
    {
      key: 'report-pdf',
      label: t('export.reportPdf'),
      icon: <Download size={14} />,
      onClick: () => void handleExport('pdf')
    }
  ]

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />

      {/* شريط تصدير واحد للشاشة: تصدير التقرير المختار + تصدير الملخص التنفيذي */}
      <UnifiedExecutiveTab reportActions={reportExportActions} />

      <TabGroups
        value={reportType}
        onValueChange={(v) => setReportType(v as ReportType | 'center' | 'waste' | 'vat_return')}
        groups={[
          {
            value: 'group_center',
            label: t('reportsCenter.title'),
            items: [{ value: 'center', label: t('reportsCenter.title') }]
          },
          {
            value: 'group_sales',
            label: t('reportsCenter.groups.sales'),
            items: REPORT_TYPES.filter((rt) =>
              ['top_customers', 'monthly_sales', 'receivables'].includes(rt)
            ).map((rt) => ({ value: rt, label: t(`reports.types.${rt}`) }))
          },
          {
            value: 'group_profit',
            label: t('reportsCenter.groups.profit'),
            items: REPORT_TYPES.filter((rt) =>
              [
                'profit_by_order',
                'profit_by_department',
                'production_profitability',
                'cogs_summary',
                'financial_summary'
              ].includes(rt)
            ).map((rt) => ({ value: rt, label: t(`reports.types.${rt}`) }))
          },
          {
            value: 'group_inventory',
            label: t('reportsCenter.groups.inventory'),
            items: REPORT_TYPES.filter((rt) =>
              [
                'material_consumption',
                'inventory_valuation',
                'stock_by_location',
                'stock_by_owner',
                'custody_reconciliation'
              ].includes(rt)
            ).map((rt) => ({ value: rt, label: t(`reports.types.${rt}`) }))
          },
          {
            value: 'group_tax',
            label: t('vatReturn.title'),
            items: [{ value: 'vat_return', label: t('vatReturn.title') }]
          },
          {
            value: 'group_production',
            label: t('reportsCenter.groups.production'),
            items: [
              ...REPORT_TYPES.filter((rt) => ['productivity', 'piecework'].includes(rt)).map(
                (rt) => ({ value: rt as string, label: t(`reports.types.${rt}`) })
              ),
              { value: 'waste', label: t('wasteReport.title') }
            ]
          }
        ]}
      />

      <div className="sys-card p-4 flex flex-wrap items-end gap-4">
        <Input
          label={t('reports.fromDate')}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Input
          label={t('reports.toDate')}
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <Select
          label={t('reports.departmentFilter')}
          value={department}
          onChange={(e) => setDepartment(e.target.value as Department | '')}
        >
          <option value="">{t('reports.allDepartments')}</option>
          {DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {t(`departments.${d}`)}
            </option>
          ))}
        </Select>
        {exportMsg && (
          <div className="me-auto text-xs text-primary font-semibold truncate max-w-md">
            {exportMsg}
          </div>
        )}
      </div>

      {isWaste ? (
        <WasteReportTab from={from} to={to} department={department} />
      ) : isCenter ? (
        <ReportsCenterTab from={from} to={to} onOpenDetail={(type) => setReportType(type)} />
      ) : isVatReturn ? (
        <VatReturnTab from={from} to={to} />
      ) : (
        <>
      {data?.redactedCostFields && (
        <div className="rounded-lg bg-warning-container text-on-warning-container px-4 py-2.5 text-sm font-medium">
          {t('reports.redactedBanner')}
        </div>
      )}

      {kpiCards.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
          {kpiCards.map((card) => (
            <KpiCard
              key={card.label}
              subtitle={card.label}
              title={card.label}
              value={card.value}
              accentClass={card.accentClass}
            />
          ))}
        </div>
      )}

      {showProfitChart && (
        <div className="sys-card p-4 shadow-sm">
          {hasProfitChartData ? (
            <div ref={chartRef} className="w-full h-64" />
          ) : (
            <div className="h-64 flex items-center justify-center text-[13px] text-text-subtle">
              {t('reports.noChartData')}
            </div>
          )}
        </div>
      )}

      <Section
        icon={<Icon icon={BarChart3} size={15} />}
        title={t('reports.title')}
        hint={t('reports.subtitle')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable
          data={data?.rows ?? []}
          columns={columns}
          loading={isLoading}
          error={isError ? (error instanceof Error ? error.message : t('common.loadError')) : null}
          onRetry={() => void refetch()}
        />
      </Section>
        </>
      )}
    </div>
  )
}
