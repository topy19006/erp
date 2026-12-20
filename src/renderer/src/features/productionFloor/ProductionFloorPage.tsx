import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, ClipboardList, Clock, Factory, FileText, Layers, PackageMinus, Scale, Table as TableIcon } from 'lucide-react'
import type {
  FloorBoardDto,
  FloorOrderRowDto,
  OrderFloorDetailDto,
  OrderVarianceDto
} from '@shared/productionFloorContracts'
import type { ProductionOrderDto } from '@shared/contracts'
import { canonicalFloorStatus, formatVariancePctInt, type FloorStatus } from '@shared/productionWorkflow'
import { formatMoney, formatQty } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { KpiCard } from '@renderer/components/ui/Feedback'
import { Tabs, TabContent } from '@renderer/components/ui/Tabs'
import { Drawer } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * أرض الورشة (الحلول 19–24): لوحة الإنتاج والتأخير، سير عمل الأمر وبوابة الموافقة،
 * صرف المواد، تذاكر وقت العمالة، والفعلي مقابل المقدّر بعد إغلاق الأمر.
 */

const STATUS_CHIP: Record<FloorStatus, string> = {
  draft: 'bg-surface-muted text-text-muted border-border',
  approved: 'bg-primary-container text-primary border-primary/20',
  on_machine: 'bg-warn-bg text-warn border-warn/30',
  finishing: 'bg-surface-subtle text-text border-border',
  delivered: 'bg-success-bg text-success border-success/30',
  cancelled: 'bg-danger-bg text-danger border-danger/30'
}

