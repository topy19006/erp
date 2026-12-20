import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, PackageCheck, Plus, Undo2 } from 'lucide-react'
import type { CustodyOverviewDto } from '@main/modules/customers/custody'
import type { ItemDto, StockLocationDto } from '@shared/contracts'
import type { StockLocationCode } from '@shared/constants'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { Badge } from '@renderer/components/ui/Feedback'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatQty, formatDateTime } from '@renderer/lib/format'

type ActionKind = 'receipt' | 'issue' | 'return'

const MOVEMENT_KEY: Record<string, string> = {
  customer_receipt: 'custody.types.customerReceipt',
  issue_to_order: 'custody.types.issueToOrder',
  customer_return: 'custody.types.customerReturn',
  return_from_order: 'custody.types.returnFromOrder',
  waste: 'custody.types.waste'
}

export function CustodyTab({ partyId }: { partyId: number }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const [dialog, setDialog] = useState<ActionKind | null>(null)
  const [itemId, setItemId] = useState<number>(0)
  const [locationCode, setLocationCode] = useState<string>('MAIN')
  const [qty, setQty] = useState('')
  const [date, setDate] = useState('')
  const [description, setDescription] = useState('')
  const [orderId, setOrderId] = useState<number>(0)
  const [deliveryNoteNo, setDeliveryNoteNo] = useState('')

  const overviewQ = useQuery({
    queryKey: ['custody-overview', partyId],
    queryFn: () => window.api.getCustodyOverview(partyId)
  })
  const itemsQ = useQuery({
    queryKey: ['inventory-items'],
    queryFn: () => window.api.listItems()
  })
  const locationsQ = useQuery({
    queryKey: ['inventory-locations'],
    queryFn: () => window.api.listStockLocations()
  })

  const d: CustodyOverviewDto | undefined = overviewQ.data
  const items: ItemDto[] = itemsQ.data ?? []
  const locations: StockLocationDto[] = locationsQ.data ?? []

  const custodyItems = useMemo(
    () => (d ? d.balances.filter((b) => b.qtyInt > 0) : []),
    [d]
  )

  const receiptItems = useMemo(() => {
    const map = new Map<number, { itemId: number; itemName: string; unit: string; qtyInt: number }>()
    for (const b of custodyItems) {
      const existing = map.get(b.itemId)
      if (existing) existing.qtyInt += b.qtyInt
      else map.set(b.itemId, { itemId: b.itemId, itemName: b.itemName, unit: b.unit, qtyInt: b.qtyInt })
    }
    return Array.from(map.values())
  }, [custodyItems])

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['custody-overview', partyId] })
    void qc.invalidateQueries({ queryKey: ['customer-360', partyId] })
    void qc.invalidateQueries({ queryKey: ['inventory-balances'] })
    void qc.invalidateQueries({ queryKey: ['inventory-movements'] })
    void qc.invalidateQueries({ queryKey: ['inventory-custody'] })
  }

  const mutate = useMutation({
    mutationFn: async () => {
      const payloadQty = Number(qty)
      if (dialog === 'receipt') {
        await window.api.recordCustodyReceipt({
          partyId,
          itemId,
          locationCode: locationCode as StockLocationCode,
          qty: payloadQty,
          description,
          date: date || undefined,
          deliveryNoteNo
        })
      } else if (dialog === 'issue') {
        await window.api.issueCustodyToOrder({
          partyId,
          itemId,
          productionOrderId: orderId,
          locationCode: locationCode as StockLocationCode,
          qty: payloadQty,
          description: description || undefined,
          date: date || undefined
        })
      } else if (dialog === 'return') {
        await window.api.returnCustody({
          partyId,
          itemId,
          locationCode: locationCode as StockLocationCode,
          qty: payloadQty,
          reason: description || undefined,
          date: date || undefined
        })
      }
    },
    onSuccess: () => {
      pushToast('success', t('custody.savedOk'))
      setDialog(null)
      setQty('')
      setDescription('')
      setDate('')
      setDeliveryNoteNo('')
      invalidate()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  function openDialog(kind: ActionKind) {
    setDialog(kind)
    setQty('')
    setDescription('')
    setDate(new Date().toISOString().slice(0, 10))
    setDeliveryNoteNo('')
    setItemId(kind === 'receipt' ? (items[0]?.id ?? 0) : (receiptItems[0]?.itemId ?? 0))
    setLocationCode('MAIN')
    setOrderId(d?.orders.find((o) => o.status !== 'delivered')?.id ?? d?.orders[0]?.id ?? 0)
  }

  if (!d) {
    return <div className="p-4 text-sm text-text-muted">{t('common.loading')}</div>
  }

  const noCustomerLink = !d.customerId
  const selectedOrder = d.orders.find((o) => o.id === orderId)

  return (
    <div className="space-y-4">
      {d.totals.staleReceipts > 0 && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-container text-on-warning-container px-3 py-2 text-[13px]"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            {t('custody.staleWarning', {
              count: d.totals.staleReceipts,
              days: d.alertDays
            })}
          </span>
        </div>
      )}

      <Section
        title={t('custody.title')}
        hint={t('custody.hint')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => openDialog('receipt')} disabled={items.length === 0}>
              <Plus size={14} />
              {t('custody.newReceipt')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => openDialog('issue')}
              disabled={receiptItems.length === 0 || d.orders.length === 0}
            >
              <ArrowUpRight size={14} />
              {t('custody.issue')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => openDialog('return')}
              disabled={receiptItems.length === 0}
            >
              <Undo2 size={14} />
              {t('custody.return')}
            </Button>
          </div>
        }
      >
        {noCustomerLink ? (
          <p className="text-sm text-text-muted">{t('custody.noLinkYet')}</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-border bg-surface-subtle p-3">
              <div className="text-[11.5px] text-text-subtle">{t('custody.kpiRemaining')}</div>
              <div className="text-lg font-bold tabular-nums">{formatQty(d.totals.remainingInt)}</div>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle p-3">
              <div className="text-[11.5px] text-text-subtle">{t('custody.kpiOpen')}</div>
              <div className="text-lg font-bold tabular-nums">{d.totals.openReceipts}</div>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle p-3">
              <div className="text-[11.5px] text-text-subtle">{t('custody.kpiOldest')}</div>
              <div className="text-lg font-bold tabular-nums">
                {d.totals.oldestDays} <span className="text-xs font-medium">{t('custody.dayUnit')}</span>
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle p-3">
              <div className="text-[11.5px] text-text-subtle">{t('custody.kpiIssued')}</div>
              <div className="text-lg font-bold tabular-nums">{formatQty(d.totals.issuedInt)}</div>
            </div>
          </div>
        )}
      </Section>

      {!noCustomerLink && (
        <>
          <Section title={t('custody.receiptsTitle')} hint={t('custody.receiptsHint')}>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-[13px] text-right border-collapse">
                <thead>
                  <tr className="bg-surface-subtle text-text-muted border-b border-border">
                    <th className="p-2">{t('custody.colDate')}</th>
                    <th className="p-2">{t('custody.colItem')}</th>
                    <th className="p-2">{t('custody.colQty')}</th>
                    <th className="p-2">{t('custody.colOpen')}</th>
                    <th className="p-2">{t('custody.colDescription')}</th>
                    <th className="p-2">{t('custody.colDays')}</th>
                    <th className="p-2">{t('custody.colStatus')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.receipts.map((r) => (
                    <tr key={r.id} className={r.stale ? 'bg-warning-container/40' : undefined}>
                      <td className="p-2 tabular-nums whitespace-nowrap">
                        <span dir="ltr">{formatDateTime(r.receivedAt)}</span>
                      </td>
                      <td className="p-2">
                        {r.itemName}
                        <span className="text-text-subtle text-[11px]"> ({r.sku})</span>
                      </td>
                      <td className="p-2 tabular-nums">
                        {formatQty(r.qtyInt)} {r.unit}
                      </td>
                      <td className="p-2 tabular-nums font-semibold">
                        {formatQty(r.openQtyInt)} {r.unit}
                      </td>
                      <td className="p-2 max-w-[22rem] truncate" title={r.reason}>
                        {r.reason || '—'}
                      </td>
                      <td className="p-2 tabular-nums">{r.daysHeld}</td>
                      <td className="p-2">
                        {r.openQtyInt <= 0 ? (
                          <Badge tone="neutral">{t('custody.statusClosed')}</Badge>
                        ) : r.stale ? (
                          <Badge tone="warning">{t('custody.statusStale')}</Badge>
                        ) : (
                          <Badge tone="success">{t('custody.statusOpen')}</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                  {d.receipts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-4 text-center text-text-muted">
                        {t('custody.noReceipts')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title={t('custody.ledgerTitle')} hint={t('custody.ledgerHint')}>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-[13px] text-right border-collapse">
                <thead>
                  <tr className="bg-surface-subtle text-text-muted border-b border-border">
                    <th className="p-2">{t('custody.colDate')}</th>
                    <th className="p-2">{t('custody.colType')}</th>
                    <th className="p-2">{t('custody.colItem')}</th>
                    <th className="p-2">{t('custody.colQty')}</th>
                    <th className="p-2">{t('custody.colOrder')}</th>
                    <th className="p-2">{t('custody.colDescription')}</th>
                    <th className="p-2">{t('custody.colUser')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.movements.map((m) => (
                    <tr key={m.id}>
                      <td className="p-2 tabular-nums whitespace-nowrap">
                        <span dir="ltr">{formatDateTime(m.createdAt)}</span>
                      </td>
                      <td className="p-2">
                        <span className="inline-flex items-center gap-1">
                          {m.direction === 'in' ? (
                            <ArrowDownLeft size={14} className="text-success" />
                          ) : (
                            <ArrowUpRight size={14} className="text-danger" />
                          )}
                          {t(MOVEMENT_KEY[m.movementType] ?? 'custody.types.other')}
                        </span>
                      </td>
                      <td className="p-2">{m.itemName}</td>
                      <td className="p-2 tabular-nums font-semibold">
                        {formatQty(m.qtyInt)} {m.unit}
                      </td>
                      <td className="p-2 font-mono text-[12px]">
                        {m.orderNumber ? (
                          <span dir="ltr">{m.orderNumber}</span>
                        ) : (
                          <span className="text-text-subtle">—</span>
                        )}
                      </td>
                      <td className="p-2 max-w-[20rem] truncate" title={m.reason}>
                        {m.reason || '—'}
                      </td>
                      <td className="p-2 text-text-muted">{m.userName}</td>
                    </tr>
                  ))}
                  {d.movements.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-4 text-center text-text-muted">
                        {t('custody.noMovements')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title={t('custody.reconcileTitle')} hint={t('custody.reconcileHint')}>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-[13px] text-right border-collapse">
                <thead>
                  <tr className="bg-surface-subtle text-text-muted border-b border-border">
                    <th className="p-2">{t('custody.colItem')}</th>
                    <th className="p-2">{t('custody.received')}</th>
                    <th className="p-2">{t('custody.issued')}</th>
                    <th className="p-2">{t('custody.returned')}</th>
                    <th className="p-2">{t('custody.waste')}</th>
                    <th className="p-2">{t('custody.remaining')}</th>
                    <th className="p-2">{t('custody.colDiff')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.items.map((it) => (
                    <tr key={it.itemId} className={it.flagged ? 'bg-danger-container/40' : undefined}>
                      <td className="p-2">
                        {it.itemName}
                        <span className="text-text-subtle text-[11px]"> ({it.sku})</span>
                      </td>
                      <td className="p-2 tabular-nums">{formatQty(it.receivedInt)}</td>
                      <td className="p-2 tabular-nums">{formatQty(it.issuedInt)}</td>
                      <td className="p-2 tabular-nums">{formatQty(it.returnedInt)}</td>
                      <td className="p-2 tabular-nums">{formatQty(it.wasteInt)}</td>
                      <td className="p-2 tabular-nums font-semibold">{formatQty(it.remainingInt)}</td>
                      <td className="p-2 tabular-nums">
                        {it.flagged ? (
                          <Badge tone="danger">
                            {formatQty(it.diffInt)} {it.unit}
                          </Badge>
                        ) : (
                          <span className="text-text-subtle">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {d.items.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-4 text-center text-text-muted">
                        {t('custody.noMovements')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}

      <Modal
        open={dialog !== null}
        onOpenChange={(open) => setDialog(open ? dialog : null)}
        title={
          dialog === 'receipt'
            ? t('custody.newReceipt')
            : dialog === 'issue'
              ? t('custody.issueTitle')
              : t('custody.returnTitle')
        }
        description={dialog === 'issue' ? t('custody.issueHint') : undefined}
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            mutate.mutate()
          }}
        >
          {dialog === 'receipt' ? (
            <Select
              label={t('custody.colItem')}
              value={itemId || ''}
              onChange={(e) => setItemId(Number(e.target.value))}
              required
            >
              <option value="">{t('common.selectPlaceholder')}</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.sku})
                </option>
              ))}
            </Select>
          ) : (
            <Select
              label={t('custody.colItem')}
              value={itemId || ''}
              onChange={(e) => setItemId(Number(e.target.value))}
              required
            >
              <option value="">{t('common.selectPlaceholder')}</option>
              {receiptItems.map((i) => (
                <option key={i.itemId} value={i.itemId}>
                  {i.itemName} — {t('custody.available')} {formatQty(i.qtyInt)}
                </option>
              ))}
            </Select>
          )}

          {dialog === 'issue' && (
            <Select
              label={t('custody.colOrder')}
              value={orderId || ''}
              onChange={(e) => setOrderId(Number(e.target.value))}
              required
            >
              <option value="">{t('common.selectPlaceholder')}</option>
              {d.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderNumber} — {t(`departments.${o.department}`, { defaultValue: o.department })} —{' '}
                  {t(`productionStatus.${o.status}`, { defaultValue: o.status })}
                </option>
              ))}
            </Select>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t('custody.colQty')}
              type="number"
              step="0.001"
              min="0"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              required
            />
            <Input
              label={t('custody.colDate')}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <Select
            label={t('custody.colLocation')}
            value={locationCode}
            onChange={(e) => setLocationCode(e.target.value)}
          >
            {locations.map((l) => (
              <option key={l.id} value={l.code}>
                {l.nameAr}
              </option>
            ))}
          </Select>

          {dialog === 'receipt' && (
            <Input
              label={t('custody.colNote')}
              value={deliveryNoteNo}
              onChange={(e) => setDeliveryNoteNo(e.target.value)}
            />
          )}

          <Input
            label={dialog === 'issue' ? t('custody.colNote') : t('custody.colDescription')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required={dialog === 'receipt'}
          />

          {dialog === 'issue' && selectedOrder && (
            <p className="text-[12px] text-text-muted">
              {t('custody.issueTarget', {
                order: selectedOrder.orderNumber,
                issued: formatQty(selectedOrder.issuedInt)
              })}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={mutate.isPending}>
              {dialog === 'receipt' ? (
                <>
                  <PackageCheck size={14} /> {t('custody.saveReceipt')}
                </>
              ) : dialog === 'issue' ? (
                <>
                  <ArrowUpRight size={14} /> {t('custody.saveIssue')}
                </>
              ) : (
                <>
                  <Undo2 size={14} /> {t('custody.saveReturn')}
                </>
              )}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
