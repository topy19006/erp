import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import * as echarts from 'echarts'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Factory,
  Play,
  RefreshCw,
  TrendingUp,
  Wallet
} from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import type { LatestOrderRow, ProductionStatus } from '@shared/contracts'
import { formatMoney as formatMoneyRaw } from '@shared/money'
import { formatDate, formatMoney, formatQty } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { DataTable } from '@renderer/components/ui/DataTable'
import {
  EmptyState,
  ErrorState,
  PageSkeleton,
  StatusBadge
} from '@renderer/components/ui/Feedback'
import {
  CountChip,
  HeroCard,
  ProgressBar,
  StatCard,
  StatusDot
} from '@renderer/components/ui/System'
import { Icon } from '@renderer/components/ui/Icon'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Drawer } from '@renderer/components/ui/Modal'
import { Input } from '@renderer/components/ui/FormControls'
import { useToastStore } from '@renderer/components/ui/Toast'
import { arabicCount } from '@renderer/lib/plural'
import { useUiPrefsStore } from '@renderer/stores/uiPrefsStore'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/** الخطوة الجاية لكل حالة أمر على لوحة الإنتاج (نفس سلسلة شاشة الأوامر). */
const NEXT_STEP: Partial<Record<string, { next: ProductionStatus; labelKey: string }>> = {
  draft: { next: 'confirmed', labelKey: 'dashboard.approveOrder' },
  confirmed: { next: 'in_progress', labelKey: 'dashboard.startOrder' },
  new: { next: 'in_progress', labelKey: 'dashboard.startOrder' },
  in_progress: { next: 'completed', labelKey: 'dashboard.finishOrder' },
  completed: { next: 'delivered', labelKey: 'dashboard.deliverOrder' }
}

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

  // أوامر متأخرة: نفس مصدر لوحة أرض الورشة (مسودة/معتمد/على الماكينة/تشطيب وفات معادها).
  // لازم تتحط مع باقي الـhooks قبل أي return مشروط، وإلا ترتيب الـhooks بيتكسر.
  const floorBoardQ = useQuery({
    queryKey: ['floor-board'],
    queryFn: () => window.api.getFloorBoard()
  })
  const overdueOrders = floorBoardQ.data?.overdue ?? []

  const qc = useQueryClient()
  const pushToast = useToastStore((st) => st.push)
  const [logOrder, setLogOrder] = useState<LatestOrderRow | null>(null)
  const [logWorker, setLogWorker] = useState('')
  const [logPieces, setLogPieces] = useState('')
  const [logHours, setLogHours] = useState('')
  const [logRate, setLogRate] = useState('')

  const transitionMut = useMutation({
    mutationFn: (vars: { orderId: number; nextStatus: ProductionStatus }) =>
      window.api.transitionProductionOrderStatus(vars.orderId, vars.nextStatus),
    onSuccess: () => {
      pushToast('success', t('dashboard.actionDone'))
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
      void qc.invalidateQueries({ queryKey: ['floor-board'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const logMut = useMutation({
    mutationFn: (vars: { orderId: number }) =>
      window.api.logProductionOutput({
        orderId: vars.orderId,
        workerName: logWorker.trim(),
        piecesCompleted: Math.trunc(Number(logPieces) || 0),
        hoursWorked: Number(logHours) || 0,
        pieceRate: Number(logRate) || 0
      }),
    onSuccess: () => {
      pushToast('success', t('dashboard.logDone'))
      setLogOrder(null)
      setLogWorker('')
      setLogPieces('')
      setLogHours('')
      setLogRate('')
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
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
        id: 'progress',
        header: () => t('dashboard.colProgress'),
        meta: { align: 'numeric' },
        cell: ({ row }) => {
          const { producedPieces, qty } = row.original
          const pct = qty > 0 ? Math.min(100, Math.round((producedPieces / qty) * 100)) : 0
          return (
            <div className="flex flex-col gap-1 min-w-[110px]">
              <span className="tabular-nums text-xs text-text-muted">
                {producedPieces.toLocaleString('en-US')} / {qty.toLocaleString('en-US')}
              </span>
              <ProgressBar value={pct} />
            </div>
          )
        }
      },
      {
        accessorKey: 'createdAt',
        header: () => t('dashboard.colDate'),
        cell: ({ getValue }) => (
          <span className="text-text-muted tabular-nums">{formatDate(getValue() as string)}</span>
        )
      },
      {
        id: 'actions',
        header: () => t('dashboard.colActions'),
        enableHiding: false,
        cell: ({ row }) => {
          const order = row.original
          const step = NEXT_STEP[order.status]
          const canLog = ['new', 'confirmed', 'in_progress'].includes(order.status)
          return (
            <div className="flex flex-wrap items-center gap-1">
              {step && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={transitionMut.isPending}
                  onClick={() =>
                    transitionMut.mutate({ orderId: order.id, nextStatus: step.next })
                  }
                >
                  {step.next === 'in_progress' ? <Play size={13} /> : <CheckCircle2 size={13} />}
                  <span>{t(step.labelKey)}</span>
                </Button>
              )}
              {canLog && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setLogOrder(order)
                    setLogWorker('')
                    setLogPieces('')
                    setLogHours('')
                    setLogRate('')
                  }}
                >
                  <ClipboardCheck size={13} />
                  <span>{t('dashboard.logProduction')}</span>
                </Button>
              )}
            </div>
          )
        }
      }
    ],
    [t, transitionMut]
  )

  const salesTrend = useMemo<
    { value: string; direction: 'up' | 'down' | 'neutral'; label?: string } | undefined
  >(() => {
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

    const chart = echarts.init(barChartRef.current)
    chart.setOption({
      tooltip: {
        trigger: 'axis',
        backgroundColor: cssVar('--surface'),
        borderColor: cssVar('--border'),
        textStyle: { color: cssVar('--text'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      grid: { left: 56, right: 20, top: 24, bottom: 28 },
      xAxis: {
        type: 'category',
        data: data.monthlySales.map((m) => m.month),
        axisLabel: { fontFamily: 'IBM Plex Sans Arabic', color: textColor, fontSize: 12 },
        axisLine: { lineStyle: { color: splitColor } },
        axisTick: { lineStyle: { color: splitColor } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontFamily: 'IBM Plex Sans Arabic', color: textColor, fontSize: 12 },
        splitLine: { lineStyle: { type: 'dashed', color: splitColor } }
      },
      series: [
        {
          type: 'bar',
          data: data.monthlySales.map((m, i) => ({
            value: Number(formatMoneyRaw(m.salesInt)),
            itemStyle: {
              borderRadius: [8, 8, 0, 0],
              color:
                i === data.monthlySales.length - 1
                  ? new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                      { offset: 0, color: cssVar('--primary-hover') },
                      { offset: 1, color: cssVar('--primary') }
                    ])
                  : cssVar('--chart-muted')
            }
          })),
          barMaxWidth: 40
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
        textStyle: { color: cssVar('--text'), fontFamily: 'IBM Plex Sans Arabic' }
      },
      legend: {
        bottom: 0,
        textStyle: { fontFamily: 'IBM Plex Sans Arabic', color: cssVar('--text'), fontSize: 12 }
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

  const salesDelta = salesTrend
    ? { value: salesTrend.value, label: salesTrend.label }
    : undefined

  const now = new Date()
  const monthLabel = now.toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' })


  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        meta={
          <span>
            {monthLabel} · {t('app.dbConnected')} <span dir="ltr">{t('app.dbEngine')}</span>
          </span>
        }
        title={t('dashboard.welcome')}
        subtitle={t('dashboard.subWelcome')}
        actions={
          <>
            <Button type="button" size="md" onClick={() => navigate('/orders')}>
              <Icon icon={Factory} size={15} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('dashboard.welcome')} />
      </div>


              <span>{t('dashboard.newOrder')}</span>
              <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-md bg-white/15 text-[11px] font-semibold">
                N
              </span>
            </Button>
            <Button
              variant="secondary"
              size="md"
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <Icon icon={RefreshCw} size={14} className={isFetching ? 'animate-spin' : ''} />
              <span>{t('app.refresh')}</span>
              <span className="w-1.5 h-1.5 rounded-full bg-success" />
            </Button>
            <span className="text-[12px] text-text-subtle tabular-nums">
              {t('dashboard.querySpeed', { ms: data.queryDurationMs })}
            </span>
          </>
        }
      />

      {overdueOrders.length > 0 && (
        <section className="sys-card overflow-hidden border-danger/30">
          <div className="flex flex-wrap items-center justify-between gap-2 px-[var(--card-p)] pt-[var(--card-p)] pb-2">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-danger-bg text-danger flex items-center justify-center">
                <Icon icon={AlertTriangle} size={15} />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold text-text">
                  {t('dashboardOverdue.title')} ({overdueOrders.length})
                </div>
                <div className="text-[11.5px] text-text-muted">{t('dashboardOverdue.hint')}</div>
              </div>
            </div>
            <Button variant="secondary" size="md" type="button" onClick={() => navigate('/workshop-floor')}>
              {t('dashboardOverdue.open')}
            </Button>
          </div>
          <div className="flex flex-col divide-y divide-border px-[var(--card-p)] pb-[var(--card-p)]">
            {overdueOrders.slice(0, 5).map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => navigate('/workshop-floor')}
                className="flex items-center justify-between gap-3 py-2 text-right"
              >
                <div className="min-w-0 flex flex-col gap-0.5">
                  <span className="text-[12.5px] font-semibold text-text tabular-nums">
                    {row.orderNumber}
                  </span>
                  <span className="text-[11.5px] text-text-subtle truncate">{row.customerName}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-[11.5px] tabular-nums">
                  <span className="text-text-muted" dir="ltr">{row.dueDate}</span>
                  <span className="text-danger font-semibold">
                    {t('dashboardOverdue.days', { days: row.daysLate })}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Hero + KPI grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 lg:row-span-2 order-1">
          <HeroCard
            className="h-full justify-between"
            label={t('dashboard.monthlySales')}
            value={formatMoney(data.kpis.monthlySalesInt)}
            unit={t('app.currency')}
            delta={salesDelta?.value}
            deltaLabel={salesDelta?.label}
            footer={
              <div className="grid grid-cols-3 gap-3">
                <div className="flex flex-col gap-0.5">
                  <span className="sys-hero-label text-[12px]">{t('dashboard.openOrders')}</span>
                  <span className="text-[16px] font-bold tabular-nums">
                    {data.kpis.openOrdersCount}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="sys-hero-label text-[12px]">{t('dashboard.receivables')}</span>
                  <span className="text-[16px] font-bold tabular-nums">
                    {formatMoney(data.kpis.customerReceivablesInt)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="sys-hero-label text-[12px]">{t('dashboard.lowStock')}</span>
                  <span className="text-[16px] font-bold tabular-nums">
                    {data.kpis.lowStockCount}
                  </span>
                </div>
              </div>
            }
          />
        </div>

        <div className="lg:col-span-3 order-2">
          <StatCard
            className="h-full"
            label={t('dashboard.openOrders')}
            value={data.kpis.openOrdersCount.toLocaleString('en-US')}
            unit={t('dashboard.ordersUnit')}
            caption={t('dashboard.openOrdersSub')}
            icon={<Icon icon={Factory} size={14} />}
            tone="primary"
          />
        </div>
        <div className="lg:col-span-3 order-3">
          <StatCard
            className="h-full"
            label={t('dashboard.lowStock')}
            value={data.kpis.lowStockCount.toLocaleString('en-US')}
            unit={arabicCount(data.kpis.lowStockCount, {
              one: t('dashboard.criticalItemsUnitOne'),
              two: t('dashboard.criticalItemsUnitTwo'),
              few: t('dashboard.criticalItemsUnitFew'),
              many: t('dashboard.criticalItemsUnitMany')
            })}
            caption={t('dashboard.lowStockSub')}
            icon={<Icon icon={AlertTriangle} size={14} />}
            tone={data.kpis.lowStockCount > 0 ? 'warning' : 'neutral'}
          />
        </div>
        <div className="lg:col-span-3 order-4">
          <StatCard
            className="h-full"
            label={t('dashboard.receivables')}
            value={formatMoney(data.kpis.customerReceivablesInt)}
            unit={t('app.currency')}
            caption={t('dashboard.receivablesSub')}
            icon={<Icon icon={Wallet} size={14} />}
            tone="warning"
          />
        </div>
        <div className="lg:col-span-3 order-5">
          <StatCard
            className="h-full"
            label={t('dashboard.monthlySales')}
            value={formatMoney(data.kpis.monthlySalesInt)}
            unit={t('app.currency')}
            caption={t('dashboard.monthlySalesSub')}
            icon={<Icon icon={TrendingUp} size={14} />}
            tone="primary"
          />
        </div>
      </div>

      {/* Alerts + charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 sys-card p-[var(--card-p)] flex flex-col gap-3 order-2 lg:order-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-text">
              {t('dashboard.lowStockAlertTitle')}
            </h2>
            <CountChip tone={data.lowStockAlerts.length > 0 ? 'warning' : 'neutral'}>
              {data.lowStockAlerts.length}{' '}
              {arabicCount(data.lowStockAlerts.length, {
                one: t('dashboard.criticalItemsUnitOne'),
                two: t('dashboard.criticalItemsUnitTwo'),
                few: t('dashboard.criticalItemsUnitFew'),
                many: t('dashboard.criticalItemsUnitMany')
              })}
            </CountChip>
          </div>
          {data.lowStockAlerts.length === 0 ? (
            <div className="py-6 text-center text-[13px] text-text-subtle">
              {t('dashboard.allOkTrend')}
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border">
              {data.lowStockAlerts.slice(0, 4).map((item) => {
                const ratio =
                  item.minQtyInt > 0
                    ? Math.round((Number(item.currentQtyInt) / Number(item.minQtyInt)) * 100)
                    : 0
                return (
                  <div key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex flex-col gap-0.5">
                      <StatusDot tone={ratio < 50 ? 'danger' : 'warning'}>
                        <span className="font-semibold text-text truncate">{item.name}</span>
                      </StatusDot>
                      <span className="text-[12px] text-text-subtle tabular-nums pr-3">
                        <span dir="ltr">{formatQty(item.currentQtyInt)} / {formatQty(item.minQtyInt)}</span> {item.unit}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[12px] tabular-nums text-text-muted">{ratio}%</span>
                      <ProgressBar
                        value={ratio}
                        tone={ratio < 50 ? 'danger' : 'warning'}
                        width={56}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          <div className="mt-auto pt-3 border-t border-border flex items-center justify-between text-[13px]">
            <span className="text-text-muted">{t('dashboard.lowStock')}</span>
            <span className="font-bold tabular-nums text-text">
              {data.kpis.lowStockCount}{' '}
              {arabicCount(data.kpis.lowStockCount, {
                one: t('dashboard.criticalItemsUnitOne'),
                two: t('dashboard.criticalItemsUnitTwo'),
                few: t('dashboard.criticalItemsUnitFew'),
                many: t('dashboard.criticalItemsUnitMany')
              })}
            </span>
          </div>
        </div>

        <div className="lg:col-span-7 sys-card p-[var(--card-p)] flex flex-col gap-1 order-1 lg:order-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold text-text">
                {t('dashboard.monthlyChartTitle')}
              </h2>
              <p className="text-[12px] text-text-subtle">{t('dashboard.monthlyChartSub')}</p>
            </div>
            <CountChip tone="neutral">{t('dashboard.sixMonths')}</CountChip>
          </div>
          <div ref={barChartRef} className="w-full h-64" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 sys-card p-[var(--card-p)] flex flex-col gap-1">
          <div>
            <h2 className="text-[16px] font-semibold text-text">{t('dashboard.deptDonutTitle')}</h2>
            <p className="text-[12px] text-text-subtle">{t('dashboard.deptDonutSub')}</p>
          </div>
          <div ref={donutChartRef} className="w-full h-64" />
        </div>

        <div className="lg:col-span-7 sys-card overflow-hidden flex flex-col">
          <div className="px-4 pt-4 pb-3 border-b border-border">
            <h3 className="text-[16px] font-semibold text-text">
              {t('dashboard.latestOrdersTitle')}
            </h3>
            <p className="text-[12px] text-text-subtle">{t('dashboard.latestOrdersSub')}</p>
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

      <Drawer
        open={logOrder !== null}
        onOpenChange={(open) => {
          if (!open) setLogOrder(null)
        }}
        title={t('dashboard.logProductionTitle')}
        description={logOrder ? `${logOrder.orderNumber} — ${logOrder.customerName}` : undefined}
      >
        {logOrder && (
          <div className="flex flex-col gap-3">
            <p className="text-[12px] text-text-muted">
              {t('dashboard.logRemaining')}:{' '}
              <span className="font-bold tabular-nums">
                {Math.max(0, logOrder.qty - logOrder.producedPieces).toLocaleString('en-US')}
              </span>
            </p>
            <Input
              label={t('dashboard.logWorker')}
              value={logWorker}
              onChange={(e) => setLogWorker(e.target.value)}
            />
            <Input
              label={t('dashboard.logPieces')}
              type="number"
              min={1}
              value={logPieces}
              onChange={(e) => setLogPieces(e.target.value)}
            />
            <Input
              label={t('dashboard.logHours')}
              type="number"
              min={0}
              value={logHours}
              onChange={(e) => setLogHours(e.target.value)}
            />
            <Input
              label={t('dashboard.logRate')}
              type="number"
              min={0}
              value={logRate}
              onChange={(e) => setLogRate(e.target.value)}
            />
            <Button
              disabled={!logWorker.trim() || !Number(logPieces) || logMut.isPending}
              onClick={() => logMut.mutate({ orderId: logOrder.id })}
            >
              {t('dashboard.logSave')}
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  )
}