function StatusChip({ status }: { status: FloorStatus }): JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11.5px] font-medium ${STATUS_CHIP[status]}`}
    >
      {t(`floor.status.${status}`)}
    </span>
  )
}

function money(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : formatMoney(value)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * شريط مسح كارت الأمر (حل 20): المشرف بيمسح الباركود اللي على الكارت
 * فيفتح الأمر على طول — بدل ما يدور عليه في القوائم.
 */
function ScanOrderBar({ onOpen }: { onOpen: (id: number) => void }): JSX.Element {
  const pushToast = useToastStore((s) => s.push)
  const [code, setCode] = useState('')
  const [scanned, setScanned] = useState<{ orderId: number; label: string } | null>(null)

  const submit = async (): Promise<void> => {
    const raw = code.trim()
    if (!raw) return
    try {
      const found = await window.api.scanProductionOrder(raw)
      if (!found) {
        pushToast('error', 'هذا الكود لا يخص أمر إنتاج')
        setScanned(null)
        return
      }
      setCode('')
      setScanned({ orderId: found.orderId, label: `${found.orderNumber} — ${found.customerName}` })
      pushToast('success', `${found.orderNumber}: ${found.nextActionLabel}`)
      onOpen(found.orderId)
    } catch (err) {
      pushToast('error', errorMessage(err))
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-64">
        <Input
          label="امسح باركود كارت الأمر"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
        />
      </div>
      <Button size="sm" variant="secondary" onClick={() => void submit()}>
        فتح الأمر
      </Button>
      {scanned && (
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              await window.api.printProductionJobCard(scanned.orderId)
            } catch (err) {
              pushToast('error', errorMessage(err))
            }
          }}
        >
          <FileText className="ml-1 h-3.5 w-3.5" />
          طباعة كارت {scanned.label.split(' —')[0]}
        </Button>
      )}
    </div>
  )
}

/** قائمة أوامر مختصرة تُستخدم في اللوحة والاختيار في باقي التبويبات. */
function OrderRowLine({
  row,
  onOpen
}: {
  row: FloorOrderRowDto
  onOpen: (id: number) => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={() => onOpen(row.id)}
      className="w-full text-right rounded-[10px] border border-border bg-surface px-3 py-2 hover:bg-surface-subtle transition-colors"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] font-semibold text-text tabular-nums">{row.orderNumber}</span>
          <StatusChip status={row.status} />
        </div>
        <div className="flex items-center gap-3 text-[11.5px] text-text-muted tabular-nums">
          <span>{row.customerName}</span>
          <span dir="ltr">{row.dueDate}</span>
          {row.daysLate > 0 && (
            <span className="text-danger font-semibold">
              {t('floor.board.daysLate', { days: row.daysLate })}
            </span>
          )}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-text-subtle">
        <span>{t('floor.board.issuedPct', { pct: Math.round(row.issuedPctInt / 100) })}</span>
        {row.waitingReason && (
          <span className="text-warn">
            {t(`floor.board.${row.waitingReason === 'no_issue' ? 'waitingNoIssue' : 'waitingShortfall'}`)}
          </span>
        )}
      </div>
    </button>
  )
}

function BoardTab({ onOpen }: { onOpen: (id: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const boardQ = useQuery({ queryKey: ['floor-board'], queryFn: () => window.api.getFloorBoard() })
  const board: FloorBoardDto | undefined = boardQ.data

  if (boardQ.isLoading) {
    return <div className="text-[12px] text-text-muted">{t('common.loading')}</div>
  }
  if (boardQ.isError || !board) {
    return <div className="text-[12px] text-danger">{t('floor.loadError')}</div>
  }

  const lists: Array<{ key: string; title: string; hint: string; rows: FloorOrderRowDto[] }> = [
    { key: 'overdue', title: t('floor.board.overdueTitle'), hint: t('floor.board.overdueHint'), rows: board.overdue },
    { key: 'onMachine', title: t('floor.board.onMachineTitle'), hint: t('floor.board.onMachineHint'), rows: board.onMachine },
    { key: 'waiting', title: t('floor.board.waitingTitle'), hint: t('floor.board.waitingHint'), rows: board.waitingMaterials },
    { key: 'finishing', title: t('floor.board.finishingTitle'), hint: t('floor.board.finishingHint'), rows: board.finishing }
  ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          title={t('floor.kpi.overdue')}
          subtitle={t('floor.kpi.overdueSub')}
          value={board.counts.overdue}
          accentClass={board.counts.overdue > 0 ? 'text-danger' : 'text-text'}
          icon={<AlertTriangle size={15} />}
        />
        <KpiCard
          title={t('floor.kpi.onMachine')}
          subtitle={t('floor.kpi.onMachineSub')}
          value={board.counts.onMachine}
          icon={<Factory size={15} />}
        />
        <KpiCard
          title={t('floor.kpi.waitingMaterials')}
          subtitle={t('floor.kpi.waitingMaterialsSub')}
          value={board.counts.waitingMaterials}
          accentClass={board.counts.waitingMaterials > 0 ? 'text-warn' : 'text-text'}
          icon={<PackageMinus size={15} />}
        />
        <KpiCard
          title={t('floor.kpi.finishing')}
          subtitle={t('floor.kpi.finishingSub')}
          value={board.counts.finishing}
          icon={<CheckCircle2 size={15} />}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {lists.map((list) => (
          <Section key={list.key} title={list.title} hint={list.hint}>
            {list.rows.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-[12px] text-text-muted">
                {t('floor.board.empty')}
              </div>
            ) : (
              <div className="space-y-2">
                {list.rows.map((row) => (
                  <OrderRowLine key={row.id} row={row} onOpen={onOpen} />
                ))}
              </div>
            )}
          </Section>
        ))}
      </div>
    </div>
  )
}

function OrdersTab({ onOpen }: { onOpen: (id: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const ordersQ = useQuery({
    queryKey: ['production-orders'],
    queryFn: () => window.api.listProductionOrders()
  })

  const rows = useMemo(() => {
    const list: ProductionOrderDto[] = ordersQ.data ?? []
    const q = search.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (o) => o.orderNumber.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q)
    )
  }, [ordersQ.data, search])

  if (ordersQ.isLoading) return <div className="text-[12px] text-text-muted">{t('common.loading')}</div>

  return (
    <Section
      title={t('floor.orders.title')}
      hint={t('floor.orders.hint')}
      actions={
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('floor.orders.searchPlaceholder')}
          className="w-56"
        />
      }
    >
      {rows.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-border px-3 py-6 text-center text-[12.5px] text-text-muted">
          {t('floor.orders.empty')}
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((order) => (
            <button
              key={order.id}
              type="button"
              onClick={() => onOpen(order.id)}
              className="w-full text-right rounded-[10px] border border-border bg-surface px-3 py-2 hover:bg-surface-subtle transition-colors"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-semibold text-text tabular-nums">{order.orderNumber}</span>
                  <StatusChip status={canonicalFloorStatus(order.status)} />
                </div>
                <div className="flex items-center gap-3 text-[11.5px] text-text-muted tabular-nums">
                  <span>{order.customerName}</span>
                  <span>{t(`departments.${order.department}`)}</span>
                  <span dir="ltr">{order.dueDate}</span>
                  <span>{order.qty}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </Section>
  )
}

function VarianceTable({ variance }: { variance: OrderVarianceDto }): JSX.Element {
  const { t } = useTranslation()
  const label = (category: string) => t(`floor.variance.${category}`)
  return (
    <div className="overflow-hidden rounded-[10px] border border-border">
      <table className="w-full text-[12px]">
        <thead className="bg-surface-muted text-text-muted">
          <tr>
            <th className="px-2 py-1.5 text-right font-medium">{t('floor.variance.bucket')}</th>
            <th className="px-2 py-1.5 text-right font-medium">{t('floor.variance.estimated')}</th>
            <th className="px-2 py-1.5 text-right font-medium">{t('floor.variance.actual')}</th>
            <th className="px-2 py-1.5 text-right font-medium">{t('floor.variance.variance')}</th>
            <th className="px-2 py-1.5 text-right font-medium">{t('floor.variance.pct')}</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {variance.lines.map((line) => (
            <tr key={line.category} className="border-t border-border">
              <td className="px-2 py-1.5">{label(line.category)}</td>
              <td className="px-2 py-1.5" dir="ltr">{money(line.estimatedInt)}</td>
              <td className="px-2 py-1.5" dir="ltr">{money(line.actualInt)}</td>
              <td className={`px-2 py-1.5 ${line.over ? 'text-danger' : 'text-success'}`} dir="ltr">
                {money(line.varianceInt)}
              </td>
              <td className={`px-2 py-1.5 ${line.over ? 'text-danger' : 'text-success'}`} dir="ltr">
                {formatVariancePctInt(line.variancePctInt)}
              </td>
            </tr>
          ))}
          <tr className="border-t border-border bg-surface-subtle font-semibold">
            <td className="px-2 py-1.5">{t('floor.variance.total')}</td>
            <td className="px-2 py-1.5" dir="ltr">{money(variance.estimatedInt)}</td>
            <td className="px-2 py-1.5" dir="ltr">{money(variance.actualInt)}</td>
            <td className={`px-2 py-1.5 ${variance.overBudget ? 'text-danger' : 'text-success'}`} dir="ltr">
              {money(variance.varianceInt)}
            </td>
            <td className={`px-2 py-1.5 ${variance.overBudget ? 'text-danger' : 'text-success'}`} dir="ltr">
              {variance.variancePctInt === null ? '—' : formatVariancePctInt(variance.variancePctInt)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function OrderDrawer({
  orderId,
  onClose
}: {
  orderId: number | null
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [approvalType, setApprovalType] = useState<'customer' | 'manager'>('customer')
  const [approverName, setApproverName] = useState('')
  const [approvalNote, setApprovalNote] = useState('')

  const detailQ = useQuery({
    queryKey: ['floor-order', orderId],
    queryFn: () => window.api.getFloorOrderDetail(orderId as number),
    enabled: orderId !== null
  })
  const detail: OrderFloorDetailDto | undefined = detailQ.data

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['floor-order', orderId] })
    await qc.invalidateQueries({ queryKey: ['floor-board'] })
    await qc.invalidateQueries({ queryKey: ['production-orders'] })
  }

  const transitionMut = useMutation({
    mutationFn: (nextStatus: FloorStatus) =>
      window.api.transitionFloorStatus({ orderId: orderId as number, nextStatus, note: '' }),
    onSuccess: async () => {
      pushToast('success', t('floor.statusUpdated'))
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const approvalMut = useMutation({
    mutationFn: () =>
      window.api.recordFloorApproval({
        orderId: orderId as number,
        approvalType,
        approverName: approverName.trim(),
        note: approvalNote,
        approveOrder: true
      }),
    onSuccess: async () => {
      pushToast('success', t('floor.approval.saved'))
      setApproverName('')
      setApprovalNote('')
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const revokeMut = useMutation({
    mutationFn: (approvalId: number) =>
      window.api.revokeFloorApproval({ approvalId, note: '' }),
    onSuccess: async () => {
      pushToast('success', t('floor.approval.revoked'))
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const closeMut = useMutation({
    mutationFn: () => window.api.closeFloorOrder({ orderId: orderId as number, note: '' }),
    onSuccess: async () => {
      pushToast('success', t('floor.variance.closed'))
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const status = detail?.order.status
  const canClose =
    detail !== undefined &&
    !detail.variance.closedAt &&
    (detail.order.status === 'finishing' || detail.order.status === 'delivered')

  return (
    <Drawer
      open={orderId !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={detail ? detail.order.orderNumber : t('floor.drawer.title')}
      description={detail ? `${detail.order.customerName} · ${t(`departments.${detail.order.department}`)}` : undefined}
      side="left"
    >
      {detailQ.isLoading && <div className="text-[12px] text-text-muted">{t('common.loading')}</div>}
      {detail && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={detail.order.status} />
            <span className="text-[11.5px] text-text-muted">
              {t('floor.drawer.qty')}: <span className="tabular-nums">{detail.order.qty}</span>
            </span>
            <span className="text-[11.5px] text-text-muted" dir="ltr">
              {detail.order.dueDate}
            </span>
            {detail.hasActiveApproval ? (
              <span className="text-[11.5px] text-success">{t('floor.approval.approved')}</span>
            ) : (
              <span className="text-[11.5px] text-warn">{t('floor.approval.notApproved')}</span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {status === 'draft' && detail.hasActiveApproval && (
              <Button onClick={() => transitionMut.mutate('approved')} disabled={transitionMut.isPending}>
                {t('floor.actions.approve')}
              </Button>
            )}
            {status === 'approved' && (
              <Button onClick={() => transitionMut.mutate('on_machine')} disabled={transitionMut.isPending}>
                {t('floor.actions.start')}
              </Button>
            )}
            {status === 'on_machine' && (
              <Button onClick={() => transitionMut.mutate('finishing')} disabled={transitionMut.isPending}>
                {t('floor.actions.finish')}
              </Button>
            )}
            {status === 'finishing' && (
              <>
                <Button onClick={() => transitionMut.mutate('delivered')} disabled={transitionMut.isPending}>
                  {t('floor.actions.deliver')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => transitionMut.mutate('on_machine')}
                  disabled={transitionMut.isPending}
                >
                  {t('floor.actions.backToMachine')}
                </Button>
              </>
            )}
            {status !== 'delivered' && status !== 'cancelled' && !detail.variance.closedAt && (
              <Button
                variant="secondary"
                onClick={() => transitionMut.mutate('cancelled')}
                disabled={transitionMut.isPending}
              >
                {t('floor.actions.cancel')}
              </Button>
            )}
          </div>

          <Section title={t('floor.approval.title')} hint={t('floor.approval.hint')}>
            {detail.approvals.length === 0 ? (
              <div className="text-[12px] text-text-muted">{t('floor.approval.none')}</div>
            ) : (
              <div className="space-y-2">
                {detail.approvals.map((approval) => (
                  <div
                    key={approval.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border px-3 py-2"
                  >
                    <div className="text-[12px]">
                      <span className="font-semibold text-text">{approval.approverName}</span>
                      <span className="text-text-muted">
                        {' · '}
                        {t(`floor.approval.${approval.approvalType}`)}
                      </span>
                      <div className="text-[11px] text-text-subtle tabular-nums" dir="ltr">
                        {approval.approvedAt.slice(0, 16).replace('T', ' ')}
                      </div>
                    </div>
                    {approval.active ? (
                      <Button
                        variant="secondary"
                        onClick={() => revokeMut.mutate(approval.id)}
                        disabled={revokeMut.isPending}
                      >
                        {t('floor.actions.revoke')}
                      </Button>
                    ) : (
                      <span className="text-[11px] text-text-subtle">{t('floor.approval.inactive')}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {status === 'draft' || status === 'approved' ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-text-muted">{t('floor.approval.type')}</span>
                  <Select
                    value={approvalType}
                    onChange={(e) => setApprovalType(e.target.value as 'customer' | 'manager')}
                  >
                    <option value="customer">{t('floor.approval.customer')}</option>
                    <option value="manager">{t('floor.approval.manager')}</option>
                  </Select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-text-muted">{t('floor.approval.approverName')}</span>
                  <Input value={approverName} onChange={(e) => setApproverName(e.target.value)} />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[11px] text-text-muted">{t('floor.approval.note')}</span>
                  <Input value={approvalNote} onChange={(e) => setApprovalNote(e.target.value)} />
                </label>
                <div className="col-span-2 flex justify-end">
                  <Button
                    onClick={() => approvalMut.mutate()}
                    disabled={approvalMut.isPending || approverName.trim().length < 2}
                  >
                    {t('floor.approval.save')}
                  </Button>
                </div>
              </div>
            ) : null}
          </Section>

          <Section title={t('floor.timeline.title')} hint={t('floor.timeline.hint')}>
            {detail.events.length === 0 ? (
              <div className="text-[12px] text-text-muted">{t('floor.timeline.empty')}</div>
            ) : (
              <ol className="space-y-2">
                {detail.events.map((event) => (
                  <li key={event.id} className="flex items-start gap-2 text-[12px]">
                    <span className="mt-1 h-2 w-2 rounded-full bg-primary shrink-0" />
                    <div>
                      <div>
                        <span className="text-text-muted">{t(`floor.status.${event.toStatus}`)}</span>
                        <span className="text-text-subtle"> · {event.actorName}</span>
                      </div>
                      <div className="text-[11px] text-text-subtle tabular-nums" dir="ltr">
                        {event.createdAt.slice(0, 16).replace('T', ' ')}
                      </div>
                      {event.note && <div className="text-[11.5px] text-text-muted">{event.note}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section title={t('floor.variance.title')} hint={t('floor.variance.hint')}>
            <VarianceTable variance={detail.variance} />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-text-muted">
              <span>
                {t('floor.variance.issuesCount', { count: detail.variance.materialIssueCount })} ·{' '}
                {t('floor.variance.ticketsCount', { count: detail.variance.ticketCount })}
              </span>
              {detail.variance.closedAt ? (
                <span className="text-success">{t('floor.variance.isClosed')}</span>
              ) : canClose ? (
                <Button onClick={() => closeMut.mutate()} disabled={closeMut.isPending}>
                  <Scale size={14} /> {t('floor.actions.close')}
                </Button>
              ) : (
                <span>{t('floor.variance.notClosed')}</span>
              )}
            </div>
          </Section>
        </div>
      )}
    </Drawer>
  )
}

function OrderSelect({
  value,
  onChange
}: {
  value: number | null
  onChange: (id: number | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  const ordersQ = useQuery({
    queryKey: ['production-orders'],
    queryFn: () => window.api.listProductionOrders()
  })
  return (
    <Select
      value={value === null ? '' : String(value)}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      className="w-72"
    >
      <option value="">{t('floor.selectOrder')}</option>
      {(ordersQ.data ?? []).map((order) => (
        <option key={order.id} value={order.id}>
          {order.orderNumber} — {order.customerName}
        </option>
      ))}
    </Select>
  )
}

function MaterialsTab({
  orderId,
  setOrderId
}: {
  orderId: number | null
  setOrderId: (id: number | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = new Date().toISOString().slice(0, 10)
  const [issueDate, setIssueDate] = useState(today)
  const [itemId, setItemId] = useState('')
  const [qty, setQty] = useState('')
  const [ownerType, setOwnerType] = useState<'own' | 'customer'>('own')
  const [lines, setLines] = useState<Array<{ itemId: number; itemName: string; qty: number }>>([])

  const itemsQ = useQuery({ queryKey: ['items'], queryFn: () => window.api.listItems() })
  const detailQ = useQuery({
    queryKey: ['floor-order', orderId],
    queryFn: () => window.api.getFloorOrderDetail(orderId as number),
    enabled: orderId !== null
  })

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['floor-order', orderId] })
    await qc.invalidateQueries({ queryKey: ['floor-board'] })
    await qc.invalidateQueries({ queryKey: ['items'] })
  }

  const createMut = useMutation({
    mutationFn: () =>
      window.api.createFloorIssue({
        orderId: orderId as number,
        issueDate,
        notes: '',
        lines: lines.map((line) => ({
          itemId: line.itemId,
          qty: line.qty,
          ownerType,
          locationCode: 'MAIN',
          note: ''
        }))
      }),
    onSuccess: async () => {
      pushToast('success', t('floor.materials.created'))
      setLines([])
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const postMut = useMutation({
    mutationFn: (issueId: number) => window.api.postFloorIssue(issueId),
    onSuccess: async () => {
      pushToast('success', t('floor.materials.posted'))
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const cancelMut = useMutation({
    mutationFn: (issueId: number) => window.api.cancelFloorIssue(issueId),
    onSuccess: async () => {
      pushToast('success', t('floor.materials.cancelled'))
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const items = itemsQ.data ?? []
  const detail = detailQ.data

  const addLine = () => {
    const item = items.find((i) => i.id === Number(itemId))
    const value = Number(qty)
    if (!item || !Number.isFinite(value) || value <= 0) return
    setLines((prev) => [...prev, { itemId: item.id, itemName: item.name, qty: value }])
    setItemId('')
    setQty('')
  }

  return (
    <div className="space-y-4">
      <Section
        title={t('floor.materials.title')}
        hint={t('floor.materials.hint')}
        actions={<OrderSelect value={orderId} onChange={setOrderId} />}
      >
        {orderId === null ? (
          <div className="text-[12px] text-text-muted">{t('floor.needOrder')}</div>
        ) : (
          <div className="space-y-3">
            {detail && (
              <div className="rounded-[10px] bg-surface-subtle px-3 py-2 text-[11.5px] text-text-muted">
                {t('floor.materials.summary', {
                  issued: money(detail.material.issuedInt),
                  estimated: money(detail.material.estimatedInt),
                  pct: Math.round(detail.material.issuedPctInt / 100)
                })}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <label className="space-y-1">
                <span className="text-[11px] text-text-muted">{t('floor.materials.issueDate')}</span>
                <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-text-muted">{t('floor.materials.item')}</span>
                <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
                  <option value="">—</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.unit})
                    </option>
                  ))}
                </Select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-text-muted">{t('floor.materials.qty')}</span>
                <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-text-muted">{t('floor.materials.ownerType')}</span>
                <Select value={ownerType} onChange={(e) => setOwnerType(e.target.value as 'own' | 'customer')}>
                  <option value="own">{t('floor.materials.own')}</option>
                  <option value="customer">{t('floor.materials.customer')}</option>
                </Select>
              </label>
            </div>
            <div className="flex justify-end">
              <Button variant="secondary" onClick={addLine} disabled={!itemId || !qty}>
                {t('floor.materials.addLine')}
              </Button>
            </div>

            {lines.length > 0 && (
              <div className="space-y-1 rounded-[10px] border border-border px-3 py-2">
                {lines.map((line, index) => (
                  <div key={`${line.itemId}-${index}`} className="flex items-center justify-between text-[12px]">
                    <span>{line.itemName}</span>
                    <span className="tabular-nums">{line.qty}</span>
                  </div>
                ))}
                <div className="flex justify-end pt-1">
                  <Button onClick={() => createMut.mutate()} disabled={createMut.isPending}>
                    {t('floor.materials.createIssue')}
                  </Button>
                </div>
              </div>
            )}

            {detail && detail.issues.length === 0 && (
              <div className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-[12px] text-text-muted">
                {t('floor.materials.empty')}
              </div>
            )}
            {detail?.issues.map((issue) => (
              <div key={issue.id} className="rounded-[10px] border border-border px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12px]">
                    <span className="font-semibold tabular-nums">{issue.issueNumber}</span>
                    <span className="text-text-muted"> · </span>
                    <span className="text-text-muted tabular-nums" dir="ltr">{issue.issueDate}</span>
                    <span className="text-text-subtle"> · </span>
                    <span className="text-text-subtle">{t(`floor.materials.status.${issue.status}`)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11.5px] text-text-muted tabular-nums">
                      {t('floor.materials.actual')}: {money(issue.totalActualInt)}
                    </span>
                    {issue.status === 'draft' && (
                      <>
                        <Button onClick={() => postMut.mutate(issue.id)} disabled={postMut.isPending}>
                          {t('floor.materials.post')}
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => cancelMut.mutate(issue.id)}
                          disabled={cancelMut.isPending}
                        >
                          {t('floor.materials.cancelIssue')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-1 space-y-0.5">
                  {issue.lines.map((line) => (
                    <div key={line.id} className="flex items-center justify-between text-[11.5px] text-text-muted">
                      <span>{line.itemName}</span>
                      <span className="tabular-nums">
                        {formatQty(line.qtyInt, 0)} {line.unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  )
}

function TicketsTab({
  orderId,
  setOrderId
}: {
  orderId: number | null
  setOrderId: (id: number | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = new Date().toISOString().slice(0, 10)
  const [workerName, setWorkerName] = useState('')
  const [stage, setStage] = useState('')
  const [workDate, setWorkDate] = useState(today)
  const [minutes, setMinutes] = useState('')
  const [pieces, setPieces] = useState('')
  const [hourlyCost, setHourlyCost] = useState('')
  const [pieceRate, setPieceRate] = useState('')

  const detailQ = useQuery({
    queryKey: ['floor-order', orderId],
    queryFn: () => window.api.getFloorOrderDetail(orderId as number),
    enabled: orderId !== null
  })
  const detail = detailQ.data

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['floor-order', orderId] })
    await qc.invalidateQueries({ queryKey: ['floor-board'] })
  }

  const createMut = useMutation({
    mutationFn: () =>
      window.api.createFloorTicket({
        orderId: orderId as number,
        workerName: workerName.trim(),
        department: (detail?.order.department ?? 'silk_screen') as never,
        stage,
        workDate,
        minutes: Number(minutes) || 0,
        pieces: Number(pieces) || 0,
        hourlyCost: Number(hourlyCost) || 0,
        pieceRate: Number(pieceRate) || 0
      }),
    onSuccess: async () => {
      pushToast('success', t('floor.tickets.saved'))
      setMinutes('')
      setPieces('')
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const deleteMut = useMutation({
    mutationFn: (ticketId: number) => window.api.deleteFloorTicket(ticketId),
    onSuccess: async () => {
      pushToast('success', t('floor.tickets.deleted'))
      await refresh()
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  return (
    <Section
      title={t('floor.tickets.title')}
      hint={t('floor.tickets.hint')}
      actions={<OrderSelect value={orderId} onChange={setOrderId} />}
    >
      {orderId === null ? (
        <div className="text-[12px] text-text-muted">{t('floor.needOrder')}</div>
      ) : (
        <div className="space-y-3">
          {detail && (
            <div className="rounded-[10px] bg-surface-subtle px-3 py-2 text-[11.5px] text-text-muted">
              {t('floor.tickets.summary', {
                estimated: detail.time.estimatedMinutes,
                actual: detail.time.actualMinutes,
                pct:
                  detail.time.estimatedMinutes > 0
                    ? Math.round(detail.time.actualVsEstimatedPctInt / 100)
                    : 0
              })}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.worker')}</span>
              <Input value={workerName} onChange={(e) => setWorkerName(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.stage')}</span>
              <Input value={stage} onChange={(e) => setStage(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.date')}</span>
              <Input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.minutes')}</span>
              <Input value={minutes} onChange={(e) => setMinutes(e.target.value)} inputMode="numeric" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.pieces')}</span>
              <Input value={pieces} onChange={(e) => setPieces(e.target.value)} inputMode="numeric" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.hourlyCost')}</span>
              <Input value={hourlyCost} onChange={(e) => setHourlyCost(e.target.value)} inputMode="decimal" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('floor.tickets.pieceRate')}</span>
              <Input value={pieceRate} onChange={(e) => setPieceRate(e.target.value)} inputMode="decimal" />
            </label>
            <div className="flex items-end">
              <Button
                onClick={() => createMut.mutate()}
                disabled={createMut.isPending || workerName.trim().length < 2}
                className="w-full"
              >
                <Clock size={14} /> {t('floor.tickets.add')}
              </Button>
            </div>
          </div>

          {detail && detail.tickets.length === 0 && (
            <div className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-[12px] text-text-muted">
              {t('floor.tickets.empty')}
            </div>
          )}
          {detail && detail.tickets.length > 0 && (
            <div className="overflow-hidden rounded-[10px] border border-border">
              <table className="w-full text-[12px]">
                <thead className="bg-surface-muted text-text-muted">
                  <tr>
                    <th className="px-2 py-1.5 text-right font-medium">{t('floor.tickets.worker')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('floor.tickets.stage')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('floor.tickets.date')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('floor.tickets.minutes')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('floor.tickets.pieces')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('floor.tickets.cost')}</th>
                    <th className="px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {detail.tickets.map((ticket) => (
                    <tr key={ticket.id} className="border-t border-border">
                      <td className="px-2 py-1.5">{ticket.workerName}</td>
                      <td className="px-2 py-1.5">{ticket.stage || '—'}</td>
                      <td className="px-2 py-1.5" dir="ltr">{ticket.workDate}</td>
                      <td className="px-2 py-1.5">{ticket.minutes}</td>
                      <td className="px-2 py-1.5">{ticket.pieces}</td>
                      <td className="px-2 py-1.5" dir="ltr">{money(ticket.laborCostInt)}</td>
                      <td className="px-2 py-1.5 text-left">
                        <button
                          type="button"
                          className="text-[11px] text-danger hover:underline"
                          onClick={() => deleteMut.mutate(ticket.id)}
                        >
                          {t('common.delete')}
                        </button>
                      </td>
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

function VarianceTab({
  orderId,
  setOrderId
}: {
  orderId: number | null
  setOrderId: (id: number | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const varianceQ = useQuery({
    queryKey: ['floor-variance', orderId],
    queryFn: () => window.api.getFloorVariance(orderId as number),
    enabled: orderId !== null
  })
  const closeMut = useMutation({
    mutationFn: () => window.api.closeFloorOrder({ orderId: orderId as number, note: '' }),
    onSuccess: async () => {
      pushToast('success', t('floor.variance.closed'))
      await qc.invalidateQueries({ queryKey: ['floor-variance', orderId] })
      await qc.invalidateQueries({ queryKey: ['floor-order', orderId] })
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const printMut = useMutation({
    mutationFn: () => window.api.printFloorVariance(orderId as number),
    onSuccess: (res) => {
      if (!res.canceled) pushToast('success', t('floor.variance.printed'))
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const exportMut = useMutation({
    mutationFn: () => window.api.exportFloorVarianceXlsx(orderId as number),
    onSuccess: (res) => {
      if (!res.canceled) pushToast('success', t('floor.variance.exported'))
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const variance = varianceQ.data
  return (
    <Section
      title={t('floor.variance.title')}
      hint={t('floor.variance.hintLong')}
      actions={<OrderSelect value={orderId} onChange={setOrderId} />}
    >
      {orderId === null ? (
        <div className="text-[12px] text-text-muted">{t('floor.needOrder')}</div>
      ) : variance ? (
        <div className="space-y-2">
          <VarianceTable variance={variance} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-text-muted">
            <span>
              {t('floor.variance.issuesCount', { count: variance.materialIssueCount })} ·{' '}
              {t('floor.variance.ticketsCount', { count: variance.ticketCount })}
            </span>
            <span className="flex items-center gap-2">
              {variance.closedAt ? (
                <span className="text-success">{t('floor.variance.isClosed')}</span>
              ) : variance.status === 'finishing' || variance.status === 'delivered' ? (
                <Button onClick={() => closeMut.mutate()} disabled={closeMut.isPending}>
                  <Scale size={14} /> {t('floor.actions.close')}
                </Button>
              ) : (
                <span>{t('floor.variance.notClosed')}</span>
              )}
              <Button variant="secondary" onClick={() => printMut.mutate()} disabled={printMut.isPending}>
                <FileText size={14} /> {t('floor.variance.print')}
              </Button>
              <Button variant="secondary" onClick={() => exportMut.mutate()} disabled={exportMut.isPending}>
                <TableIcon size={14} /> {t('floor.variance.exportXlsx')}
              </Button>
            </span>
          </div>
        </div>
      ) : (
        <div className="text-[12px] text-text-muted">{t('common.loading')}</div>
      )}
    </Section>
  )
}


/**
 * الزمن القياسي والكفاءة (حل 23): لكل مرحلة زمن قياسي للقطعة وزمن تجهيز
 * للأمر، والكفاءة = المتوقع ÷ الفعلي من تذاكر الوقت.
 */
function EfficiencyTab(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = new Date().toISOString().slice(0, 10)
  const monthAgo = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
  const [fromDate, setFromDate] = useState(monthAgo)
  const [toDate, setToDate] = useState(today)
  const [department, setDepartment] = useState('silk_screen')
  const [stage, setStage] = useState('')
  const [perPiece, setPerPiece] = useState('')
  const [perOrder, setPerOrder] = useState('')

  const standardsQ = useQuery({ queryKey: ['labor-standards'], queryFn: () => window.api.listLaborStandards() })
  const reportQ = useQuery({
    queryKey: ['labor-efficiency', fromDate, toDate],
    queryFn: () => window.api.getLaborEfficiency({ fromDate, toDate })
  })

  const save = useMutation({
    mutationFn: () =>
      window.api.saveLaborStandard({
        department,
        stage: stage.trim(),
        standardMinutesPerPiece: Number(perPiece || 0),
        standardMinutesPerOrder: Number(perOrder || 0)
      }),
    onSuccess: async () => {
      pushToast('success', t('floor.efficiency.saved'))
      await qc.invalidateQueries({ queryKey: ['labor-standards'] })
      await qc.invalidateQueries({ queryKey: ['labor-efficiency'] })
    },
    onError: (err) => pushToast('error', errorMessage(err))
  })

  const pct = (x: number | null): string => (x === null ? '—' : `${(x / 100).toFixed(1)}%`)

  return (
    <div className="space-y-4">
      <Section title={t('floor.efficiency.title')} description={t('floor.efficiency.subtitle')}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Input label={t('floor.efficiency.from')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input label={t('floor.efficiency.to')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <Select label={t('floor.efficiency.department')} value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="silk_screen">{t('departments.silk_screen')}</option>
            <option value="dtf">DTF</option>
            <option value="lc">{t('departments.lc')}</option>
            <option value="sewing">{t('departments.sewing')}</option>
          </Select>
          <Input label={t('floor.efficiency.stage')} value={stage} onChange={(e) => setStage(e.target.value)} />
          <div className="flex items-end">
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {t('common.save')}
            </Button>
          </div>
          <Input label={t('floor.efficiency.perPiece')} value={perPiece} onChange={(e) => setPerPiece(e.target.value)} inputMode="decimal" />
          <Input label={t('floor.efficiency.perOrder')} value={perOrder} onChange={(e) => setPerOrder(e.target.value)} inputMode="decimal" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-text-muted">
          {(standardsQ.data ?? []).map((std) => (
            <span key={std.id} className="rounded border border-border px-2 py-1">
              {std.department} / {std.stage}: {(std.standardMinutesPerPieceX1000 / 1000).toFixed(2)} {t('floor.efficiency.minPerPiece')} +{' '}
              {(std.standardMinutesPerOrderX1000 / 1000).toFixed(0)} {t('floor.efficiency.minPerOrder')}
            </span>
          ))}
        </div>
      </Section>

      <Section title={t('floor.efficiency.report')} description={t('floor.efficiency.reportHint')}>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="bg-surface-muted text-text-muted">
              <tr>
                <th className="px-2 py-1.5 text-right font-medium">{t('floor.efficiency.worker')}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t('floor.efficiency.stage')}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t('floor.efficiency.pieces')}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t('floor.efficiency.actual')}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t('floor.efficiency.standard')}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t('floor.efficiency.efficiency')}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {(reportQ.data?.rows ?? []).map((row, idx) => (
                <tr key={`${row.workerName}-${row.stage}-${idx}`} className="border-t border-border">
                  <td className="px-2 py-1.5">{row.workerName}</td>
                  <td className="px-2 py-1.5">{row.stage}</td>
                  <td className="px-2 py-1.5" dir="ltr">{formatQty(row.pieces)}</td>
                  <td className="px-2 py-1.5" dir="ltr">{row.actualMinutes}</td>
                  <td className="px-2 py-1.5" dir="ltr">{row.standardMinutes ?? '—'}</td>
                  <td
                    className={`px-2 py-1.5 ${row.efficiencyPctX10000 !== null && row.efficiencyPctX10000 < 10000 ? 'text-danger' : 'text-success'}`}
                    dir="ltr"
                  >
                    {pct(row.efficiencyPctX10000)}
                  </td>
                </tr>
              ))}
              {reportQ.data && reportQ.data.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-2 py-3 text-center text-text-muted">
                    {t('floor.efficiency.empty')}
                  </td>
                </tr>
              ) : null}
            </tbody>
            {reportQ.data ? (
              <tfoot>
                <tr className="border-t border-border bg-surface-subtle font-semibold">
                  <td className="px-2 py-1.5" colSpan={2}>{t('floor.efficiency.total')}</td>
                  <td className="px-2 py-1.5" dir="ltr">{formatQty(reportQ.data.totals.pieces)}</td>
                  <td className="px-2 py-1.5" dir="ltr">{reportQ.data.totals.actualMinutes}</td>
                  <td className="px-2 py-1.5" dir="ltr">{reportQ.data.totals.standardMinutes}</td>
                  <td className="px-2 py-1.5" dir="ltr">{pct(reportQ.data.totals.efficiencyPctX10000)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </Section>
    </div>
  )
}

export function ProductionFloorPage(): JSX.Element {
  const { t } = useTranslation()
  const [tab, setTab] = useState('board')
  const [orderId, setOrderId] = useState<number | null>(null)
  const [drawerOrderId, setDrawerOrderId] = useState<number | null>(null)

  const openOrder = (id: number) => {
    setDrawerOrderId(id)
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('floor.title')} subtitle={t('floor.subtitle')} />
      <ScanOrderBar onOpen={openOrder} />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'board', label: t('floor.tabs.board'), icon: <Layers size={14} /> },
          { value: 'orders', label: t('floor.tabs.orders'), icon: <ClipboardList size={14} /> },
          { value: 'materials', label: t('floor.tabs.materials'), icon: <PackageMinus size={14} /> },
          { value: 'tickets', label: t('floor.tabs.tickets'), icon: <Clock size={14} /> },
          { value: 'variance', label: t('floor.tabs.variance'), icon: <Scale size={14} /> },
          { value: 'efficiency', label: t('floor.tabs.efficiency'), icon: <Clock size={14} /> }
        ]}
      >
        <TabContent value="board">
          <BoardTab onOpen={openOrder} />
        </TabContent>
        <TabContent value="orders">
          <OrdersTab onOpen={openOrder} />
        </TabContent>
        <TabContent value="materials">
          <MaterialsTab orderId={orderId} setOrderId={setOrderId} />
        </TabContent>
        <TabContent value="tickets">
          <TicketsTab orderId={orderId} setOrderId={setOrderId} />
        </TabContent>
        <TabContent value="variance">
          <VarianceTab orderId={orderId} setOrderId={setOrderId} />
        </TabContent>
        <TabContent value="efficiency">
          <EfficiencyTab />
        </TabContent>
      </Tabs>
      <OrderDrawer orderId={drawerOrderId} onClose={() => setDrawerOrderId(null)} />
    </div>
  )
}
