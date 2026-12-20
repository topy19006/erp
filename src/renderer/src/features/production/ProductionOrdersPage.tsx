import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { Factory, LayoutGrid, List, Plus, Printer, Receipt, XCircle } from 'lucide-react'
import { DEPARTMENTS, type Department } from '@shared/constants'
import {
  PRODUCTION_STATUSES,
  type ProductionOrderDetailsDto,
  type ProductionOrderDto,
  type ProductionStatus
} from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { formatMoney } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { DataTable } from '@renderer/components/ui/DataTable'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { StatusDot } from '@renderer/components/ui/System'
import { ConfirmDialog, Drawer, Modal } from '@renderer/components/ui/Modal'
import { OrderCostSnapshotPanel } from './OrderCostSnapshotPanel'
import { DocumentPreviewModal } from '@renderer/components/shared/DocumentPreviewModal'
import { FileDown, FileText } from 'lucide-react'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'

// ── constants ──────────────────────────────────────────────────────────────────

const NEXT_STATUS: Partial<Record<ProductionStatus, ProductionStatus>> = {
  new: 'in_progress',
  in_progress: 'completed',
  completed: 'delivered'
}


// ── component ──────────────────────────────────────────────────────────────────

export function ProductionOrdersPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const [deptFilter, setDeptFilter] = useState<Department | ''>('')
  const [statusFilter, setStatusFilter] = useState<ProductionStatus | ''>('')
  const [cardSearch, setCardSearch] = useState('')
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table')
  const [cancelOrderId, setCancelOrderId] = useState<number | null>(null)
  const [details, setDetails] = useState<ProductionOrderDetailsDto | null>(null)
  const [actualCostInput, setActualCostInput] = useState('')
  const [newOrderOpen, setNewOrderOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const detailsSnapshotQ = useQuery({
    queryKey: ['cost-snapshot', 'order', details?.order.id ?? 0],
    queryFn: () => window.api.getCostSnapshot('order', details!.order.id),
    enabled: details !== null
  })

  const { data = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['production-orders'],
    queryFn: () => window.api.listProductionOrders()
  })

  // Client-side filter (dept + status; plus cardSearch in cards mode)
  const filtered = useMemo(() => {
    const q = viewMode === 'cards' ? cardSearch.trim().toLowerCase() : ''
    return data.filter((o) => {
      if (deptFilter && o.department !== deptFilter) return false
      if (statusFilter && o.status !== statusFilter) return false
      if (
        q &&
        !o.orderNumber.toLowerCase().includes(q) &&
        !o.customerName.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [data, deptFilter, statusFilter, viewMode, cardSearch])

  // ── handlers ────────────────────────────────────────────────────────────────

  async function handleTransition(orderId: number, nextStatus: ProductionStatus) {
    try {
      await window.api.transitionProductionOrderStatus(orderId, nextStatus)
      pushToast('success', t('production.statusUpdatedOk'))
      await qc.invalidateQueries({ queryKey: ['production-orders'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleOpenDetails(orderId: number) {
    try {
      const res = await window.api.getProductionOrderDetails(orderId)
      setDetails(res)
      const baseCost = res.order.actualCostInt ?? res.order.estimatedCostInt
      setActualCostInput(baseCost !== null ? fromMoneyInt(baseCost).toFixed(2) : '')
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleSaveActualCost(e: React.FormEvent) {
    e.preventDefault()
    if (!details) return
    try {
      await window.api.updateProductionOrderActualCost({
        orderId: details.order.id,
        actualCost: Number(actualCostInput)
      })
      pushToast('success', t('production.actualCostUpdatedOk'))
      setDetails(null)
      await qc.invalidateQueries({ queryKey: ['production-orders'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handlePrintJobCard(orderId: number) {
    try {
      const res = await window.api.printProductionJobCard(orderId)
      if (!res.canceled && res.filePath) {
        pushToast('success', `${t('production.jobCardSaved')}: ${res.filePath}`)
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleIssueInvoice(order: ProductionOrderDto) {
    try {
      const invNum = `INV-${order.orderNumber}-${Date.now().toString().slice(-3)}`
      await window.api.createAndIssueInvoice({
        invoiceNumber: invNum,
        customerId: order.customerId,
        productionOrderId: order.id,
        totalAmount: fromMoneyInt(order.sellingPriceInt).toNumber(),
        vatRate: 0,
        dueDate: order.dueDate
      })
      pushToast('success', `${t('production.invoiceIssuedOk')} (${invNum})`)
      await qc.invalidateQueries({ queryKey: ['invoices'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  // ── column defs ──────────────────────────────────────────────────────────────

  const columns = useMemo<ColumnDef<ProductionOrderDto, unknown>[]>(
    () => [
      {
        accessorKey: 'orderNumber',
        header: () => t('production.orderNumber'),
        cell: (ctx) => (
          <span className="font-bold text-primary">{ctx.getValue() as string}</span>
        )
      },
      {
        accessorKey: 'customerName',
        header: () => t('production.customer'),
        cell: (ctx) => <span className="font-semibold">{ctx.getValue() as string}</span>
      },
      {
        accessorKey: 'department',
        header: () => t('production.department'),
        cell: (ctx) => t(`departments.${ctx.getValue() as string}`)
      },
      {
        accessorKey: 'qty',
        header: () => t('production.qty'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'dueDate',
        header: () => t('production.dueDate'),
        cell: (ctx) => (
          <span className="text-text-muted tabular-nums">{ctx.getValue() as string}</span>
        )
      },
      {
        accessorKey: 'actualCostInt',
        header: () => t('production.actualCost'),
        meta: { align: 'numeric' },
        cell: (ctx) => {
          const val = ctx.getValue() as number | null
          return val === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            <span className="tabular-nums">{formatMoney(val)}</span>
          )
        }
      },
      {
        accessorKey: 'sellingPriceInt',
        header: () => t('production.sellingPrice'),
        meta: { align: 'numeric' },
        cell: (ctx) => (
          <span className="tabular-nums font-semibold">
            {formatMoney(ctx.getValue() as number)}
          </span>
        )
      },
      {
        accessorKey: 'profitInt',
        header: () => (
          <span title={t('production.profitUnknownHint')} className="cursor-help">
            {t('production.profit')}
          </span>
        ),
        meta: { align: 'numeric' },
        cell: (ctx) => {
          const row = ctx.row.original as { profitInt: number | null; profitKnown?: boolean }
          const val = ctx.getValue() as number | null
          // «—» مش «0.00»: الربح مش معروف لو التكلفة الفعلية لسه مش محمّلة،
          // أو لو المستخدم مش من حقه يشوف التكلفة. الصفر معناه ربح صفر فعلاً.
          if (val === null || row.profitKnown === false) {
            return <span className="text-text-subtle tabular-nums">—</span>
          }
          return (
            <span
              className={`tabular-nums font-bold ${val < 0 ? 'text-danger' : 'text-primary'}`}
            >
              {formatMoney(val)}
            </span>
          )
        }
      },
      {
        accessorKey: 'status',
        header: () => t('production.status'),
        cell: (ctx) => {
          const st = ctx.getValue() as ProductionStatus
          const tone =
            st === 'delivered'
              ? ('success' as const)
              : st === 'completed' || st === 'in_progress'
                ? ('primary' as const)
                : st === 'cancelled'
                  ? ('danger' as const)
                  : ('neutral' as const)
          return <StatusDot tone={tone}>{t(`productionStatus.${st}`, { defaultValue: st })}</StatusDot>
        }
      },
      {
        id: 'actions',
        header: () => t('production.nextStep'),
        enableHiding: false,
        cell: ({ row }) => {
          const order = row.original
          const next = NEXT_STATUS[order.status]
          return (
            <div className="flex flex-wrap items-center gap-1">
              {next && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => void handleTransition(order.id, next)}
                >
                  {t(`productionStatus.${next}`, { defaultValue: next })}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => void handleOpenDetails(order.id)}
              >
                {t('production.detailsBtn')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                title={t('production.printJobCard')}
                aria-label={t('production.printJobCard')}
                onClick={() => void handlePrintJobCard(order.id)}
              >
                <Printer size={13} />
                <span>{t('production.printJobCard')}</span>
              </Button>
              {order.status !== 'cancelled' && order.sellingPriceInt > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => void handleIssueInvoice(order)}
                >
                  <Receipt size={13} />
                </Button>
              )}
              {order.status !== 'delivered' && order.status !== 'cancelled' && (
                <Button
                  variant="danger"
                  size="sm"
                  type="button"
                  onClick={() => setCancelOrderId(order.id)}
                >
                  <XCircle size={13} />
                </Button>
              )}
            </div>
          )
        }
      }
    ],
    [t]
  )

  // ── toolbar slot (dept + status filters) ────────────────────────────────────

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { '': data.length }
    for (const o of data) counts[o.status] = (counts[o.status] ?? 0) + 1
    return counts
  }, [data])

  const statusTabs = (
    <div className="flex flex-wrap items-center gap-1">
      {[
        { value: '' as const, label: t('production.allStatuses') },
        ...PRODUCTION_STATUSES.map((st) => ({
          value: st,
          label: t(`productionStatus.${st}`, { defaultValue: st })
        }))
      ].map((tab) => (
        <button
          key={tab.value || 'all'}
          type="button"
          onClick={() => setStatusFilter(tab.value as ProductionStatus | '')}
          className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] transition-colors duration-fast ${
            statusFilter === tab.value
              ? 'sys-nav-active font-semibold'
              : 'text-text-muted hover:text-text hover:bg-surface-muted/60 border border-transparent font-medium'
          }`}
        >
          <span>{tab.label}</span>
          <span className="sys-nav-count text-[12px] tabular-nums text-text-subtle">
            {statusCounts[tab.value] ?? 0}
          </span>
        </button>
      ))}
    </div>
  )

  const toolbar = (
    <Select
      value={deptFilter}
      onChange={(e) => setDeptFilter(e.target.value as Department | '')}
      className="text-sm"
    >
      <option value="">{t('reports.allDepartments')}</option>
      {DEPARTMENTS.map((d) => (
        <option key={d} value={d}>
          {t(`departments.${d}`)}
        </option>
      ))}
    </Select>
  )

  // ── render ────────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col gap-6">
      {/* Page header */}
      <PageHeader
        title={t('production.title')}
        subtitle={t('production.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              disabled={exporting}
              onClick={async () => {
                setExporting(true)
                try {
                  const res = await window.api.exportTableXlsx('production_orders')
                  if (!res.canceled) pushToast('success', t('export.done'))
                } catch (err) {
                  pushToast('error', err instanceof Error ? err.message : t('export.failed'))
                } finally {
                  setExporting(false)
                }
              }}
            >
              <FileDown size={14} />
              <span>{t('export.excel')}</span>
            </Button>
            <Button variant="primary" size="sm" type="button" onClick={() => setNewOrderOpen(true)}>
              <Plus size={14} />
              <span>{t('production.newOrder')}</span>
            </Button>
            <div className="flex items-center gap-1 bg-surface border border-border rounded-lg p-0.5">
            <Button
              variant={viewMode === 'table' ? 'primary' : 'ghost'}
              size="sm"
              type="button"
              onClick={() => setViewMode('table')}
            >
              <List size={14} />
              <span>{t('production.tableView')}</span>
            </Button>
            <Button
              variant={viewMode === 'cards' ? 'primary' : 'ghost'}
              size="sm"
              type="button"
              onClick={() => setViewMode('cards')}
            >
              <LayoutGrid size={14} />
              <span>{t('production.cardsView')}</span>
            </Button>
            </div>
          </div>
        }
      />

      <Modal
        open={newOrderOpen}
        onOpenChange={setNewOrderOpen}
        title={t('production.newOrder')}
        description={t('production.newOrderHint')}
      >
        <div className="flex flex-col gap-2">
          {(
            [
              ['/silk-screen', t('nav.silkScreen')],
              ['/dtf', t('nav.dtf')],
              ['/lc', t('nav.lc')],
              ['/sewing', t('nav.sewing')]
            ] as [string, string][]
          ).map(([route, label]) => (
            <button
              key={route}
              type="button"
              onClick={() => {
                setNewOrderOpen(false)
                navigate(route)
              }}
              className="flex items-center justify-between h-11 px-3 rounded-xl border border-border bg-surface hover:bg-surface-subtle text-sm font-semibold text-text transition-colors"
            >
              <span>{label}</span>
              <span className="text-xs text-text-subtle">{t('production.openDepartment')}</span>
            </button>
          ))}
        </div>
      </Modal>

      {/* KPI row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          subtitle={t('production.title')}
          title={t('production.totalOrders')}
          value={data.length}
        />
        <KpiCard
          subtitle={t('productionStatus.in_progress')}
          title={t('production.inProgress')}
          value={data.filter((o) => o.status === 'in_progress').length}
          accentClass="text-warning"
        />
        <KpiCard
          subtitle={t('productionStatus.completed')}
          title={t('production.completed')}
          value={data.filter((o) => o.status === 'completed').length}
          accentClass="text-primary"
        />
        <KpiCard
          subtitle={t('productionStatus.delivered')}
          title={t('production.delivered')}
          value={data.filter((o) => o.status === 'delivered').length}
          accentClass="text-success"
        />
      </div>

      {/* Table or Cards view */}
      {viewMode === 'table' ? (
        <Section
          icon={<Icon icon={Factory} size={15} />}
          title={t('production.title')}
          hint={t('production.subtitle')}
          actions={<div className="flex flex-wrap items-center gap-2">{statusTabs}</div>}
          bodyClassName="px-0 pb-0"
        >
          <DataTable
            data={filtered}
            emptyDescription={t('common.noResultsHint')}
            columns={columns}
            searchPlaceholder={t('production.searchPlaceholder')}
            toolbarSlot={toolbar}
            loading={isLoading}
            error={isError ? t('common.loadError') : null}
            onRetry={() => void refetch()}
          />
        </Section>
      ) : (
        <>
          {/* Search + filter bar for cards view */}
          <div className="flex flex-wrap gap-2 sys-card p-3">
            <Input
              placeholder={t('production.searchPlaceholder')}
              value={cardSearch}
              onChange={(e) => setCardSearch(e.target.value)}
              className="flex-1 min-w-48"
            />
            {toolbar}
          </div>

          {/* Cards grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((order) => {
              const next = NEXT_STATUS[order.status]
              return (
                <div
                  key={order.id}
                  className="sys-card p-4 flex flex-col gap-3 shadow-sm hover:shadow-md hover:border-border-strong transition-all duration-fast ease-spring"
                >
                  <div className="flex items-center justify-between">
                    <strong className="text-sm font-bold text-primary">{order.orderNumber}</strong>
                    <StatusDot
                      tone={
                        order.status === 'delivered'
                          ? 'success'
                          : order.status === 'completed' || order.status === 'in_progress'
                            ? 'primary'
                            : order.status === 'cancelled'
                              ? 'danger'
                              : 'neutral'
                      }
                    >
                      {t(`productionStatus.${order.status}`, { defaultValue: order.status })}
                    </StatusDot>
                  </div>
                  <div className="text-sm text-text-muted">
                    {order.customerName} — {t(`departments.${order.department}`)}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center bg-bg rounded-lg p-2 tabular-nums border border-border">
                    <div>
                      <div className="text-xs text-text-subtle">{t('production.qty')}</div>
                      <strong className="text-sm">{order.qty}</strong>
                    </div>
                    <div>
                      <div className="text-xs text-text-subtle">{t('production.sellingPrice')}</div>
                      <strong className="text-sm">{formatMoney(order.sellingPriceInt)}</strong>
                    </div>
                    <div>
                      <div className="text-xs text-text-subtle">{t('production.profit')}</div>
                      <strong
                        className={`text-sm ${
                          order.profitInt !== null && order.profitInt < 0
                            ? 'text-danger'
                            : 'text-primary'
                        }`}
                      >
                        {order.profitInt === null ? '—' : formatMoney(order.profitInt)}
                      </strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {next && (
                      <Button
                        variant="secondary"
                        size="sm"
                        type="button"
                        onClick={() => void handleTransition(order.id, next)}
                      >
                        {t(`productionStatus.${next}`, { defaultValue: next })}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() => void handleOpenDetails(order.id)}
                    >
                      {t('production.detailsBtn')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      title={t('production.printJobCard')}
                      aria-label={t('production.printJobCard')}
                      onClick={() => void handlePrintJobCard(order.id)}
                    >
                      <Printer size={13} />
                      <span>{t('production.printJobCard')}</span>
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Detail drawer (replaces modal — better for lots of cost lines) */}
      <Drawer
        open={details !== null}
        onOpenChange={(o) => !o && setDetails(null)}
        title={
          details
            ? `${details.order.orderNumber} — ${details.summaryLabel || details.order.customerName}`
            : ''
        }
        description={details ? t('production.subtitle') : undefined}
      >
        {details && (
          <div className="flex flex-col gap-4 tabular-nums">
            {/* Cost breakdown: the frozen recipe snapshot is the single money figure.
                محرك القسم بيظهر كتفصيل فني فقط لو مفيش snapshot. */}
            <div className="flex flex-col gap-1">
              {!detailsSnapshotQ.data &&
                details.costLines.map((l, idx) => (
                <div
                  key={idx}
                  className="flex justify-between p-2.5 rounded-lg bg-bg border border-border text-sm"
                >
                  <span className="text-text-muted">{l.description}</span>
                  <strong className="text-text">
                    {l.estimatedInt === null
                      ? t('dashboard.hiddenByRole')
                      : `${formatMoney(l.estimatedInt)} ${t('app.currency')}`}
                  </strong>
                </div>
              ))}
            </div>

            <OrderCostSnapshotPanel snapshot={detailsSnapshotQ.data ?? null} />

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setPreviewOpen(true)}>
                <Printer size={14} />
                <span>{t('export.preview')}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void window.api
                    .exportDocument('production_order', details.order.id, 'pdf')
                    .then((r) => r.canceled || pushToast('success', t('export.done')))
                    .catch((e) => pushToast('error', e instanceof Error ? e.message : t('export.failed')))
                }
              >
                <FileText size={14} />
                <span>{t('export.pdf')}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void window.api
                    .exportDocument('production_order', details.order.id, 'docx')
                    .then((r) => r.canceled || pushToast('success', t('export.done')))
                    .catch((e) => pushToast('error', e instanceof Error ? e.message : t('export.failed')))
                }
              >
                <FileDown size={14} />
                <span>{t('export.word')}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void window.api
                    .exportTableXlsx('cost_sheet', details.order.id)
                    .then((r) => r.canceled || pushToast('success', t('export.done')))
                    .catch((e) => pushToast('error', e instanceof Error ? e.message : t('export.failed')))
                }
              >
                <FileDown size={14} />
                <span>{t('export.costSheetExcel')}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void window.api
                    .exportTableDoc('cost_sheet', details.order.id, 'pdf')
                    .then((r) => r.canceled || pushToast('success', t('export.done')))
                    .catch((e) => pushToast('error', e instanceof Error ? e.message : t('export.failed')))
                }
              >
                <FileText size={14} />
                <span>{t('export.costSheetPdf')}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void window.api
                    .exportTableDoc('cost_sheet', details.order.id, 'word')
                    .then((r) => r.canceled || pushToast('success', t('export.done')))
                    .catch((e) => pushToast('error', e instanceof Error ? e.message : t('export.failed')))
                }
              >
                <FileDown size={14} />
                <span>{t('export.costSheetWord')}</span>
              </Button>
            </div>

            {/* Update actual cost form */}
            {details.order.estimatedCostInt !== null && (
              <form
                onSubmit={handleSaveActualCost}
                className="flex flex-col gap-3 border-t border-border pt-4"
              >
                <Input
                  label={t('production.updateActualCost')}
                  type="number"
                  step="0.01"
                  min="0"
                  value={actualCostInput}
                  onChange={(e) => setActualCostInput(e.target.value)}
                  required
                />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" type="button" onClick={() => setDetails(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button type="submit">{t('common.save')}</Button>
                </div>
              </form>
            )}
          </div>
        )}
      </Drawer>

      {/* Cancel confirm dialog */}
      <ConfirmDialog
        open={cancelOrderId !== null}
        onOpenChange={(o) => !o && setCancelOrderId(null)}
        onConfirm={() => {
          if (cancelOrderId !== null) void handleTransition(cancelOrderId, 'cancelled')
          setCancelOrderId(null)
        }}
        title={t('production.cancelBtn')}
        message={t('production.confirmCancelMsg')}
        danger
      />

      {details && (
        <DocumentPreviewModal
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          kind="job_card"
          id={details.order.id}
          choices={[
            { kind: 'job_card', labelKey: 'preview.docJobCard' },
            { kind: 'packing_list', labelKey: 'preview.docPackingList' },
            { kind: 'issue_voucher', labelKey: 'preview.docIssueVoucher' },
            { kind: 'production_order', labelKey: 'preview.docOrder' },
            { kind: 'quotation', labelKey: 'preview.docQuotation' }
          ]}
        />
      )}
    </div>
  )
}
