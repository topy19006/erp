import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { TrendingUp, Users, Package, AlertTriangle, Clock } from 'lucide-react'
import { DEPARTMENTS, type Department } from '@shared/constants'
import type { ProfitabilityRowDto } from '@shared/profitabilityContracts'
import { formatMoney, formatPercent, localIsoDate } from '@renderer/lib/format'
import { arabicCount } from '@renderer/lib/plural'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'
import { DataTable } from '@renderer/components/ui/DataTable'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

function monthStartIso(today: string): string {
  return `${today.slice(0, 4)}-${today.slice(5, 7)}-01`
}

/**
 * حل 28: ربحية العميل والمنتج + لوحة مؤشرات (WIP، متوسط الهامش، المتأخرات).
 * كل الأرقام جاية من الأوامر نفسها: الإيراد = سعر البيع، والتكلفة = الفعلية وإلا المقدّرة.
 */
export function ProfitabilityPage() {
  const { t } = useTranslation()
  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(monthStartIso(today))
  const [toDate, setToDate] = useState(today)
  const [department, setDepartment] = useState<Department | ''>('')

  const q = useQuery({
    queryKey: ['profitability-report', fromDate, toDate, department],
    queryFn: () =>
      window.api.getProfitabilityReport({
        fromDate,
        toDate,
        department: department || null
      })
  })

  const rep = q.data
  const rowName = (row: ProfitabilityRowDto): string =>
    row.isDepartmentFallback ? t(`departments.${row.name}`) : row.name

  const columns = useMemo<ColumnDef<ProfitabilityRowDto, unknown>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: () => t('profitability.colName'),
        cell: (ctx) => {
          const row = ctx.row.original
          return (
            <div className="flex items-center gap-2">
              <span className="font-semibold">{rowName(row)}</span>
              {row.lowMargin && (
                <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-warning-container text-on-warning-container">
                  {t('profitability.lowMargin')}
                </span>
              )}
            </div>
          )
        }
      },
      {
        id: 'ordersCount',
        accessorKey: 'ordersCount',
        header: () => t('profitability.colOrders'),
        meta: { align: 'numeric' },
        cell: (ctx) => <span className="tabular-nums">{String(ctx.getValue())}</span>
      },
      {
        id: 'qty',
        accessorKey: 'qty',
        header: () => t('profitability.colQty'),
        meta: { align: 'numeric' },
        cell: (ctx) => <span className="tabular-nums">{String(ctx.getValue())}</span>
      },
      {
        id: 'revenueInt',
        accessorKey: 'revenueInt',
        header: () => t('profitability.colRevenue'),
        meta: { align: 'numeric' },
        cell: (ctx) => (
          <span className="tabular-nums">{formatMoney(Number(ctx.getValue()))}</span>
        )
      },
      {
        id: 'costInt',
        accessorKey: 'costInt',
        header: () => t('profitability.colCost'),
        meta: { align: 'numeric' },
        cell: (ctx) => (
          <span className="tabular-nums text-text-muted">
            {formatMoney(Number(ctx.getValue()))}
          </span>
        )
      },
      {
        id: 'marginInt',
        accessorKey: 'marginInt',
        header: () => t('profitability.colMargin'),
        meta: { align: 'numeric' },
        cell: (ctx) => {
          const v = Number(ctx.getValue())
          return (
            <span className={`tabular-nums font-bold ${v < 0 ? 'text-danger' : 'text-primary'}`}>
              {formatMoney(v)}
            </span>
          )
        }
      },
      {
        id: 'marginPctInt',
        accessorKey: 'marginPctInt',
        header: () => t('profitability.colMarginPct'),
        meta: { align: 'numeric' },
        cell: (ctx) => {
          const v = Number(ctx.getValue())
          return (
            <span
              dir="ltr"
              className={`tabular-nums font-bold ${v < 0 ? 'text-danger' : v < 150000 ? 'text-warning' : 'text-primary'}`}
            >
              {formatPercent(v)}
            </span>
          )
        }
      },
      {
        id: 'wipValueInt',
        accessorKey: 'wipValueInt',
        header: () => t('profitability.colWip'),
        meta: { align: 'numeric' },
        cell: (ctx) => {
          const row = ctx.row.original
          return (
            <span className="tabular-nums text-text-muted">
              {row.wipCount > 0 ? `${formatMoney(row.wipValueInt)} (${row.wipCount})` : '—'}
            </span>
          )
        }
      },
      {
        id: 'overdueValueInt',
        accessorKey: 'overdueValueInt',
        header: () => t('profitability.colOverdue'),
        meta: { align: 'numeric' },
        cell: (ctx) => {
          const row = ctx.row.original
          return row.overdueCount > 0 ? (
            <span className="tabular-nums font-semibold text-danger">
              {`${formatMoney(row.overdueValueInt)} (${row.overdueCount})`}
            </span>
          ) : (
            <span className="text-text-subtle">—</span>
          )
        }
      }
    ],
    [t]
  )

  const kpis = rep?.kpis
  const lowMarginPct = rep?.thresholds.lowMarginPct ?? 15

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('profitability.title')} subtitle={t('profitability.subtitle')} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('profitability.title')} />
      </div>

      <div className="sys-card p-4 flex flex-wrap items-end gap-4">
        <Input
          label={t('profitability.fromDate')}
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
        />
        <Input
          label={t('profitability.toDate')}
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
        />
        <Select
          label={t('profitability.department')}
          value={department}
          onChange={(e) => setDepartment(e.target.value as Department | '')}
        >
          <option value="">{t('profitability.allDepartments')}</option>
          {DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {t(`departments.${d}`)}
            </option>
          ))}
        </Select>
        {rep && (
          <div className="me-auto text-xs text-text-subtle">
            {`${rep.kpis.ordersCount} ${arabicCount(rep.kpis.ordersCount, {
              one: 'أمر',
              two: 'أمران',
              few: 'أوامر',
              many: 'أمرًا'
            })} ${t('profitability.inRange')}`}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          subtitle={t('profitability.kpiProfitHint')}
          title={t('profitability.kpiProfit')}
          value={kpis ? formatMoney(kpis.marginInt) : '—'}
          unit={t('app.currency')}
          accentClass={kpis && kpis.marginInt < 0 ? 'text-danger' : 'text-primary'}
        />
        <KpiCard
          subtitle={t('profitability.kpiAvgMarginHint')}
          title={t('profitability.kpiAvgMargin')}
          value={kpis ? formatPercent(kpis.avgMarginPctInt) : '—'}
          accentClass={
            kpis && kpis.avgMarginPctInt < lowMarginPct * 10000 ? 'text-warning' : 'text-primary'
          }
        />
        <KpiCard
          subtitle={
            kpis
              ? `${kpis.wipCount} ${arabicCount(kpis.wipCount, {
                  one: 'أمر شغال',
                  two: 'أمرين شغالين',
                  few: 'أوامر شغالة',
                  many: 'أمرًا شغالًا'
                })}`
              : t('profitability.kpiWipHint')
          }
          title={t('profitability.kpiWip')}
          value={kpis ? formatMoney(kpis.wipValueInt) : '—'}
          unit={t('app.currency')}
          accentClass="text-text"
        />
        <KpiCard
          subtitle={
            kpis
              ? `${kpis.overdueCount} ${arabicCount(kpis.overdueCount, {
                  one: 'أمر متأخر',
                  two: 'أمرين متأخرين',
                  few: 'أوامر متأخرة',
                  many: 'أمرًا متأخرًا'
                })}`
              : t('profitability.kpiOverdueHint')
          }
          title={t('profitability.kpiOverdue')}
          value={kpis ? formatMoney(kpis.overdueValueInt) : '—'}
          unit={t('app.currency')}
          accentClass={kpis && kpis.overdueCount > 0 ? 'text-danger' : 'text-text'}
        />
      </div>

      <Section
        icon={<Icon icon={Users} size={15} />}
        title={t('profitability.customersTitle')}
        hint={t('profitability.customersHint')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable
          data={rep?.customers ?? []}
          emptyDescription={t('common.noDataHint')}
          columns={columns}
          loading={q.isLoading}
          error={
            q.isError ? (q.error instanceof Error ? q.error.message : t('common.loadError')) : null
          }
          onRetry={() => void q.refetch()}
          hideSearch
        />
      </Section>

      <Section
        icon={<Icon icon={Package} size={15} />}
        title={t('profitability.productsTitle')}
        hint={t('profitability.productsHint')}
        bodyClassName="px-0 pb-0"
      >
        <DataTable
          data={rep?.products ?? []}
          columns={columns}
          loading={q.isLoading}
          error={
            q.isError ? (q.error instanceof Error ? q.error.message : t('common.loadError')) : null
          }
          onRetry={() => void q.refetch()}
          hideSearch
        />
      </Section>

      {rep && rep.kpis.ordersCount === 0 && (
        <div className="flex items-center gap-2 text-sm text-text-subtle">
          <Icon icon={AlertTriangle} size={15} />
          {t('profitability.empty')}
        </div>
      )}

      {rep && rep.kpis.missingCostCount > 0 && (
        <div className="sys-notice sys-notice-danger flex items-center gap-2 text-xs">
          <Icon icon={AlertTriangle} size={14} />
          {`${rep.kpis.missingCostCount} ${arabicCount(rep.kpis.missingCostCount, {
            one: 'أمر',
            two: 'أمران',
            few: 'أوامر',
            many: 'أمرًا'
          })} ${t('profitability.missingCostHint')}`}
        </div>
      )}

      {rep && rep.kpis.lowMarginCustomers > 0 && (
        <div className="flex items-center gap-2 text-xs text-warning">
          <Icon icon={TrendingUp} size={14} />
          {`${rep.kpis.lowMarginCustomers} ${arabicCount(rep.kpis.lowMarginCustomers, {
            one: 'عميل',
            two: 'عميلان',
            few: 'عملاء',
            many: 'عميلًا'
          })} ${t('profitability.lowMarginHint', { pct: lowMarginPct })}`}
        </div>
      )}

      {rep && rep.kpis.overdueCount > 0 && (
        <div className="flex items-center gap-2 text-xs text-danger">
          <Icon icon={Clock} size={14} />
          {`${rep.kpis.overdueCount} ${arabicCount(rep.kpis.overdueCount, {
            one: 'أمر',
            two: 'أمران',
            few: 'أوامر',
            many: 'أمرًا'
          })} ${t('profitability.overdueHint')}`}
        </div>
      )}
    </div>
  )
}
