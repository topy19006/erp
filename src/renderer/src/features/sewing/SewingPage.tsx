import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSettings } from '@renderer/lib/settings'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { Paperclip, Plus, Trash2 } from 'lucide-react'
import {
  BOM_GROUPS,
  SKILL_LEVELS,
  type BomGroup,
  type SkillLevel
} from '@shared/constants'
import type {
  OwnerType,
  SewingMatrixCostPreviewDto,
  SewingMode,
  SewingOperationDto,
  StyleDto
} from '@shared/contracts'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { formatMoney, formatPercent, formatQty, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Badge, EmptyState, StatusBadge } from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { ProfitBreakEvenCard } from '@renderer/components/shared/ProfitBreakEvenCard'
import { CostApprovalPanel } from '@renderer/components/shared/CostApprovalPanel'
import { Tabs } from '@renderer/components/ui/Tabs'
import { useToastStore } from '@renderer/components/ui/Toast'
import { SewingShopFloorPanel } from './SewingShopFloorPanel'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

type SewingTab = 'order' | 'shopfloor' | 'styles' | 'operations'

interface BomDraftLine {
  groupName: BomGroup
  itemId: number
  qtyPerPiece: string
  wastePct: string
  sourceDefault: OwnerType
}

export function SewingPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  // نسب الهالك الافتراضية من إعدادات التشغيل بدل أرقام مثبتة في الواجهة
  const settings = useSettings()

  const [tab, setTab] = useState<SewingTab>('order')

  // Order form state
  const [mode, setMode] = useState<SewingMode>('own')
  const [customerId, setCustomerId] = useState<number>(0)
  const [styleId, setStyleId] = useState<number>(0)
  const [styleVersionId, setStyleVersionId] = useState<number>(0)
  const [startDate, setStartDate] = useState(localIsoDate())
  const [dueDate, setDueDate] = useState(localIsoDate())
  const [notes, setNotes] = useState('')
  const [sellingPrice, setSellingPrice] = useState('')
  const [profitPct, setProfitPct] = useState<number | null>(null)
  const [manualMaterialCost, setManualMaterialCost] = useState<number | null>(null)
  const [serviceFee, setServiceFee] = useState('')
  const handleApplySelling = useCallback(
    (res: { unitPriceEgp: number }) => setSellingPrice(String(res.unitPriceEgp)),
    []
  )
  const [chargeOwnTrims, setChargeOwnTrims] = useState(true)
  const [matrixMap, setMatrixMap] = useState<Record<string, number>>({})
  const [sourceOverrides, setSourceOverrides] = useState<Record<string, OwnerType>>({})
  const [preview, setPreview] = useState<SewingMatrixCostPreviewDto | null>(null)

  // Style modal state
  const [styleModalOpen, setStyleModalOpen] = useState(false)
  const [styleCode, setStyleCode] = useState('')
  const [styleName, setStyleName] = useState('')
  const [sizesStr, setSizesStr] = useState('S, M, L, XL')
  const [colorsStr, setColorsStr] = useState('أبيض, أسود, كحلي')
  const [attachments, setAttachments] = useState<string[]>([])
  const [bomLines, setBomLines] = useState<BomDraftLine[]>([])
  const [selectedOps, setSelectedOps] = useState<number[]>([])

  // Operation modal state
  const [opModalOpen, setOpModalOpen] = useState(false)
  const [opCode, setOpCode] = useState('')
  const [opName, setOpName] = useState('')
  const [opSam, setOpSam] = useState('')
  const [opSkill, setOpSkill] = useState<SkillLevel>('skilled')
  const [opPieceRate, setOpPieceRate] = useState('')

  const customersQuery = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })

  const stylesQuery = useQuery({
    queryKey: ['sewing-styles'],
    queryFn: () => window.api.listStyles()
  })

  const opsQuery = useQuery({
    queryKey: ['sewing-operations'],
    queryFn: () => window.api.listSewingOperations()
  })

  const itemsQuery = useQuery({
    queryKey: ['inventory-items'],
    queryFn: () => window.api.listItems()
  })

  const activeStyle = useMemo(() => {
    const list = stylesQuery.data ?? []
    return list.find((s) => s.id === styleId) ?? list[0]
  }, [stylesQuery.data, styleId])

  const activeVersion = useMemo(() => {
    if (!activeStyle) return undefined
    return (
      activeStyle.versions.find((v) => v.id === styleVersionId) ?? activeStyle.versions[0]
    )
  }, [activeStyle, styleVersionId])

  const matrixCells = useMemo(() => {
    if (!activeStyle) return []
    const cells: Array<{ size: string; color: string; qty: number }> = []
    for (const color of activeStyle.colors) {
      for (const size of activeStyle.sizes) {
        const key = `${size}::${color}`
        cells.push({ size, color, qty: matrixMap[key] ?? 0 })
      }
    }
    return cells
  }, [activeStyle, matrixMap])

  const totalMatrixQty = useMemo(
    () => matrixCells.reduce((s, c) => s + c.qty, 0),
    [matrixCells]
  )

  useEffect(() => {
    if (!activeStyle || !activeVersion || totalMatrixQty <= 0) {
      setPreview(null)
      return
    }
    const targetCustomer = customerId || customersQuery.data?.[0]?.id
    if (!targetCustomer) return

    const timer = setTimeout(() => {
      void window.api
        .previewMatrixSewingOrder({
          customerId: targetCustomer,
          styleId: activeStyle.id,
          styleVersionId: activeVersion.id,
          mode,
          startDate,
          dueDate,
          notes,
          matrix: matrixCells,
          sourceOverrides,
          serviceFeePerPiece: Number(serviceFee) || 0,
          chargeOwnTrims,
          sellingPricePerPiece: mode === 'own' ? Number(sellingPrice) || 0 : 0,
          initialStatus: 'draft'
        })
        .then(setPreview)
        .catch(() => {})
    }, 150)
    return () => clearTimeout(timer)
  }, [
    activeStyle,
    activeVersion,
    totalMatrixQty,
    customerId,
    customersQuery.data,
    mode,
    startDate,
    dueDate,
    notes,
    matrixCells,
    sourceOverrides,
    serviceFee,
    chargeOwnTrims,
    sellingPrice
  ])

  function buildSewingInput(initialStatus: 'draft' | 'confirmed') {
    const targetCustomer = customerId || customersQuery.data?.[0]?.id
    if (!targetCustomer || !activeStyle || !activeVersion || totalMatrixQty <= 0) return null
    return {
      customerId: targetCustomer,
      styleId: activeStyle.id,
      styleVersionId: activeVersion.id,
      mode,
      startDate,
      dueDate,
      notes,
      matrix: matrixCells,
      sourceOverrides,
      serviceFeePerPiece: Number(serviceFee) || 0,
      chargeOwnTrims,
      sellingPricePerPiece: mode === 'own' ? Number(sellingPrice) || 0 : 0,
      initialStatus
    } as const
  }

  async function approveSewingOrder(): Promise<{ orderNumber: string } | null> {
    const payload = buildSewingInput('confirmed')
    if (!payload) return null
    try {
      const res = await window.api.createApprovedDepartmentOrder({
        department: 'sewing',
        approved: true,
        payload
      })
      pushToast('success', t('sewing.createdOk'))
      setMatrixMap({})
      setPreview(null)
      await qc.invalidateQueries({ queryKey: ['production-orders'] })
      return { orderNumber: res.orderNumber }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
      throw err
    }
  }

  async function handleSaveStyle(e: React.FormEvent) {
    e.preventDefault()
    const sizes = sizesStr
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const colors = colorsStr
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)
    try {
      await window.api.saveStyle({
        code: styleCode,
        name: styleName,
        sizes,
        colors,
        versionNo: 'v1',
        notes: '',
        attachments,
        bomLines: bomLines.map((b) => ({
          groupName: b.groupName,
          itemId: b.itemId,
          qtyPerPiece: Math.max(0.001, Number(b.qtyPerPiece) || 1),
          sizeVariations: {},
          wastePct: Math.max(0, Number(b.wastePct) || 0),
          sourceDefault: b.sourceDefault
        })),
        routingOperationIds: selectedOps
      })
      pushToast('success', t('common.save'))
      setStyleModalOpen(false)
      setStyleCode('')
      setStyleName('')
      setBomLines([])
      setSelectedOps([])
      setAttachments([])
      await qc.invalidateQueries({ queryKey: ['sewing-styles'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleSaveOperation(e: React.FormEvent) {
    e.preventDefault()
    try {
      await window.api.saveSewingOperation({
        code: opCode,
        name: opName,
        samMinutes: Math.max(0.1, Number(opSam) || 1),
        skillLevel: opSkill,
        pieceRate: Math.max(0, Number(opPieceRate) || 0)
      })
      pushToast('success', t('common.save'))
      setOpModalOpen(false)
      setOpCode('')
      setOpName('')
      await qc.invalidateQueries({ queryKey: ['sewing-operations'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  const styleColumns = useMemo<ColumnDef<StyleDto, unknown>[]>(
    () => [
      { accessorKey: 'code', header: () => t('sewing.styleCode') },
      { accessorKey: 'name', header: () => t('sewing.styleName') },
      {
        id: 'sizes',
        header: () => t('sewing.sizesLabel'),
        cell: ({ row }) => row.original.sizes.join(' / ')
      },
      {
        id: 'colors',
        header: () => t('sewing.colorsLabel'),
        cell: ({ row }) => row.original.colors.join(' / ')
      },
      {
        id: 'bomCount',
        header: () => t('sewing.bomLinesTitle'),
        cell: ({ row }) => row.original.versions[0]?.bomLines.length ?? 0
      }
    ],
    [t]
  )

  const opColumns = useMemo<ColumnDef<SewingOperationDto, unknown>[]>(
    () => [
      { accessorKey: 'code', header: () => t('sewing.opCode') },
      { accessorKey: 'name', header: () => t('sewing.opName') },
      {
        accessorKey: 'samMinutes',
        header: () => t('sewing.samMinutes'),
        meta: { align: 'numeric' }
      },
      {
        accessorKey: 'skillLevel',
        header: () => t('sewing.skillLevel'),
        cell: (c) => t(`sewing.skills.${c.getValue() as string}`)
      },
      {
        accessorKey: 'pieceRateInt',
        header: () => t('sewing.pieceRate'),
        meta: { align: 'numeric' },
        cell: (c) => {
          const v = c.getValue() as number | null
          return v === null ? t('dashboard.hiddenByRole') : formatMoney(v)
        }
      }
    ],
    [t]
  )

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('sewing.title')}
        subtitle={t('sewing.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant={mode === 'own' ? 'primary' : 'ghost'}
              size="sm"
              type="button"
              onClick={() => setMode('own')}
            >
              {t('sewing.modeOwn')}
            </Button>
            <Button
              variant={mode === 'cmt' ? 'primary' : 'ghost'}
              size="sm"
              type="button"
              onClick={() => setMode('cmt')}
            >
              {t('sewing.modeCmt')}
            </Button>
            <Button
              variant={mode === 'mixed' ? 'primary' : 'ghost'}
              size="sm"
              type="button"
              onClick={() => setMode('mixed')}
            >
              {t('sewing.modeMixed')}
            </Button>
          </div>
        }
      />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('sewing.title')} />
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as SewingTab)}
        items={[
          { value: 'order', label: t('sewing.tabNewOrder') },
          { value: 'shopfloor', label: t('sewing.tabShopFloor') },
          { value: 'styles', label: t('sewing.tabStyles'), badge: stylesQuery.data?.length },
          { value: 'operations', label: t('sewing.tabOperations'), badge: opsQuery.data?.length }
        ]}
      />

      {tab === 'order' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-8 flex flex-col gap-5">
            <Section title={t('sewing.tabNewOrder')}>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Select
                  label={t('sewing.customer')}
                  value={customerId || customersQuery.data?.[0]?.id || ''}
                  onChange={(e) => setCustomerId(Number(e.target.value))}
                >
                  {(customersQuery.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>

                <Select
                  label={t('sewing.styleLabel')}
                  value={activeStyle?.id ?? ''}
                  onChange={(e) => {
                    const nextId = Number(e.target.value)
                    setStyleId(nextId)
                    setStyleVersionId(0)
                    setMatrixMap({})
                  }}
                >
                  {(stylesQuery.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </Select>

                <Select
                  label={t('sewing.versionLabel')}
                  value={activeVersion?.id ?? ''}
                  onChange={(e) => setStyleVersionId(Number(e.target.value))}
                >
                  {(activeStyle?.versions ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.versionNo}
                    </option>
                  ))}
                </Select>

                <Input
                  label={t('sewing.startDate')}
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
                <Input
                  label={t('sewing.dueDate')}
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
                {mode === 'own' ? (
                  <Input
                    label={t('sewing.sellingPrice')}
                    type="number"
                    step="0.5"
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                  />
                ) : (
                  <Input
                    label={t('sewing.serviceFee')}
                    type="number"
                    step="0.5"
                    value={serviceFee}
                    onChange={(e) => setServiceFee(e.target.value)}
                  />
                )}
              </div>

              {mode === 'own' && (
                <div className="mt-4">
                  <ProfitBreakEvenCard
                    qty={
                      preview?.totalQty ??
                      Math.max(
                        1,
                        Object.values(matrixMap).reduce((s, q) => s + (q || 0), 0)
                      )
                    }
                    unitLabel="قطعة"
                    materialCostTotalEgp={
                      manualMaterialCost ??
                      (preview?.materialCostInt !== null &&
                      preview?.materialCostInt !== undefined &&
                      preview.materialCostInt > 0
                        ? fromMoneyInt(preview.materialCostInt).toNumber()
                        : null)
                    }
                    onMaterialCostChange={setManualMaterialCost}
                    fixedSetupCostEgp={0}
                    otherVariableCostTotalEgp={
                      preview
                        ? fromMoneyInt(
                            (preview.laborCostInt ?? 0) + (preview.overheadCostInt ?? 0)
                          ).toNumber()
                        : 0
                    }
                    profitPct={profitPct}
                    onProfitPctChange={setProfitPct}
                    onApplySellingPrice={handleApplySelling}
                  />
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                <Input
                  label={t('hr.notes')}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="min-w-[260px]"
                />
                {mode !== 'own' && (
                  <label className="flex items-center gap-2 text-xs font-semibold text-text cursor-pointer pt-4">
                    <input
                      type="checkbox"
                      checked={chargeOwnTrims}
                      onChange={(e) => setChargeOwnTrims(e.target.checked)}
                      className="w-4 h-4 accent-primary rounded"
                    />
                    <span>{t('sewing.chargeOwnTrims')}</span>
                  </label>
                )}
              </div>
            </Section>

            {/* Size x Color Matrix */}
            <Section
              title={t('sewing.matrixTitle')}
              actions={<Badge tone="info">{totalMatrixQty} {t('costing.unitPiece')}</Badge>}
            >
              {!activeStyle ? (
                <EmptyState
                  title={t('sewing.tabStyles')}
                  action={
                    <Button size="sm" type="button" onClick={() => setTab('styles')}>
                      {t('sewing.addStyle')}
                    </Button>
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-center border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border text-text-muted">
                        <th className="py-2 px-3 text-right">{t('sewing.colorCol')}</th>
                        {activeStyle.sizes.map((sz) => (
                          <th key={sz} className="py-2 px-2">
                            {sz}
                          </th>
                        ))}
                        <th className="py-2 px-3 text-primary">{t('sewing.totalCol')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeStyle.colors.map((color) => {
                        const rowSum = activeStyle.sizes.reduce(
                          (s, sz) => s + (matrixMap[`${sz}::${color}`] ?? 0),
                          0
                        )
                        return (
                          <tr key={color} className="border-b border-border">
                            <td className="py-2 px-3 text-right font-semibold">{color}</td>
                            {activeStyle.sizes.map((sz) => {
                              const key = `${sz}::${color}`
                              return (
                                <td key={sz} className="py-1.5 px-1.5">
                                  <input
                                    type="number"
                                    min="0"
                                    value={matrixMap[key] ?? 0}
                                    onChange={(e) =>
                                      setMatrixMap((prev) => ({
                                        ...prev,
                                        [key]: Math.max(0, Math.round(Number(e.target.value) || 0))
                                      }))
                                    }
                                    className="w-16 h-8 text-center rounded-lg bg-surface-subtle border border-border tabular-nums outline-none focus:border-primary"
                                  />
                                </td>
                              )
                            })}
                            <td className="py-2 px-3 font-bold tabular-nums text-primary">
                              {rowSum}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            {/* Material Requirements & SEWING Shortage Check */}
            {preview && preview.requirements.length > 0 && (
              <Section title={t('sewing.requirementsTitle')}>
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border text-text-muted">
                        <th className="py-2 px-2">{t('inventory.name')}</th>
                        <th className="py-2 px-2">{t('sewing.source')}</th>
                        <th className="py-2 px-2">{t('sewing.requiredQty')}</th>
                        <th className="py-2 px-2">{t('sewing.availableSewing')}</th>
                        <th className="py-2 px-2">{t('sewing.shortage')}</th>
                        <th className="py-2 px-2">{t('inventory.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.requirements.map((req) => (
                        <tr key={`${req.itemId}-${req.groupName}`} className="border-b border-border">
                          <td className="py-2 px-2 font-semibold">{req.itemName}</td>
                          <td className="py-2 px-2">
                            <select
                              value={req.source}
                              onChange={(e) =>
                                setSourceOverrides((prev) => ({
                                  ...prev,
                                  [String(req.itemId)]: e.target.value as OwnerType
                                }))
                              }
                              className="h-7 px-2 rounded-lg bg-surface-subtle border border-border text-xs"
                            >
                              <option value="own">{t('inventory.ownerOwn')}</option>
                              <option value="customer">{t('inventory.ownerCustomer')}</option>
                            </select>
                          </td>
                          <td className="py-2 px-2 tabular-nums">
                            {formatQty(req.totalWithWasteInt)} {req.unit}
                          </td>
                          <td className="py-2 px-2 tabular-nums">
                            {formatQty(req.availableInSewingInt)} {req.unit}
                          </td>
                          <td className="py-2 px-2 tabular-nums font-bold text-danger">
                            {req.shortageInt > 0 ? formatQty(req.shortageInt) : '0'}
                          </td>
                          <td className="py-2 px-2">
                            {req.shortageStatus === 'ok' ? (
                              <StatusBadge tone="success">{t('sewing.availableOk')}</StatusBadge>
                            ) : req.shortageStatus === 'waiting_customer_fabric' ? (
                              <StatusBadge tone="warning">
                                {t('sewing.waitingCustomerFabric')}
                              </StatusBadge>
                            ) : (
                              <StatusBadge tone="info">
                                {t('sewing.suggestPurchaseOrTransfer')}
                              </StatusBadge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            )}
          </div>

          {preview && (
            <div className="xl:col-span-8">
              <CostApprovalPanel
                lines={[
                  ...preview.requirements.map((req) => ({
                    key: `${req.itemId}-${req.groupName}`,
                    category: req.groupName,
                    description: req.itemName,
                    isFixed: false,
                    costInt:
                      req.avgCostInt === null
                        ? null
                        : Math.round((req.avgCostInt * req.totalWithWasteInt) / 1000)
                  })),
                  {
                    key: 'labor',
                    category: 'labor',
                    description: t('sewing.laborCost'),
                    isFixed: false,
                    costInt: preview.laborCostInt
                  },
                  {
                    key: 'overhead',
                    category: 'overhead',
                    description: t('sewing.overheadCost'),
                    isFixed: false,
                    costInt: preview.overheadCostInt
                  }
                ]}
                totals={{
                  qty: preview.totalQty,
                  unitLabel: 'قطعة',
                  totalCostInt: preview.estimatedCostInt,
                  unitCostInt:
                    preview.totalQty > 0 && preview.estimatedCostInt !== null
                      ? Math.round(preview.estimatedCostInt / preview.totalQty)
                      : null,
                  sellingInt: preview.sellingPriceInt,
                  profitInt: preview.profitInt,
                  marginPctInt: preview.profitMarginPctInt
                }}
                resetKey={JSON.stringify([matrixCells, mode, serviceFee, sellingPrice, chargeOwnTrims, sourceOverrides, startDate, dueDate])}
                approveDisabledReason={totalMatrixQty <= 0 ? t('sewing.matrixTitle') : null}
                onApprove={approveSewingOrder}
              />
            </div>
          )}

          {/* Right Column: Live Costing Summary */}
          <div className="xl:col-span-4 sys-card p-[var(--card-p)] flex flex-col gap-4 sticky top-14">
            <div className="flex items-center justify-between">
              <h2 className="text-md font-bold text-text">{t('sewing.summaryTitle')}</h2>
              <Badge tone="info">{t('costing.liveBadge')}</Badge>
            </div>

            {!preview ? (
              <p className="text-xs text-text-subtle">{t('sewing.matrixTitle')}</p>
            ) : (
              <div className="flex flex-col gap-3 text-sm tabular-nums">
                <div className="rounded-xl bg-surface-subtle border border-border divide-y divide-border text-xs">
                  <div className="flex justify-between p-2.5">
                    <span>{t('sewing.materialCost')}</span>
                    <strong>
                      {preview.materialCostInt === null
                        ? t('dashboard.hiddenByRole')
                        : `${formatMoney(preview.materialCostInt)} ${t('app.currency')}`}
                    </strong>
                  </div>
                  <div className="flex justify-between p-2.5">
                    <span>{t('sewing.laborCost')}</span>
                    <strong>
                      {preview.laborCostInt === null
                        ? t('dashboard.hiddenByRole')
                        : `${formatMoney(preview.laborCostInt)} ${t('app.currency')}`}
                    </strong>
                  </div>
                  <div className="flex justify-between p-2.5">
                    <span>{t('sewing.overheadCost')}</span>
                    <strong>
                      {preview.overheadCostInt === null
                        ? t('dashboard.hiddenByRole')
                        : `${formatMoney(preview.overheadCostInt)} ${t('app.currency')}`}
                    </strong>
                  </div>
                </div>

                <div className="flex justify-between">
                  <span>{t('production.estimatedCost')}</span>
                  <strong>
                    {preview.estimatedCostInt === null
                      ? t('dashboard.hiddenByRole')
                      : `${formatMoney(preview.estimatedCostInt)} ${t('app.currency')}`}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('production.sellingPrice')}</span>
                  <strong>
                    {formatMoney(preview.sellingPriceInt)} {t('app.currency')}
                  </strong>
                </div>
                <div className="flex justify-between text-text-muted text-xs">
                  <span>{t('sewing.vatAmount')}</span>
                  <strong>
                    {preview.vatAmountInt === null
                      ? t('dashboard.hiddenByRole')
                      : `${formatMoney(preview.vatAmountInt)} ${t('app.currency')}`}
                  </strong>
                </div>
                <div
                  className={`flex justify-between font-bold ${
                    preview.profitInt !== null && preview.profitInt < 0
                      ? 'text-danger'
                      : 'text-success'
                  }`}
                >
                  <span>{t('production.profit')}</span>
                  <span>
                    {preview.profitInt === null
                      ? t('dashboard.hiddenByRole')
                      : `${formatMoney(preview.profitInt)} ${t('app.currency')}`}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-text-muted">
                  <span>{t('production.margin')}</span>
                  <strong>
                    {preview.profitMarginPctInt === null
                      ? t('dashboard.hiddenByRole')
                      : formatPercent(preview.profitMarginPctInt)}
                  </strong>
                </div>

                <div className="pt-2 border-t border-border text-[11px] text-text-muted">
                  {t('sewing.approvalInCostSheet')}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'styles' && (
        <div className="flex flex-col gap-4">
          <div className="flex justify-end">
            <Button
              size="sm"
              type="button"
              onClick={() => {
                const firstItem = itemsQuery.data?.[0]?.id
                if (firstItem && bomLines.length === 0) {
                  setBomLines([
                    {
                      groupName: 'body',
                      itemId: firstItem,
                      qtyPerPiece: '1.35',
                      wastePct: String(settings.num('sewing_waste_pct', 6)),
                      sourceDefault: 'own'
                    }
                  ])
                }
                setStyleModalOpen(true)
              }}
            >
              <Icon icon={Plus} size={14} />
              <span>{t('sewing.addStyle')}</span>
            </Button>
          </div>
          <DataTable
            data={stylesQuery.data ?? []}
            columns={styleColumns}
            loading={stylesQuery.isLoading}
          />
        </div>
      )}

      {tab === 'shopfloor' && <SewingShopFloorPanel />}

      {tab === 'operations' && (
        <div className="flex flex-col gap-4">
          <div className="flex justify-end">
            <Button size="sm" type="button" onClick={() => setOpModalOpen(true)}>
              <Icon icon={Plus} size={14} />
              <span>{t('sewing.addOperation')}</span>
            </Button>
          </div>
          <DataTable
            data={opsQuery.data ?? []}
            columns={opColumns}
            loading={opsQuery.isLoading}
          />
        </div>
      )}

      {/* Add Style + BOM Modal */}
      <Modal
        open={styleModalOpen}
        onOpenChange={setStyleModalOpen}
        title={t('sewing.addStyle')}
        wide
      >
        <form onSubmit={handleSaveStyle} className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label={t('sewing.styleCode')}
              value={styleCode}
              onChange={(e) => setStyleCode(e.target.value)}
              required
            />
            <Input
              label={t('sewing.styleName')}
              value={styleName}
              onChange={(e) => setStyleName(e.target.value)}
              required
            />
            <Input
              label={t('sewing.sizesLabel')}
              value={sizesStr}
              onChange={(e) => setSizesStr(e.target.value)}
              required
            />
            <Input
              label={t('sewing.colorsLabel')}
              value={colorsStr}
              onChange={(e) => setColorsStr(e.target.value)}
              required
            />
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-text-muted">{t('sewing.attachmentsLabel')}</span>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() =>
                void window.api.pickStyleAttachments().then((paths) => {
                  if (paths.length > 0) setAttachments((p) => [...p, ...paths])
                })
              }
            >
              <Icon icon={Paperclip} size={13} />
              <span>{t('sewing.pickAttachments')}</span>
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-text-muted">{t('sewing.bomLinesTitle')}</span>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() =>
                  setBomLines((p) => [
                    ...p,
                    {
                      groupName: 'trims',
                      itemId: itemsQuery.data?.[0]?.id ?? 1,
                      qtyPerPiece: '1',
                      wastePct: String(settings.num('sewing_waste_pct', 3)),
                      sourceDefault: 'own'
                    }
                  ])
                }
              >
                <Icon icon={Plus} size={13} />
                <span>{t('sewing.addBomLine')}</span>
              </Button>
            </div>
            {bomLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-2">
                  <Select
                    value={line.groupName}
                    onChange={(e) =>
                      setBomLines((p) =>
                        p.map((x, i) =>
                          i === idx ? { ...x, groupName: e.target.value as BomGroup } : x
                        )
                      )
                    }
                  >
                    {BOM_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {t(`sewing.bomGroups.${g}`)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-4">
                  <Select
                    value={line.itemId}
                    onChange={(e) =>
                      setBomLines((p) =>
                        p.map((x, i) =>
                          i === idx ? { ...x, itemId: Number(e.target.value) } : x
                        )
                      )
                    }
                  >
                    {(itemsQuery.data ?? []).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({fromQtyInt(it.currentQtyInt).toString()} {it.unit})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    step="0.001"
                    value={line.qtyPerPiece}
                    onChange={(e) =>
                      setBomLines((p) =>
                        p.map((x, i) => (i === idx ? { ...x, qtyPerPiece: e.target.value } : x))
                      )
                    }
                  />
                </div>
                <div className="col-span-1">
                  <Input
                    type="number"
                    step="0.5"
                    value={line.wastePct}
                    onChange={(e) =>
                      setBomLines((p) =>
                        p.map((x, i) => (i === idx ? { ...x, wastePct: e.target.value } : x))
                      )
                    }
                  />
                </div>
                <div className="col-span-2">
                  <Select
                    value={line.sourceDefault}
                    onChange={(e) =>
                      setBomLines((p) =>
                        p.map((x, i) =>
                          i === idx ? { ...x, sourceDefault: e.target.value as OwnerType } : x
                        )
                      )
                    }
                  >
                    <option value="own">{t('inventory.ownerOwn')}</option>
                    <option value="customer">{t('inventory.ownerCustomer')}</option>
                  </Select>
                </div>
                <div className="col-span-1">
                  <Button
                    variant="danger"
                    size="sm"
                    type="button"
                    onClick={() => setBomLines((p) => p.filter((_, i) => i !== idx))}
                  >
                    <Icon icon={Trash2} size={13} />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-bold text-text-muted">{t('sewing.routingTitle')}</span>
            <div className="flex flex-wrap gap-2">
              {(opsQuery.data ?? []).map((op) => {
                const checked = selectedOps.includes(op.id)
                return (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() =>
                      setSelectedOps((p) =>
                        checked ? p.filter((x) => x !== op.id) : [...p, op.id]
                      )
                    }
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                      checked
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-subtle text-text border-border'
                    }`}
                  >
                    {op.name} ({op.samMinutes}m / {fromMoneyInt(op.pieceRateInt ?? 0).toString()})
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setStyleModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      {/* Add Operation Modal */}
      <Modal open={opModalOpen} onOpenChange={setOpModalOpen} title={t('sewing.addOperation')}>
        <form onSubmit={handleSaveOperation} className="flex flex-col gap-4">
          <Input
            label={t('sewing.opCode')}
            value={opCode}
            onChange={(e) => setOpCode(e.target.value)}
            required
          />
          <Input
            label={t('sewing.opName')}
            value={opName}
            onChange={(e) => setOpName(e.target.value)}
            required
          />
          <div className="grid grid-cols-3 gap-3">
            <Input
              label={t('sewing.samMinutes')}
              type="number"
              step="0.1"
              value={opSam}
              onChange={(e) => setOpSam(e.target.value)}
              required
            />
            <Select
              label={t('sewing.skillLevel')}
              value={opSkill}
              onChange={(e) => setOpSkill(e.target.value as SkillLevel)}
            >
              {SKILL_LEVELS.map((sk) => (
                <option key={sk} value={sk}>
                  {t(`sewing.skills.${sk}`)}
                </option>
              ))}
            </Select>
            <Input
              label={t('sewing.pieceRate')}
              type="number"
              step="0.25"
              value={opPieceRate}
              onChange={(e) => setOpPieceRate(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setOpModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
