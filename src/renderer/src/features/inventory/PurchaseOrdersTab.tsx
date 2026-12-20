import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Plus, ShoppingCart, Truck, XCircle } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

interface PurchaseOrderRow {
  id: number
  poNumber: string
  supplierId: number | null
  supplierName: string
  itemId: number
  itemName: string
  unit: string
  orderedQty: number
  receivedQty: number
  remainingQty: number
  unitPriceInt: number | null
  totalValueEgp: number | null
  expectedDate: string
  status: string
  notes: string
  createdAt: string
  approvedAt: string
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  approved: 'معتمد',
  partially_received: 'استلام جزئي',
  received: 'تم الاستلام',
  cancelled: 'ملغي'
}

const STATUS_CLASS: Record<string, string> = {
  draft: 'text-text-muted',
  approved: 'text-primary',
  partially_received: 'text-warning',
  received: 'text-success',
  cancelled: 'text-danger'
}

const today = (): string => new Date().toISOString().slice(0, 10)

/** أمر شراء: إنشاء → اعتماد → استلام جزئي أو كلي (دخول مخزن + قيد) → مقفول. */
export function PurchaseOrdersTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const ordersQ = useQuery({
    queryKey: ['inv2-purchase-orders'],
    queryFn: async () => (await window.api.listPurchaseOrders()) as PurchaseOrderRow[]
  })
  const suppliersQ = useQuery({
    queryKey: ['parties', 'supplier'],
    queryFn: () => window.api.listParties('supplier')
  })
  const itemsQ = useQuery({ queryKey: ['inv2-items'], queryFn: () => window.api.listItemMaster() })

  const [supplierId, setSupplierId] = useState(0)
  const [itemId, setItemId] = useState(0)
  const [qty, setQty] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [expectedDate, setExpectedDate] = useState(today())
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrderRow | null>(null)
  const [receiveQty, setReceiveQty] = useState('')
  const [receivePrice, setReceivePrice] = useState('')

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['inv2-purchase-orders'] })
    await qc.invalidateQueries({ queryKey: ['inv2-items'] })
    await qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
  }

  async function createOrder() {
    if (!itemId || !(Number(qty) > 0)) return
    setBusy(true)
    try {
      const created = await window.api.createManualPurchaseOrder({
        supplierId: supplierId || null,
        itemId,
        orderedQtyBase: Number(qty),
        unitPriceEgp: Number(unitPrice) || 0,
        expectedDate,
        notes
      })
      pushToast('success', `تم إنشاء أمر الشراء ${created.poNumber}`)
      setQty('')
      setUnitPrice('')
      setNotes('')
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function approve(order: PurchaseOrderRow) {
    try {
      await window.api.approvePurchaseOrder(order.id)
      pushToast('success', `تم اعتماد ${order.poNumber}`)
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  async function cancel(order: PurchaseOrderRow) {
    if (!window.confirm(`تحذف أمر الشراء ${order.poNumber}؟`)) return
    try {
      await window.api.cancelPurchaseOrder(order.id)
      pushToast('success', `تم إلغاء ${order.poNumber}`)
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  function openReceive(order: PurchaseOrderRow) {
    setReceiveTarget(order)
    setReceiveQty(String(order.remainingQty))
    setReceivePrice(
      order.unitPriceInt === null ? '' : String(Math.round(order.unitPriceInt) / 10000)
    )
  }

  async function receive() {
    if (!receiveTarget) return
    const qtyValue = Number(receiveQty)
    if (!(qtyValue > 0)) return
    setBusy(true)
    try {
      const item = (itemsQ.data ?? []).find((i) => Number(i.id) === receiveTarget.itemId)
      const receipt = await window.api.createAndInspectReceipt({
        supplierId: receiveTarget.supplierId,
        poId: receiveTarget.id,
        ownerType: 'own',
        notes: `استلام أمر شراء ${receiveTarget.poNumber}`,
        lines: [
          {
            itemId: receiveTarget.itemId,
            unitName: item ? String(item.unit) : 'وحدة',
            factorToBase: 1,
            receivedQty: qtyValue,
            acceptedQty: qtyValue,
            rejectedQty: 0,
            unitPriceEgp: Number(receivePrice) || 0
          }
        ]
      })
      const receiptId = Number((receipt as { receiptId?: number }).receiptId)
      if (!receiptId) throw new Error('تعذّر إنشاء مستند الاستلام')
      await window.api.postReceipt(receiptId)
      pushToast('success', `تم استلام ${qtyValue} ${item ? String(item.unit) : ''} وترحيلها للمخزن`)
      setReceiveTarget(null)
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const rows = ordersQ.data ?? []
  const openCount = rows.filter((r) => r.status === 'approved' || r.status === 'partially_received').length
  const lateCount = rows.filter(
    (r) =>
      (r.status === 'approved' || r.status === 'partially_received') &&
      r.expectedDate &&
      r.expectedDate < today()
  ).length

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="sys-card p-3">
          <div className="text-[12px] text-text-muted">{t('inventory.poOpenCount')}</div>
          <div className="text-[20px] font-bold text-text">{openCount}</div>
        </div>
        <div className="sys-card p-3">
          <div className="text-[12px] text-text-muted">{t('inventory.poLateCount')}</div>
          <div className={`text-[20px] font-bold ${lateCount > 0 ? 'text-danger' : 'text-text'}`}>
            {lateCount}
          </div>
        </div>
        <div className="sys-card p-3">
          <div className="text-[12px] text-text-muted">{t('inventory.poTotalCount')}</div>
          <div className="text-[20px] font-bold text-text">{rows.length}</div>
        </div>
      </div>

      <Section title={t('inventory.poNewTitle')}>
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <Select
            label={t('inventory.itmDefaultSupplier')}
            value={supplierId}
            onChange={(e) => setSupplierId(Number(e.target.value))}
          >
            <option value={0}>{t('inventory.itmNoSupplier')}</option>
            {(suppliersQ.data ?? []).map((p) => (
              <option key={String(p.id)} value={Number(p.id)}>
                {String(p.name)}
              </option>
            ))}
          </Select>
          <Select label={t('inventory.itmItem')} value={itemId} onChange={(e) => setItemId(Number(e.target.value))}>
            <option value={0}>{t('inventory.itmSelectItemPlaceholder')}</option>
            {(itemsQ.data ?? []).map((i) => (
              <option key={String(i.id)} value={Number(i.id)}>
                {String(i.name)}
              </option>
            ))}
          </Select>
          <Input
            label={t('inventory.poQty')}
            value={qty}
            inputMode="decimal"
            onChange={(e) => setQty(e.target.value)}
          />
          <Input
            label={t('inventory.itmPurchasePrice')}
            value={unitPrice}
            inputMode="decimal"
            onChange={(e) => setUnitPrice(e.target.value)}
          />
          <Input
            label={t('inventory.poExpectedDate')}
            type="date"
            value={expectedDate}
            onChange={(e) => setExpectedDate(e.target.value)}
          />
          <Input label={t('inventory.poNotes')} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="mt-3">
          <Button onClick={() => void createOrder()} disabled={busy || !itemId || !(Number(qty) > 0)}>
            <Plus className="w-4 h-4 ml-1" />
            {t('inventory.poCreate')}
          </Button>
        </div>
      </Section>

      <Section title={t('inventory.poListTitle')}>
        <div className="sys-table-wrap">
          <table className="w-full text-[13px] text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                <th className="p-2">{t('inventory.poNumber')}</th>
                <th className="p-2">{t('inventory.itmDefaultSupplier')}</th>
                <th className="p-2">{t('inventory.itmNameCol')}</th>
                <th className="p-2">{t('inventory.poOrdered')}</th>
                <th className="p-2">{t('inventory.poReceived')}</th>
                <th className="p-2">{t('inventory.poRemaining')}</th>
                <th className="p-2">{t('inventory.poValue')}</th>
                <th className="p-2">{t('inventory.poExpectedDate')}</th>
                <th className="p-2">{t('inventory.poStatus')}</th>
                <th className="p-2">{t('inventory.poActions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const late = row.expectedDate && row.expectedDate < today() && row.status !== 'received'
                return (
                  <tr key={row.id} className="border-b border-border">
                    <td className="p-2 font-mono">{row.poNumber}</td>
                    <td className="p-2">{row.supplierName}</td>
                    <td className="p-2">{row.itemName}</td>
                    <td className="p-2">
                      {row.orderedQty} {row.unit}
                    </td>
                    <td className="p-2">{row.receivedQty}</td>
                    <td className="p-2 font-semibold">{row.remainingQty}</td>
                    <td className="p-2">
                      {row.totalValueEgp === null ? '—' : row.totalValueEgp.toFixed(2)}
                    </td>
                    <td className={`p-2 ${late ? 'text-danger font-semibold' : ''}`}>
                      {row.expectedDate || '—'}
                    </td>
                    <td className={`p-2 font-semibold ${STATUS_CLASS[row.status] ?? 'text-text'}`}>
                      {STATUS_LABELS[row.status] ?? row.status}
                    </td>
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        {row.status === 'draft' && (
                          <Button size="sm" variant="ghost" onClick={() => void approve(row)}>
                            <CheckCircle2 className="w-4 h-4" />
                          </Button>
                        )}
                        {(row.status === 'approved' || row.status === 'partially_received') && (
                          <Button size="sm" variant="ghost" onClick={() => openReceive(row)}>
                            <Truck className="w-4 h-4" />
                          </Button>
                        )}
                        {row.status !== 'received' && row.status !== 'cancelled' && (
                          <Button size="sm" variant="ghost" onClick={() => void cancel(row)}>
                            <XCircle className="w-4 h-4 text-danger" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="p-3 text-text-subtle">
                    {t('inventory.poEmpty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>

      {receiveTarget && (
        <Section title={`${t('inventory.poReceiveTitle')} — ${receiveTarget.poNumber}`}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <Input
              label={`${t('inventory.poReceiveQty')} (${t('inventory.poRemaining')}: ${receiveTarget.remainingQty})`}
              value={receiveQty}
              inputMode="decimal"
              onChange={(e) => setReceiveQty(e.target.value)}
            />
            <Input
              label={t('inventory.itmPurchasePrice')}
              value={receivePrice}
              inputMode="decimal"
              onChange={(e) => setReceivePrice(e.target.value)}
            />
            <div className="flex gap-2">
              <Button onClick={() => void receive()} disabled={busy}>
                <ShoppingCart className="w-4 h-4 ml-1" />
                {t('inventory.poReceiveConfirm')}
              </Button>
              <Button variant="secondary" onClick={() => setReceiveTarget(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        </Section>
      )}
    </div>
  )
}
