import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import {
  Boxes,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  Shuffle,
  UserCheck,
  Warehouse
} from 'lucide-react'
import JsBarcode from 'jsbarcode'
import type {
  CustomerCustodyRowDto,
  CustodyReconciliationRowDto,
  InventoryOperationInput,
  OwnerType,
  StockBalanceRowDto,
  StockLocationCode,
  StockMovementDto
} from '@shared/contracts'
import { sumScaled } from '@shared/money'
import { formatDateTime, formatMoney, formatQty } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Badge, KpiCard, StatusBadge } from '@renderer/components/ui/Feedback'
import { HeroCard } from '@renderer/components/ui/System'
import { Icon } from '@renderer/components/ui/Icon'
import { ConfirmDialog, Drawer, Modal } from '@renderer/components/ui/Modal'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Tabs } from '@renderer/components/ui/Tabs'
import { useToastStore } from '@renderer/components/ui/Toast'
import { Inv2PartATab } from './Inv2PartATab'
import { PurchaseOrdersTab } from './PurchaseOrdersTab'
import { Inv2PartBTab } from './Inv2PartBTab'

function BarcodePreview({ sku }: { sku: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  useEffect(() => {
    if (!svgRef.current) return
    JsBarcode(svgRef.current, sku, {
      format: 'CODE128',
      width: 2,
      height: 60,
      displayValue: true
    })
  }, [sku])
  return <svg ref={svgRef} className="mx-auto" />
}

type MainTab = 'balances' | 'movements' | 'custody' | 'master' | 'purchase_orders' | 'counts_reports'
type OwnerFilter = 'all' | 'own' | 'customer' | `customer:${number}`

/** أسماء تصنيفات المخزن بالعربي — القيمة الخام في قاعدة البيانات تفضل إنجليزي. */
const CATEGORY_LABELS: Record<string, string> = {
  general: 'عام',
  fabric: 'أقمشة',
  ink: 'أحبار',
  blanks: 'تيشرتات فارغة',
  screens: 'شبلونات',
  dtf: 'مستلزمات DTF',
  accessories: 'إكسسوارات',
  thread: 'خيوط',
  film: 'أفلام',
  packaging: 'تغليف',
  spare: 'قطع غيار'
}

function categoryLabel(code: string): string {
  return CATEGORY_LABELS[code] ?? code
}

export function InventoryPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const [mainTab, setMainTab] = useState<MainTab>('balances')
  const [locationTab, setLocationTab] = useState<string>('ALL')
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [lowStockOnly, setLowStockOnly] = useState(false)

  const [itemModalOpen, setItemModalOpen] = useState(false)
  const [opModalOpen, setOpModalOpen] = useState(false)
  const [detailItemId, setDetailItemId] = useState<number | null>(null)
  const [barcodeSku, setBarcodeSku] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<number | null>(null)

  // Add-item form
  const [sku, setSku] = useState('')
  const [name, setName] = useState('')
  const [unit, setUnit] = useState('كجم')
  const [category, setCategory] = useState('fabric')
  const [trackedByRoll, setTrackedByRoll] = useState(false)
  const [minQty, setMinQty] = useState('10')
  const [avgCost, setAvgCost] = useState('0')

  // Operation dialog state
  const [operation, setOperation] =
    useState<InventoryOperationInput['operation']>('purchase_receipt')
  const [opItemId, setOpItemId] = useState<number>(0)
  const [opLocation, setOpLocation] = useState<StockLocationCode>('MAIN')
  const [opToLocation, setOpToLocation] = useState<StockLocationCode>('SEWING')
  const [opOwnerType, setOpOwnerType] = useState<OwnerType>('own')
  const [opCustomerId, setOpCustomerId] = useState<number>(0)
  const [opQty, setOpQty] = useState('1')
  const [opUnitCost, setOpUnitCost] = useState('0')
  const [opDeliveryNote, setOpDeliveryNote] = useState('')
  const [opReason, setOpReason] = useState('')
  const [opRollNo, setOpRollNo] = useState('')
  const [opColorLot, setOpColorLot] = useState('')
  const [opWeightKg, setOpWeightKg] = useState('')
  const [opPaymentMethod, setOpPaymentMethod] = useState<'credit' | 'cash' | 'bank'>('credit')

  const locationsQuery = useQuery({
    queryKey: ['inventory-locations'],
    queryFn: () => window.api.listStockLocations()
  })

  const itemsQuery = useQuery({
    queryKey: ['inventory-items'],
    queryFn: () => window.api.listItems()
  })

  const balancesQuery = useQuery({
    queryKey: ['inventory-balances', locationTab],
    queryFn: () =>
      window.api.listStockBalances(
        locationTab === 'ALL' ? undefined : { locationCode: locationTab }
      )
  })

  const movesQuery = useQuery({
    queryKey: ['inventory-movements'],
    queryFn: () => window.api.listStockMovements()
  })

  const customersQuery = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })

  const custodyQuery = useQuery({
    queryKey: ['inventory-custody'],
    queryFn: () => window.api.listCustomerCustody()
  })

  const reconQuery = useQuery({
    queryKey: ['inventory-custody-recon'],
    queryFn: () => window.api.getCustodyReconciliation()
  })

  const detailQuery = useQuery({
    queryKey: ['inventory-item-detail', detailItemId],
    queryFn: () => window.api.getItemDetail(detailItemId!),
    enabled: detailItemId !== null
  })

  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const item of itemsQuery.data ?? []) {
      set.add(item.category)
    }
    return Array.from(set)
  }, [itemsQuery.data])

  const filteredBalances = useMemo(() => {
    return (balancesQuery.data ?? []).filter((row) => {
      if (ownerFilter === 'own' && row.ownerType !== 'own') return false
      if (ownerFilter === 'customer' && row.ownerType !== 'customer') return false
      if (ownerFilter.startsWith('customer:')) {
        const cid = Number(ownerFilter.split(':')[1])
        if (row.ownerType !== 'customer' || row.ownerCustomerId !== cid) return false
      }
      if (categoryFilter !== 'all' && row.category !== categoryFilter) return false
      if (lowStockOnly && !row.isLowStock) return false
      return true
    })
  }, [balancesQuery.data, ownerFilter, categoryFilter, lowStockOnly])

  const unitSubtotals = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of filteredBalances) {
      map.set(r.unit, (map.get(r.unit) ?? 0) + r.qtyInt)
    }
    return Array.from(map.entries())
  }, [filteredBalances])

  const ownValuationTotal = useMemo(() => {
    const ownRows = filteredBalances.filter((r) => r.ownerType === 'own')
    if (ownRows.some((r) => r.valueInt === null)) return null
    return sumScaled(ownRows.map((r) => r.valueInt ?? 0))
  }, [filteredBalances])

  async function handleSaveItem(e: React.FormEvent) {
    e.preventDefault()
    try {
      await window.api.saveItem({
        sku,
        name,
        unit,
        category,
        trackedByRoll,
        minQty: Number(minQty),
        avgCost: Number(avgCost)
      })
      pushToast('success', t('inventory.itemSavedOk'))
      setItemModalOpen(false)
      setSku('')
      setName('')
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['inventory-items'] }),
        qc.invalidateQueries({ queryKey: ['inventory-balances'] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleExecuteOperation(e: React.FormEvent) {
    e.preventDefault()
    const targetItem = opItemId || itemsQuery.data?.[0]?.id
    if (!targetItem) return
    const needsCustomer =
      operation === 'customer_receipt' ||
      operation === 'customer_return' ||
      opOwnerType === 'customer'
    const targetCustomer = opCustomerId || customersQuery.data?.[0]?.id
    if (needsCustomer && !targetCustomer) return

    try {
      await window.api.executeInventoryOperation({
        operation,
        itemId: targetItem,
        locationCode: opLocation,
        toLocationCode: operation === 'transfer' ? opToLocation : undefined,
        ownerType:
          operation === 'purchase_receipt'
            ? 'own'
            : operation === 'customer_receipt' || operation === 'customer_return'
              ? 'customer'
              : opOwnerType,
        ownerCustomerId: needsCustomer ? targetCustomer : null,
        qty: Number(opQty),
        unitCost: Number(opUnitCost) || 0,
        deliveryNoteNo: opDeliveryNote,
        reason: opReason,
        rollNo: opRollNo.trim() || undefined,
        colorLot: opColorLot,
        weightKg: opWeightKg ? Number(opWeightKg) : null,
        paymentMethod: opPaymentMethod
      })
      pushToast('success', t('inventory.movementSavedOk'))
      setOpModalOpen(false)
      setOpDeliveryNote('')
      setOpReason('')
      setOpRollNo('')
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['inventory-items'] }),
        qc.invalidateQueries({ queryKey: ['inventory-balances'] }),
        qc.invalidateQueries({ queryKey: ['inventory-movements'] }),
        qc.invalidateQueries({ queryKey: ['inventory-custody'] }),
        qc.invalidateQueries({ queryKey: ['inventory-custody-recon'] }),
        qc.invalidateQueries({ queryKey: ['inventory-item-detail'] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleExport(
    reportKind: 'stock_by_location' | 'stock_by_owner' | 'valuation' | 'custody_reconciliation',
    format: 'excel' | 'pdf'
  ) {
    try {
      const res = await window.api.exportInventoryReport({
        reportKind,
        format,
        locationCode:
          locationTab !== 'ALL' ? (locationTab as StockLocationCode) : undefined
      })
      if (!res.canceled && res.filePath) {
        pushToast('success', t('inventory.exportedOk', { path: res.filePath }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleDeleteItem(id: number) {
    try {
      await window.api.softDeleteItem(id)
      pushToast('success', t('parties.deletedOk'))
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['inventory-items'] }),
        qc.invalidateQueries({ queryKey: ['inventory-balances'] })
      ])
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  const balanceColumns = useMemo<ColumnDef<StockBalanceRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'itemName',
        header: () => t('inventory.name'),
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => setDetailItemId(row.original.itemId)}
            className="text-right font-semibold text-text hover:text-primary transition-colors"
          >
            <div>{row.original.itemName}</div>
            <div className="font-mono text-xs text-text-subtle">{row.original.sku}</div>
          </button>
        )
      },
      {
        accessorKey: 'locationName',
        header: () => t('inventory.location')
      },
      {
        accessorKey: 'ownerType',
        header: () => t('inventory.owner'),
        cell: ({ row }) =>
          row.original.ownerType === 'own' ? (
            <Badge tone="success">{t('inventory.ownerOwn')}</Badge>
          ) : (
            <Badge tone="info">
              {t('inventory.ownerCustomer')}: {row.original.ownerCustomerName ?? ''}
            </Badge>
          )
      },
      {
        accessorKey: 'qtyInt',
        header: () => t('inventory.currentQty'),
        meta: { align: 'numeric' },
        cell: ({ row }) => (
          <strong className="tabular-nums">
            {formatQty(row.original.qtyInt)} {row.original.unit || '—'}
          </strong>
        )
      },
      {
        accessorKey: 'avgCostInt',
        header: () => t('inventory.avgCost'),
        meta: { align: 'numeric' },
        cell: ({ row }) => {
          if (row.original.ownerType === 'customer') return <span className="text-text-subtle">—</span>
          return row.original.avgCostInt === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            formatMoney(row.original.avgCostInt)
          )
        }
      },
      {
        accessorKey: 'valueInt',
        header: () => t('inventory.value'),
        meta: { align: 'numeric' },
        cell: ({ row }) => {
          if (row.original.ownerType === 'customer') return <span className="text-text-subtle">—</span>
          return row.original.valueInt === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            <strong className="text-primary">{formatMoney(row.original.valueInt)}</strong>
          )
        }
      },
      {
        id: 'actions',
        header: () => t('parties.actions'),
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => setBarcodeSku(row.original.sku)}
            >
              {t('inventory.barcodeBtn')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              type="button"
              onClick={() => setDeleteId(row.original.itemId)}
            >
              {t('common.delete')}
            </Button>
          </div>
        )
      }
    ],
    [t]
  )

  const moveColumns = useMemo<ColumnDef<StockMovementDto, unknown>[]>(
    () => [
      {
        accessorKey: 'createdAt',
        header: () => t('expenses.dateCol'),
        cell: (c) => formatDateTime(c.getValue() as string)
      },
      { accessorKey: 'itemName', header: () => t('inventory.name') },
      {
        accessorKey: 'movementType',
        header: () => t('inventory.movementType'),
        cell: (c) => {
          const v = c.getValue() as string
          const label = t(`inventory.operations.${v}`, { defaultValue: t(`inventory.${v}`) })
          return <StatusBadge tone="info">{label}</StatusBadge>
        }
      },
      {
        accessorKey: 'locationName',
        header: () => t('inventory.location'),
        cell: ({ row }) =>
          row.original.toLocationName
            ? `${row.original.locationName ?? ''} → ${row.original.toLocationName}`
            : (row.original.locationName ?? '—')
      },
      {
        accessorKey: 'ownerType',
        header: () => t('inventory.owner'),
        cell: ({ row }) =>
          row.original.ownerType === 'customer'
            ? `${t('inventory.ownerCustomer')}: ${row.original.ownerCustomerName ?? ''}`
            : t('inventory.ownerOwn')
      },
      {
        accessorKey: 'orderNumber',
        header: () => t('inventory.productionOrder'),
        cell: ({ row }) =>
          row.original.orderNumber ? (
            <span className="tabular-nums font-semibold">{row.original.orderNumber}</span>
          ) : (
            <span className="text-text-subtle">—</span>
          )
      },
      {
        accessorKey: 'qtyInt',
        header: () => t('inventory.qty'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'unitCostInt',
        header: () => t('inventory.unitCost'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const val = c.getValue() as number | null
          return val === null ? (
            <span className="text-text-subtle text-xs">{t('dashboard.hiddenByRole')}</span>
          ) : (
            formatMoney(val)
          )
        }
      },
      {
        accessorKey: 'createdByName',
        header: () => t('inventory.movedBy'),
        cell: (c) => {
          const val = c.getValue() as string | null | undefined
          return val ? <span>{val}</span> : <span className="text-text-subtle">—</span>
        }
      }
    ],
    [t]
  )

  const custodyColumns = useMemo<ColumnDef<CustomerCustodyRowDto, unknown>[]>(
    () => [
      { accessorKey: 'customerName', header: () => t('inventory.customer') },
      { accessorKey: 'itemName', header: () => t('inventory.name') },
      { accessorKey: 'locationName', header: () => t('inventory.location') },
      {
        accessorKey: 'qtyInt',
        header: () => t('inventory.currentQty'),
        meta: { align: 'numeric' },
        cell: ({ row }) => `${formatQty(row.original.qtyInt)} ${row.original.unit || '—'}`
      },
      {
        accessorKey: 'daysHeld',
        header: () => t('inventory.daysHeld'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const d = c.getValue() as number
          return (
            <Badge tone={d > 30 ? 'warning' : 'neutral'}>
              {d} {t('inventory.daysUnit')}
            </Badge>
          )
        }
      }
    ],
    [t]
  )

  const reconColumns = useMemo<ColumnDef<CustodyReconciliationRowDto, unknown>[]>(
    () => [
      { accessorKey: 'customerName', header: () => t('inventory.customer') },
      { accessorKey: 'itemName', header: () => t('inventory.name') },
      {
        accessorKey: 'receivedInt',
        header: () => t('inventory.received'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'usedInt',
        header: () => t('inventory.used'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'returnedInt',
        header: () => t('inventory.returned'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'wasteInt',
        header: () => t('inventory.waste'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'remainingInt',
        header: () => t('inventory.remaining'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'diffInt',
        header: () => t('inventory.diff'),
        meta: { align: 'numeric' },
        cell: (c) => formatQty(c.getValue() as number)
      },
      {
        accessorKey: 'flagged',
        header: () => t('inventory.status'),
        cell: (c) =>
          c.getValue() ? (
            <StatusBadge tone="danger">{t('inventory.flaggedDiff')}</StatusBadge>
          ) : (
            <StatusBadge tone="success">{t('inventory.matched')}</StatusBadge>
          )
      }
    ],
    [t]
  )

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('inventory.title')}
        subtitle={t('inventory.subtitle')}
        actions={
          <>
            {/* التصدير كله بقى في شريط التصدير الموحّد جوه قسم التقارير — مفيش أزرار تصدير متفرقة هنا */}

            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => setOpModalOpen(true)}
            >
              <Icon icon={Shuffle} size={14} />
              <span>{t('inventory.recordMovement')}</span>
            </Button>
            <Button size="sm" type="button" onClick={() => setItemModalOpen(true)}>
              <Icon icon={Plus} size={14} />
              <span>{t('inventory.addItem')}</span>
            </Button>
          </>
        }
      />

      {/* Inventory KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <HeroCard
          label={t('inventory.value')}
          value={
            ownValuationTotal === null
              ? t('dashboard.hiddenByRole')
              : formatMoney(ownValuationTotal)
          }
          unit={ownValuationTotal === null ? undefined : t('app.currency')}
          footer={<span className="text-[11.5px]">{t('inventory.valueExcludesCustody')}</span>}
        >
          <Icon icon={Warehouse} size={18} />
        </HeroCard>

        <KpiCard
          subtitle={t('inventory.balancesTab')}
          title={t('inventory.itemsTab')}
          value={(itemsQuery.data ?? []).length}
          icon={<Icon icon={Boxes} size={18} />}
        />

        <KpiCard
          subtitle={t('inventory.custodyTab')}
          title={t('inventory.ownerCustodyAll')}
          value={(custodyQuery.data ?? []).length}
          icon={<Icon icon={UserCheck} size={18} />}
        />
      </div>

      {/* Main View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={mainTab}
          onValueChange={(v) => setMainTab(v as MainTab)}
          items={[
            { value: 'balances', label: t('inventory.balancesTab') },
            { value: 'movements', label: t('inventory.movementsTab'), badge: movesQuery.data?.length },
            { value: 'custody', label: t('inventory.custodyTab'), badge: custodyQuery.data?.length },
            { value: 'master', label: 'الأصناف والاستلام وإعادة الطلب' },
            { value: 'purchase_orders', label: t('inventory.poTab') },
            { value: 'counts_reports', label: 'الجرد والأرفف وكارت الصنف والتقارير' }
          ]}
        />
      </div>

      {mainTab === 'balances' && (
        <div className="flex flex-col gap-4">
          {/* Location Switcher Tabs */}
          <Tabs
            value={locationTab}
            onValueChange={setLocationTab}
            items={[
              { value: 'ALL', label: t('inventory.allLocations') },
              ...(locationsQuery.data ?? []).map((loc) => ({
                value: String(loc.code),
                label: loc.nameAr
              }))
            ]}
          />

          {/* Filters Bar */}
          <div className="sys-card p-3 flex flex-wrap items-center gap-3">
            <div className="w-52">
              <Select
                value={ownerFilter}
                onChange={(e) => setOwnerFilter(e.target.value as OwnerFilter)}
              >
                <option value="all">{t('inventory.ownerAll')}</option>
                <option value="own">{t('inventory.ownerOwn')}</option>
                <option value="customer">{t('inventory.ownerCustodyAll')}</option>
                {(customersQuery.data ?? []).map((c) => (
                  <option key={c.id} value={`customer:${c.id}`}>
                    {t('inventory.specificCustomer')}: {c.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="w-44">
              <Select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="all">{t('inventory.allCategories')}</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryLabel(cat)}
                  </option>
                ))}
              </Select>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-text cursor-pointer">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => setLowStockOnly(e.target.checked)}
                className="w-4 h-4 accent-primary rounded"
              />
              <span>{t('inventory.lowStockOnly')}</span>
            </label>
          </div>

          <DataTable
            data={filteredBalances}
            emptyDescription={t('common.noResultsHint')}
            columns={balanceColumns}
            loading={balancesQuery.isLoading}
            error={balancesQuery.isError ? t('common.loadError') : null}
            onRetry={() => void balancesQuery.refetch()}
          />

          {/* Unit Subtotals & Valuation Note */}
          {unitSubtotals.length > 0 && (
            <div className="sys-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold text-text">{t('inventory.subtotalsByUnit')}:</span>
                {unitSubtotals.map(([u, q]) => (
                  <Badge key={u} tone="neutral">
                    {formatQty(q)} {u}
                  </Badge>
                ))}
              </div>
              <span className="text-text-subtle font-medium">
                {t('inventory.valueExcludesCustody')}
              </span>
            </div>
          )}
        </div>
      )}

      {mainTab === 'movements' && (
        <DataTable
          data={movesQuery.data ?? []}
          emptyDescription={t('common.noDataHint')}
          columns={moveColumns}
          loading={movesQuery.isLoading}
          error={movesQuery.isError ? t('common.loadError') : null}
          onRetry={() => void movesQuery.refetch()}
        />
      )}

      {mainTab === 'custody' && (
        <div className="flex flex-col gap-6">
          <DataTable
            data={custodyQuery.data ?? []}
            emptyDescription={t('common.noDataHint')}
            columns={custodyColumns}
            loading={custodyQuery.isLoading}
          />

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-text">{t('inventory.reconciliationTitle')}</h3>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => void handleExport('custody_reconciliation', 'excel')}
                >
                  <Icon icon={FileSpreadsheet} size={14} />
                  <span>{t('inventory.exportCustodyRecon')} (Excel)</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => void handleExport('custody_reconciliation', 'pdf')}
                >
                  <Icon icon={Download} size={14} />
                  <span>PDF</span>
                </Button>
              </div>
            </div>
            <DataTable
              data={reconQuery.data ?? []}
              emptyDescription={t('common.noDataHint')}
              columns={reconColumns}
              loading={reconQuery.isLoading}
            />
          </div>
        </div>
      )}

      {mainTab === 'master' && <Inv2PartATab />}
      {mainTab === 'purchase_orders' && <PurchaseOrdersTab />}
      {mainTab === 'counts_reports' && (
        <Inv2PartBTab
          onExportValuation={() => void handleExport('valuation', 'excel')}
          onExportStockByLocationPdf={() => void handleExport('stock_by_location', 'pdf')}
        />
      )}

      {/* Item Detail Drawer */}
      <Drawer
        open={detailItemId !== null}
        onOpenChange={(open) => !open && setDetailItemId(null)}
        title={detailQuery.data?.item.name ?? t('inventory.itemDetailTitle')}
        description={detailQuery.data?.item.sku}
      >
        {detailQuery.data && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-bold text-text-muted">{t('inventory.balancesBreakdown')}</h4>
              <div className="rounded-xl bg-surface-subtle border border-border divide-y divide-border text-xs">
                {detailQuery.data.balances.map((b) => (
                  <div key={b.id} className="p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-text">{b.locationName}</div>
                      <div className="text-text-subtle">
                        {b.ownerType === 'own'
                          ? t('inventory.ownerOwn')
                          : `${t('inventory.ownerCustomer')}: ${b.ownerCustomerName ?? ''}`}
                      </div>
                    </div>
                    <strong className="tabular-nums">
                      {formatQty(b.qtyInt)} {b.unit}
                    </strong>
                  </div>
                ))}
              </div>
            </div>

            {detailQuery.data.rolls.length > 0 && (
              <div className="flex flex-col gap-2">
                <h4 className="text-xs font-bold text-text-muted">
                  <Icon icon={Layers} size={13} className="inline ml-1" />
                  {t('inventory.rollsList')}
                </h4>
                <div className="rounded-xl bg-surface-subtle border border-border divide-y divide-border text-xs">
                  {detailQuery.data.rolls.map((roll) => (
                    <div key={roll.id} className="p-3 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-bold text-primary">{roll.rollNo}</div>
                        <div className="text-text-subtle">
                          {roll.locationName} • {t(`inventory.rollStatuses.${roll.status}`)}
                        </div>
                      </div>
                      <strong className="tabular-nums">{formatQty(roll.qtyInt)}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Add Item Modal */}
      <Modal
        open={itemModalOpen}
        onOpenChange={setItemModalOpen}
        title={t('inventory.addItem')}
      >
        <form onSubmit={handleSaveItem} className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            <Input
              label={t('inventory.sku')}
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              required
            />
            <Input
              label={t('inventory.name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Input
              label={t('inventory.unit')}
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              required
            />
            <Input
              label={t('inventory.category')}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Input
              label={t('inventory.minQty')}
              type="number"
              step="0.01"
              value={minQty}
              onChange={(e) => setMinQty(e.target.value)}
              required
            />
            <Input
              label={t('inventory.avgCost')}
              type="number"
              step="0.01"
              value={avgCost}
              onChange={(e) => setAvgCost(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-text cursor-pointer">
            <input
              type="checkbox"
              checked={trackedByRoll}
              onChange={(e) => setTrackedByRoll(e.target.checked)}
              className="w-4 h-4 accent-primary rounded"
            />
            <span>{t('inventory.trackedByRoll')}</span>
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setItemModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      {/* Unified Inventory Operation Modal */}
      <Modal
        open={opModalOpen}
        onOpenChange={setOpModalOpen}
        title={t('inventory.recordMovement')}
      >
        <form onSubmit={handleExecuteOperation} className="flex flex-col gap-4">
          <Select
            label={t('inventory.movementType')}
            value={operation}
            onChange={(e) => setOperation(e.target.value as InventoryOperationInput['operation'])}
          >
            {(
              [
                'purchase_receipt',
                'customer_receipt',
                'transfer',
                'issue_to_order',
                'return_from_order',
                'customer_return',
                'waste',
                'adjustment'
              ] as const
            ).map((op) => (
              <option key={op} value={op}>
                {t(`inventory.operations.${op}`, { defaultValue: t(`inventory.${op}`) })}
              </option>
            ))}
          </Select>

          <Select
            label={t('inventory.name')}
            value={opItemId || itemsQuery.data?.[0]?.id || ''}
            onChange={(e) => setOpItemId(Number(e.target.value))}
          >
            {(itemsQuery.data ?? []).map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.sku})
              </option>
            ))}
          </Select>

          <div className="grid grid-cols-2 gap-4">
            <Select
              label={t('inventory.location')}
              value={opLocation}
              onChange={(e) => setOpLocation(e.target.value as StockLocationCode)}
            >
              {(locationsQuery.data ?? []).map((l) => (
                <option key={l.id} value={l.code}>
                  {l.nameAr}
                </option>
              ))}
            </Select>

            {operation === 'transfer' && (
              <Select
                label={t('inventory.toLocation')}
                value={opToLocation}
                onChange={(e) => setOpToLocation(e.target.value as StockLocationCode)}
              >
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.code}>
                    {l.nameAr}
                  </option>
                ))}
              </Select>
            )}
          </div>

          {operation !== 'purchase_receipt' &&
            operation !== 'customer_receipt' &&
            operation !== 'customer_return' && (
              <Select
                label={t('inventory.owner')}
                value={opOwnerType}
                onChange={(e) => setOpOwnerType(e.target.value as OwnerType)}
              >
                <option value="own">{t('inventory.ownerOwn')}</option>
                <option value="customer">{t('inventory.ownerCustomer')}</option>
              </Select>
            )}

          {(operation === 'customer_receipt' ||
            operation === 'customer_return' ||
            (operation !== 'purchase_receipt' && opOwnerType === 'customer')) && (
            <Select
              label={t('inventory.customer')}
              value={opCustomerId || customersQuery.data?.[0]?.id || ''}
              onChange={(e) => setOpCustomerId(Number(e.target.value))}
            >
              {(customersQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}

          <div className="grid grid-cols-2 gap-4">
            <Input
              label={t('inventory.qty')}
              type="number"
              step="0.001"
              min="0"
              value={opQty}
              onChange={(e) => setOpQty(e.target.value)}
              required
            />
            {operation === 'purchase_receipt' && (
              <Input
                label={t('inventory.unitCost')}
                type="number"
                step="0.01"
                min="0"
                value={opUnitCost}
                onChange={(e) => setOpUnitCost(e.target.value)}
                required
              />
            )}
          </div>

          {operation === 'purchase_receipt' && (
            <Select
              label={t('inventory.paymentMethod')}
              value={opPaymentMethod}
              onChange={(e) => setOpPaymentMethod(e.target.value as 'credit' | 'cash' | 'bank')}
            >
              <option value="credit">{t('inventory.payCredit')}</option>
              <option value="cash">{t('inventory.payCash')}</option>
              <option value="bank">{t('inventory.payBank')}</option>
            </Select>
          )}

          {operation === 'customer_receipt' && (
            <Input
              label={t('inventory.deliveryNoteNo')}
              value={opDeliveryNote}
              onChange={(e) => setOpDeliveryNote(e.target.value)}
            />
          )}

          {(operation === 'purchase_receipt' || operation === 'customer_receipt') && (
            <div className="grid grid-cols-3 gap-3">
              <Input
                label={t('inventory.rollNo')}
                value={opRollNo}
                onChange={(e) => setOpRollNo(e.target.value)}
              />
              <Input
                label={t('inventory.colorLot')}
                value={opColorLot}
                onChange={(e) => setOpColorLot(e.target.value)}
              />
              <Input
                label={t('inventory.weightKg')}
                type="number"
                step="0.1"
                value={opWeightKg}
                onChange={(e) => setOpWeightKg(e.target.value)}
              />
            </div>
          )}

          {operation === 'waste' && (
            <Input
              label={t('inventory.reason')}
              value={opReason}
              onChange={(e) => setOpReason(e.target.value)}
              required={opOwnerType === 'customer'}
            />
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setOpModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      {/* Barcode Preview Modal */}
      <Modal
        open={barcodeSku !== null}
        onOpenChange={(o) => !o && setBarcodeSku(null)}
        title={t('inventory.barcodeTitle')}
      >
        {barcodeSku && (
          <div className="p-4 text-center">
            <BarcodePreview sku={barcodeSku} />
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(o) => !o && setDeleteId(null)}
        onConfirm={() => {
          if (deleteId !== null) void handleDeleteItem(deleteId)
          setDeleteId(null)
        }}
        title={t('inventory.confirmDeleteTitle')}
        message={t('inventory.confirmDeleteMsg')}
        danger
      />
    </div>
  )
}
