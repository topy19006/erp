import { useEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Boxes,
  Factory,
  RefreshCw,
  Scissors,
  TrendingUp,
  Wallet
} from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import type { LatestOrderRow } from '@shared/contracts'
import { formatMoney as formatMoneyRaw } from '@shared/money'
import { formatDate, formatMoney, formatQty } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { DataTable } from '@renderer/components/ui/DataTable'
import {
  EmptyState,
  ErrorState,
  KpiCard,
  type KpiTrend,
  PageSkeleton,
  StatusBadge
} from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useUiPrefsStore } from '@renderer/stores/uiPrefsStore'

function orderStatusTone(status: string) {
  if (status === 'delivered' || status === 'completed') return 'success' as const
  if (status === 'in_progress') return 'warning' as const
  if (status === 'cancelled') return 'danger' as const
  return 'info' as const
}

/** Read a CSS custom-property value from :root */
function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function DashboardPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const resolvedTheme = useUiPrefsStore((s) => s.resolvedTheme)
  const barChartRef = useRef<HTMLDivElement | null>(null)
  const donutChartRef = useRef<HTMLDivElement | null>(null)

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => window.api.getDashboard(6)
  })

  const columns = useMemo<ColumnDef<LatestOrderRow, unknown>[]>(
    () => [
      {
        accessorKey: 'orderNumber',
        header: () => t('dashboard.colOrderNumber'),
        cell: ({ getValue }) => (
          <span className="font-bold text-primary">{getValue() as string}</span>
        )
      },
      {
        accessorKey: 'customerName',
        header: () => t('dashboard.colCustomer'),
        cell: ({ getValue }) => (
          <span className="font-semibold text-text">{getValue() as string}</span>
        )
      },
      {
        accessorKey: 'department',
        header: () => t('dashboard.colDepartment'),
        cell: ({ getValue }) => t(`departments.${getValue() as string}`)
      },
      {
        accessorKey: 'status',
        header: () => t('dashboard.colStatus'),
        cell: ({ getValue }) => {
          const s = getValue() as string
          return <StatusBadge tone={orderStatusTone(s)}>{t(`orderStatus.${s}`)}</StatusBadge>
        }
      },
      {
        accessorKey: 'totalAmountInt',
        header: () => t('dashboard.colTotal'),
        meta: { align: 'numeric' },
        cell: ({ getValue }) => (
          <span className="tabular-nums font-bold">
            {formatMoney(getValue() as number)} {t('app.currency')}
          </span>
        )
      },
      {
        accessorKey: 'profitInt',
        header: () => t('dashboard.colProfit'),
        meta: { align: 'numeric' },
        cell: ({ getValue }) => {
          const v = getValue() as number | null
          if (v === null)
            return <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          return (
            <span className={`tabular-nums font-bold ${v < 0 ? 'text-danger' : 'text-success'}`}>
              {formatMoney(v)} {t('app.currency')}
            </span>
          )
        }
      },
      {
        accessorKey: 'createdAt',
        header: () => t('dashboard.colDate'),
        cell: ({ getValue }) => (
          <span className="text-text-muted tabular-nums">{formatDate(getValue() as string)}</span>
        )
      }
    ],
    [t]
  )

  const salesTrend = useMemo<KpiTrend | undefined>(() => {
    const pts = data?.monthlySales ?? []
    if (pts.length < 2) return undefined
    const curr = pts[pts.length - 1]
    const prev = pts[pts.length - 2]
    if (!curr || !prev || prev.salesInt <= 0) return undefined
    const pct = Math.round(((curr.salesInt - prev.salesInt) / prev.salesInt) * 100)
    return {
      value: `${pct > 0 ? '+' : ''}${pct}%`,
      direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'neutral',
      label: t('dashboard.trendVsLastMonth')
    }
  }, [data?.monthlySales, t])

  // ── Bar chart: monthly sales ────────────────────────────────────────────────
  useEffect(() => {
    if (!data || !barChartRef.current) return

    const textColor = cssVar('--text-muted')
    const splitColor = cssVar('--border')
    const primaryColor = cssVar('--primary')

    const chart = echarts.init(barChartRef.current)
    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: cssVar('--surface'),
        borderColor: cssVar('--border'),
        textStyle: { color: cssVar('--text'), fontFamily: 'Cairo' }
      },
      grid: { left: 56, right: 20, top: 24, bottom: 28 },
      xAxis: {
        type: 'category',
        data: data.monthlySales.map((m) => m.month),
        axisLabel: { fontFamily: 'Cairo', color: textColor, fontSize: 12 },
        axisLine: { lineStyle: { color: splitColor } },
        axisTick: { lineStyle: { color: splitColor } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontFamily: 'Cairo', color: textColor, fontSize: 12 },
        splitLine: { lineStyle: { type: 'dashed', color: splitColor } }
      },
      series: [
        {
          type: 'bar',
          data: data.monthlySales.map((m) => Number(formatMoneyRaw(m.salesInt))),
          itemStyle: {
            borderRadius: [10, 10, 0, 0],
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: primaryColor },
              { offset: 1, color: cssVar('--info') }
            ])
          },
          barMaxWidth: 36
        }
      ]
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [data, resolvedTheme])

  // ── Donut chart: orders by department ──────────────────────────────────────
  useEffect(() => {
    if (!data || !donutChartRef.current) return

    const palette = ['--primary', '--success', '--warning', '--text-muted'].map((v) => cssVar(v))

    const chart = echarts.init(donutChartRef.current)
    chart.setOption({
      tooltip: {
        trigger: 'item',
        backgroundColor: cssVar('--surface'),
        borderColor: cssVar('--border'),
        textStyle: { color: cssVar('--text'), fontFamily: 'Cairo' }
      },
      legend: {
        bottom: 0,
        textStyle: { fontFamily: 'Cairo', color: cssVar('--text'), fontSize: 12 }
      },
      color: palette,
      series: [
        {
          type: 'pie',
          radius: ['52%', '76%'],
          center: ['50%', '44%'],
          itemStyle: {
            borderRadius: 6,
            borderColor: cssVar('--surface'),
            borderWidth: 2
          },
          label: { show: false },
          data: data.ordersByDepartment.map((d) => ({
            name: t(`departments.${d.department}`),
            value: d.count
          }))
        }
      ]
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [data, t, resolvedTheme])

  if (isLoading) {
    return <PageSkeleton rows={6} />
  }

  if (isError || !data) {
    return (
      <ErrorState
        description={error instanceof Error ? error.message : undefined}
        onRetry={() => void refetch()}
      />
    )
  }

  const lowStockTrend: KpiTrend = {
    value:
      data.kpis.lowStockCount > 0
        ? t('dashboard.needsReorderTrend')
        : t('dashboard.allOkTrend'),
    direction: data.kpis.lowStockCount > 0 ? 'down' : 'up'
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('dashboard.welcome')}
        subtitle={t('dashboard.subWelcome')}
        actions={
          <>
            <span className="text-xs font-semibold bg-surface border border-border px-3 py-1.5 rounded-lg text-text-muted tabular-nums">
              {t('dashboard.querySpeed', { ms: data.queryDurationMs })}
            </span>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <Icon icon={RefreshCw} size={14} className={isFetching ? 'animate-spin' : ''} />
              <span>{t('app.refresh')}</span>
            </Button>
          </>
        }
      />

      {/* Banking Hero Balance & Quick Actions Card */}
      <div className="banking-hero rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative overflow-hidden">
        <div className="flex flex-col gap-2 min-w-0">
          <div className="flex items-center gap-2 text-xs text-white/75 font-semibold">
            <span>{t('dashboard.monthlySales')}</span>
            <span className="text-white/40">•</span>
            <span>{t('dashboard.monthlySalesSub')}</span>
          </div>
          <div className="flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl sm:text-3xl font-bold tracking-tight">
              {formatMoney(data.kpis.monthlySalesInt)}
            </span>
            <span className="text-sm font-semibold text-white/80">{t('app.currency')}</span>
          </div>
          {salesTrend && (
            <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-md text-xs font-semibold">
              <Icon icon={TrendingUp} size={13} />
              <span>{salesTrend.value}</span>
              {salesTrend.label && <span className="text-white/75 font-normal">{salesTrend.label}</span>}
            </div>
          )}
        </div>

        {/* FinTech Quick Action Pills */}
        <div className="flex flex-wrap items-center gap-3">
          {[
            { path: '/sewing', label: t('nav.sewing'), icon: Scissors },
            { path: '/orders', label: t('nav.orders'), icon: Factory },
            { path: '/inventory', label: t('nav.inventory'), icon: Boxes },
            { path: '/accounting', label: t('nav.accounting'), icon: BookOpen },
            { path: '/reports', label: t('nav.reports'), icon: BarChart3 }
          ].map((act) => (
            <button
              key={act.path}
              type="button"
              onClick={() => navigate(act.path)}
              className="group flex flex-col items-center gap-1.5 min-w-[68px] transition-transform duration-fast ease-spring active:scale-95"
            >
              <span className="w-11 h-11 rounded-2xl bg-white/15 group-hover:bg-white/25 backdrop-blur-md border border-white/20 flex items-center justify-center transition-colors">
                <Icon icon={act.icon} size={18} />
              </span>
              <span className="text-xs font-semibold text-white/90 group-hover:text-white truncate max-w-[80px]">
                {act.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* KPI row with trends */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          subtitle={t('dashboard.openOrdersSub')}
          title={t('dashboard.openOrders')}
          value={data.kpis.openOrdersCount.toLocaleString('en-US')}
          unit={t('dashboard.ordersUnit')}
          icon={<Icon icon={Factory} size={18} />}
          trend={{
            value: String(data.ordersByDepartment.length),
            direction: 'neutral',
            label: t('dashboard.colDepartment')
          }}
        />
        <KpiCard
          subtitle={t('dashboard.monthlySalesSub')}
          title={t('dashboard.monthlySales')}
          value={formatMoney(data.kpis.monthlySalesInt)}
          unit={t('app.currency')}
          accentClass="text-primary"
          icon={<Icon icon={TrendingUp} size={18} />}
          trend={salesTrend}
        />
        <KpiCard
          subtitle={t('dashboard.lowStockSub')}
          title={t('dashboard.lowStock')}
          value={data.kpis.lowStockCount.toLocaleString('en-US')}
          unit={t('dashboard.criticalItemsUnit')}
          accentClass={data.kpis.lowStockCount > 0 ? 'text-danger' : 'text-success'}
          icon={<Icon icon={AlertTriangle} size={18} />}
          trend={lowStockTrend}
        />
        <KpiCard
          subtitle={t('dashboard.receivablesSub')}
          title={t('dashboard.receivables')}
          value={formatMoney(data.kpis.customerReceivablesInt)}
          unit={t('app.currency')}
          accentClass="text-warning"
          icon={<Icon icon={Wallet} size={18} />}
          trend={{
            value: String(data.latestOrders.length),
            direction: 'neutral',
            label: t('dashboard.latestOrdersTitle')
          }}
        />
      </div>

      {/* Low-stock alerts strip */}
      {data.lowStockAlerts.length > 0 && (
        <div className="rounded-2xl bg-danger-container p-4 flex flex-col gap-3 border border-danger/30 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-bold text-on-danger-container">
            <Icon icon={AlertTriangle} size={15} />
            <span>
              {t('dashboard.lowStockAlertTitle')} ({data.lowStockAlerts.length})
            </span>
          </div>
          <div className="flex flex-wrap gap-2 text-sm text-on-danger-container tabular-nums">
            {data.lowStockAlerts.map((item) => (
              <span
                key={item.id}
                className="bg-surface px-3 py-1 rounded-lg border border-danger/25 text-text"
              >
                {item.name}:{' '}
                <strong className="text-danger">{formatQty(item.currentQtyInt)}</strong> /{' '}
                {formatQty(item.minQtyInt)} {item.unit}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Charts grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-surface rounded-2xl border border-border p-4 shadow-sm">
          <h4 className="text-sm font-semibold text-text">{t('dashboard.monthlyChartTitle')}</h4>
          <p className="text-xs text-text-subtle mb-3">{t('dashboard.monthlyChartSub')}</p>
          <div ref={barChartRef} className="w-full h-64" />
        </div>

        <div className="lg:col-span-5 bg-surface rounded-2xl border border-border p-4 shadow-sm">
          <h4 className="text-sm font-semibold text-text">{t('dashboard.deptDonutTitle')}</h4>
          <p className="text-xs text-text-subtle mb-3">{t('dashboard.deptDonutSub')}</p>
          <div ref={donutChartRef} className="w-full h-64" />
        </div>
      </div>

      {/* Latest orders — DataTable v2 */}
      <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
        <div className="px-4 pt-4 pb-3 border-b border-border">
          <h3 className="text-sm font-semibold text-text">{t('dashboard.latestOrdersTitle')}</h3>
          <p className="text-xs text-text-subtle">{t('dashboard.latestOrdersSub')}</p>
        </div>
        {data.latestOrders.length === 0 ? (
          <div className="p-8">
            <EmptyState title={t('common.noData')} />
          </div>
        ) : (
          <DataTable<LatestOrderRow>
            data={data.latestOrders}
            columns={columns}
            hideSearch
            loading={isFetching}
          />
        )}
      </div>
    </div>
  )
}
