import { useCallback, useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fromMoneyInt } from '@shared/money'
import { formatMoney } from '@renderer/lib/format'
import { statusLabel } from '@renderer/lib/status'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { SilkPrintPreviewModal } from './SilkPrintPreviewModal'
import { TechPackPanel } from './TechPackPanel'
import { SilkSettlementModal } from './SilkSettlementModal'
import { SilkShareModal } from './SilkShareModal'
import { SilkRepeatOrderModal } from './SilkRepeatOrderModal'
import { SizeMatrixGrid } from '@renderer/components/shared/SizeMatrixGrid'
import { DEFAULT_SIZES, gridToMatrix, matrixTotals, normalizeQty } from '@shared/sizeMatrix'
import { ProfitBreakEvenCard } from '@renderer/components/shared/ProfitBreakEvenCard'
import { localIsoDate } from '@renderer/lib/format'
import { useFormDraft } from '@renderer/lib/formDraft'
import { DraftStatus } from '@renderer/components/shared/DraftStatus'

import { SilkDeliveryPanel } from './SilkDeliveryPanel'

export function SilkScreenOrdersTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  // فلتر وبحث وصفحات (حل 13) — القايمة كانت بترجع كل الأوامر بلا فلتر ولا تاريخ
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'draft' | 'approved' | 'in_progress' | 'completed' | 'delivered' | 'cancelled'
  >('all')
  const [customerFilter, setCustomerFilter] = useState<number>(0)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  useEffect(() => {
    setPage(1)
  }, [search, statusFilter, customerFilter, fromDate, toDate, pageSize])

  const ordersQ = useQuery({
    queryKey: ['silk-orders-search', search, statusFilter, customerFilter, fromDate, toDate, page, pageSize],
    queryFn: () =>
      window.api.searchSilkOrdersV2({
        search: search.trim() || undefined,
        status: statusFilter,
        customerId: customerFilter > 0 ? customerFilter : undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        page,
        pageSize
      })
  })
  const customersQ = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })
  const inksQ = useQuery({ queryKey: ['silk-inks'], queryFn: () => window.api.listSilkInkTypes() })

  const [selectedId, setSelectedId] = useState<number>(0)
  const detailQ = useQuery({
    queryKey: ['silk-order-detail', selectedId],
    queryFn: () => window.api.getSilkOrderDetailV2(selectedId),
    enabled: selectedId > 0
  })

  // Quick create form
  const today = localIsoDate()
  const [sourceType, setSourceType] = useState<'external' | 'internal_sewing'>('external')
  const [customerId, setCustomerId] = useState<number>(1)
  const [productName, setProductName] = useState('')
  const [designName, setDesignName] = useState('')
  const [priority, setPriority] = useState<'normal' | 'urgent' | 'critical'>('normal')
  // حل 13: الشبكة هي مصدر الكمية — الخلية = مقاس × لون، والإجمالي بيتجمع لوحده
  const [matrixValues, setMatrixValues] = useState<Record<string, string>>({})
  const [garmentColors] = useState<string[]>(['أسود'])
  const matrixCells = garmentColors.flatMap((color) =>
    DEFAULT_SIZES.map((size) => ({
      size,
      color,
      qty: normalizeQty(matrixValues[`${size}|${color}`])
    }))
  )
  const matrixTotal = matrixTotals(matrixCells).total
  const qty = String(matrixTotal)
  const [blanksSource, setBlanksSource] = useState<'own' | 'customer'>('customer')
  const [sellingPrice, setSellingPrice] = useState('')
  const [matCost, setMatCost] = useState<number | null>(null)
  const [profitPct, setProfitPct] = useState<number | null>(null)
  const handleApplySelling = useCallback(
    (res: { unitPriceEgp: number }) => {
      if (res.unitPriceEgp > 0) setSellingPrice(String(res.unitPriceEgp))
    },
    []
  )
  const [designImagePath, setDesignImagePath] = useState('')
  // بصمة نسخة التصميم اللي جوّه البرنامج (حل 5)
  const [designImageHash, setDesignImageHash] = useState('')
  const [designImageBytes, setDesignImageBytes] = useState(0)
  const [noteText, setNoteText] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [settleOrderId, setSettleOrderId] = useState<number | null>(null)
  const [shareOrderId, setShareOrderId] = useState<number | null>(null)
  const [repeatSource, setRepeatSource] = useState<{ id: number; orderNumber: string } | null>(null)

  // حل 2: مسودة الفورم بتتحفظ في القاعدة بعد ما الكتابة تهدى لحظة، وبترجع لو
  // الجهاز اتقفل أو الكهربا قطعت قبل ما الأمر يتعمل.
  const draft = useFormDraft({
    scope: 'silk.order-create',
    values: {
      sourceType,
      customerId,
      productName,
      designName,
      priority,
      matrixValues,
      blanksSource,
      sellingPrice,
      designImagePath,
      designImageHash
    },
    onRestore: (payload) => {
      setSourceType(payload.sourceType === 'internal_sewing' ? 'internal_sewing' : 'external')
      if (payload.customerId) setCustomerId(payload.customerId)
      setProductName(payload.productName ?? '')
      setDesignName(payload.designName ?? '')
      setPriority(payload.priority ?? 'normal')
      setMatrixValues(payload.matrixValues ?? {})
      setBlanksSource(payload.blanksSource === 'own' ? 'own' : 'customer')
      setSellingPrice(payload.sellingPrice ?? '')
      setDesignImagePath(payload.designImagePath ?? '')
      setDesignImageHash(payload.designImageHash ?? '')
    },
    onReset: () => {
      setProductName('')
      setDesignName('')
      setPriority('normal')
      setMatrixValues({})
      setBlanksSource('customer')
      setSellingPrice('')
      setDesignImagePath('')
      setDesignImageHash('')
      setDesignImageBytes(0)
    }
  })

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (matrixTotal <= 0) {
      pushToast('error', t('silkscreen.sizeEntryEmpty'))
      return
    }
    try {
      const created = await window.api.createSilkOrderV2({
        sourceType,
        customerId: customerId || (customersQ.data?.[0]?.id ?? 1),
        productName,
        designName,
        positionsText: 'صدر',
        pressType: 'manual_carousel',
        fabricType: 'cotton',
        priority,
        startDate: today,
        dueDate: today,
        designImagePath,
        designImageHash,
        designImageBytes,
        designVersion: 'v1',
        customerApproved: true,
        isRush: priority !== 'normal',
        sellingPricePerPiece: Number(sellingPrice) || 0,
        approveImmediately: true,
        matrix: gridToMatrix(matrixCells, { sizes: DEFAULT_SIZES, colors: garmentColors }).map((cell) => ({
          size: cell.size,
          garmentColor: cell.color,
          qty: cell.qty,
          blanksSource
        })),
        positions: [
          {
            positionType: 'front',
            widthCm: 28,
            heightCm: 32,
            offsetFromCollarCm: 8,
            offsetFromCenterCm: 0,
            referencePoint: 'collar'
          }
        ],
        colors: [
          {
            colorName: 'لون أساسي',
            isUnderbase: false,
            inkTypeId: inksQ.data?.[0]?.id ?? 1,
            meshCount: 55,
            areaCm2: 350,
            coveragePct: 50,
            screenMode: 'new'
          }
        ]
      })
      pushToast('success', `${t('silkscreen.createdOk')}: ${created.orderNumber}`)
      setSelectedId(created.id)
      draft.clearDraft()
      await qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
      await qc.invalidateQueries({ queryKey: ['silk-orders-search'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleTransition = async (
    nextStatus: 'approved' | 'in_progress' | 'completed' | 'delivered' | 'cancelled'
  ) => {
    if (!selectedId) return
    try {
      let reason = ''
      if (nextStatus === 'cancelled') {
        reason = window.prompt('سبب الإلغاء:') ?? ''
        if (!reason.trim()) return
      }
      await window.api.transitionSilkOrderStatus({ orderId: selectedId, nextStatus, reason })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
      await qc.invalidateQueries({ queryKey: ['silk-orders-search'] })
      await qc.invalidateQueries({ queryKey: ['silk-order-detail', selectedId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleAddNote = async () => {
    if (!selectedId || !noteText.trim()) return
    try {
      await window.api.addSilkOrderNote(selectedId, noteText)
      setNoteText('')
      await qc.invalidateQueries({ queryKey: ['silk-order-detail', selectedId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const detail = detailQ.data
  const ordersPage = ordersQ.data
  const orders = ordersPage?.rows ?? []
  const totalOrders = ordersPage?.total ?? 0
  const fromRow = totalOrders === 0 ? 0 : (ordersPage!.page - 1) * ordersPage!.pageSize + 1
  const toRow = ordersPage ? Math.min(ordersPage.page * ordersPage.pageSize, totalOrders) : 0
  const hasPrev = (ordersPage?.page ?? 1) > 1
  const hasNext = ordersPage ? ordersPage.page * ordersPage.pageSize < totalOrders : false

  const designCopyQ = useQuery({
    queryKey: ['silk-design-copy', selectedId],
    queryFn: () => window.api.verifySilkDesignCopy(selectedId),
    enabled: selectedId > 0
  })

  const handleAttachDesignCopy = async () => {
    if (!selectedId) return
    try {
      const res = await window.api.attachSilkDesignCopy(selectedId)
      if (res.canceled || !res.copy) return
      pushToast('success', `تم نسخ نسخة التصميم داخل البرنامج — البصمة ${res.copy.hash.slice(0, 8)}`)
      await qc.invalidateQueries({ queryKey: ['silk-design-copy', selectedId] })
      await qc.invalidateQueries({ queryKey: ['silk-order-detail', selectedId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const designCopyStatus = designCopyQ.data?.status ?? null

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.createBtn')}>
        <form onSubmit={handleCreate} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
          <Select
            label={t('silkscreen.sourceLabel')}
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value as 'external' | 'internal_sewing')}
          >
            <option value="external">{t('silkscreen.sourceExternal')}</option>
            <option value="internal_sewing">{t('silkscreen.sourceInternal')}</option>
          </Select>
          <Select
            label={t('sewing.customer')}
            value={customerId}
            onChange={(e) => setCustomerId(Number(e.target.value))}
          >
            {(customersQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Input label={t('common.name')} value={productName} onChange={(e) => setProductName(e.target.value)} required />
          <Input label={t('silkscreen.designName')} value={designName} onChange={(e) => setDesignName(e.target.value)} required />
          <Select label="الأولوية" value={priority} onChange={(e) => setPriority(e.target.value as 'normal' | 'urgent' | 'critical')}>
            <option value="normal">{t('silkscreen.priorityNormal')}</option>
            <option value="urgent">{t('silkscreen.priorityUrgent')}</option>
            <option value="critical">{t('silkscreen.priorityCritical')}</option>
          </Select>
          <div className="col-span-full">
            <p className="text-xs font-semibold text-text-muted mb-1">{t('silkscreen.sizeEntryTitle')}</p>
            <SizeMatrixGrid
              sizes={DEFAULT_SIZES}
              colors={garmentColors}
              values={matrixValues}
              onChange={(key, value) =>
                setMatrixValues((prev) => ({ ...prev, [key]: value }))
              }
            />
            <p className="text-xs text-text-muted mt-1">
              {t('silkscreen.sizeEntryTotal')}: <strong className="tabular-nums">{matrixTotal}</strong>
            </p>
          </div>
          <Select label={t('silkscreen.blanksSourceLabel')} value={blanksSource} onChange={(e) => setBlanksSource(e.target.value as 'own' | 'customer')}>
            <option value="customer">{t('silkscreen.blanksCustomer')}</option>
            <option value="own">{t('silkscreen.blanksOwn')}</option>
          </Select>
          <div className="flex gap-2 items-end">
            <Input label={t('silkscreen.sellingPrice')} type="number" value={sellingPrice} onChange={(e) => setSellingPrice(e.target.value)} />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={async () => {
                try {
                  // حل 5: الملف بيتنسخ جوّه البرنامج فورًا مع بصمته، فالأمر
                  // مايفضلش بلا تصميم لو الفلاشة اتشالت أو الملف اتحرك.
                  const picked = await window.api.pickSilkDesignFile()
                  if (picked) {
                    setDesignImagePath(picked.storedPath)
                    setDesignImageHash(picked.hash)
                    setDesignImageBytes(picked.bytes)
                    pushToast(
                      'success',
                      `تم نسخ التصميم داخل البرنامج — ${picked.fileName} (البصمة ${picked.hash.slice(0, 8)})`
                    )
                  }
                } catch (err) {
                  pushToast('error', err instanceof Error ? err.message : t('common.error'))
                }
              }}
            >
              {t('silkscreen.pickDesignImageBtn')}
            </Button>
            <Button type="submit" size="sm">{t('silkscreen.createBtn')}</Button>
          </div>
          {designImageHash && (
            <p className="col-span-full text-[11px] text-emerald-700">
              نسخة التصميم محفوظة داخل البرنامج — البصمة <span className="font-mono">{designImageHash.slice(0, 12)}</span>
              {designImageBytes > 0 && ` — ${(designImageBytes / 1024).toFixed(0)} كيلوبايت`}
            </p>
          )}
          <DraftStatus
            restoredAt={draft.restoredAt}
            savedAt={draft.savedAt}
            state={draft.state}
            onClear={draft.clearDraft}
            onDismissRestored={draft.dismissRestoredNotice}
          />
          <div className="col-span-full mt-2">
            <ProfitBreakEvenCard
              qty={Math.max(1, Number(qty) || 1)}
              unitLabel="قطعة"
              materialCostTotalEgp={matCost}
              onMaterialCostChange={setMatCost}
              fixedSetupCostEgp={0}
              otherVariableCostTotalEgp={0}
              profitPct={profitPct}
              onProfitPctChange={setProfitPct}
              onApplySellingPrice={handleApplySelling}
            />
          </div>
        </form>
      </Section>

      <Section title={t('silkscreen.tabOrders')}>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end mb-3">
          <Input
            label={t('silkscreen.filterSearch')}
            placeholder={t('silkscreen.filterSearchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            label={t('silkscreen.filterStatus')}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          >
            <option value="all">{t('silkscreen.filterAll')}</option>
            <option value="draft">{t('productionStatus.draft')}</option>
            <option value="approved">{t('productionStatus.approved')}</option>
            <option value="in_progress">{t('productionStatus.in_progress')}</option>
            <option value="completed">{t('productionStatus.completed')}</option>
            <option value="delivered">{t('productionStatus.delivered')}</option>
            <option value="cancelled">{t('productionStatus.cancelled')}</option>
          </Select>
          <Select
            label={t('silkscreen.filterCustomer')}
            value={customerFilter}
            onChange={(e) => setCustomerFilter(Number(e.target.value))}
          >
            <option value={0}>{t('silkscreen.filterAll')}</option>
            {(customersQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Input
            label={t('silkscreen.filterFromDate')}
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            label={t('silkscreen.filterToDate')}
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
          <div className="flex flex-col gap-1">
            <span className="text-xs text-text-muted">
              {t('silkscreen.filterResults', { count: totalOrders })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearch('')
                setStatusFilter('all')
                setCustomerFilter(0)
                setFromDate('')
                setToDate('')
              }}
            >
              {t('silkscreen.filterClear')}
            </Button>
          </div>
        </div>
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('sewing.orderNumber')}</th>
                <th className="py-2 px-3">{t('sewing.customer')}</th>
                <th className="py-2 px-3">{t('silkscreen.designName')}</th>
                <th className="py-2 px-3">{t('sewing.qty')}</th>
                <th className="py-2 px-3">التقديري</th>
                <th className="py-2 px-3">الفعلي</th>
                <th className="py-2 px-3">{t('silkscreen.paymentStatusCol')}</th>
                <th className="py-2 px-3">{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr
                  key={o.id}
                  onClick={() => setSelectedId(o.id)}
                  className={`border-b border-border/40 cursor-pointer hover:bg-surface-muted/60 ${selectedId === o.id ? 'bg-primary/5' : ''}`}
                >
                  <td className="py-2 px-3 font-mono font-bold">{o.orderNumber}</td>
                  <td className="py-2 px-3">{o.customerName}</td>
                  <td className="py-2 px-3">{o.designName}</td>
                  <td className="py-2 px-3 tabular-nums">{o.qty}</td>
                  <td className="py-2 px-3 tabular-nums">
                    {o.estimatedCostInt !== null ? fromMoneyInt(o.estimatedCostInt).toFixed(2) : '—'}
                  </td>
                  <td className="py-2 px-3 tabular-nums">
                    {o.actualCostInt !== null ? fromMoneyInt(o.actualCostInt).toFixed(2) : '—'}
                  </td>
                  <td className="py-2 px-3">
                    <div className="flex flex-col gap-0.5">
                      <Badge
                        tone={
                          o.paymentStatus === 'paid'
                            ? 'success'
                            : o.paymentStatus === 'partial'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {o.paymentStatus === 'paid'
                          ? t('silkscreen.payPaid')
                          : o.paymentStatus === 'partial'
                            ? t('silkscreen.payPartial')
                            : t('silkscreen.payUnpaid')}
                      </Badge>
                      {(o.remainingInt ?? 0) > 0 && (
                        <span className="text-[10.5px] text-text-muted tabular-nums">
                          {`${t('silkscreen.remainingLabel')}: ${formatMoney(o.remainingInt ?? 0)} ${t('app.currency')}`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-3">
                    <Badge tone="info">{statusLabel(t, o.status)}</Badge>
                  </td>
                </tr>
              ))}
              {orders.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-4 px-3 text-center text-text-subtle">
                    {ordersQ.isLoading ? t('common.loading') : t('silkscreen.noOrders')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-xs">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!hasPrev}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {t('silkscreen.pagePrev')}
            </Button>
            <span className="tabular-nums text-text-muted">
              {t('silkscreen.pageInfo', { from: fromRow, to: toRow, total: totalOrders })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('silkscreen.pageNext')}
            </Button>
          </div>
          <Select
            label={t('silkscreen.pageSizeLabel')}
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            {[20, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </div>
      </Section>

      {detail && (
        <Section
          title={`${detail.orderNumber} — ${detail.designName}`}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setPreviewOpen(true)}>
                {t('silkscreen.previewTechSheetBtn')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setSettleOrderId(detail.id)}>
                تحصيل مالي / تسوية
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setShareOrderId(detail.id)}>
                {t('silkscreen.shareBtn')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRepeatSource({ id: detail.id, orderNumber: detail.orderNumber })}
              >
                {t('silkscreen.repeatOrderBtn')}
              </Button>
              {detail.approvalLocked && (
                <Badge tone="warning">{t('silkscreen.approvalLockedBadge')}</Badge>
              )}
              {detail.status === 'draft' && (
                <Button size="sm" onClick={() => handleTransition('approved')}>
                  {t('silkscreen.approveOrderBtn')}
                </Button>
              )}
              {detail.status === 'approved' && (
                <Button size="sm" onClick={() => handleTransition('in_progress')}>
                  {t('silkscreen.startPrintBtn')}
                </Button>
              )}
              {detail.status === 'in_progress' && (
                <Button size="sm" onClick={() => handleTransition('completed')}>
                  {t('silkscreen.completeOrderBtn')}
                </Button>
              )}
              {detail.status === 'completed' && (
                <Button size="sm" onClick={() => handleTransition('delivered')}>
                  {t('silkscreen.deliverOrderBtn')}
                </Button>
              )}
              {['draft', 'approved', 'in_progress'].includes(detail.status) && (
                <Button size="sm" variant="ghost" onClick={() => handleTransition('cancelled')}>
                  {t('silkscreen.cancelOrderBtn')}
                </Button>
              )}
            </div>
          }
        >
          <div className="flex gap-2 items-end mb-3">
            <Input
              label={t('silkscreen.addOrderNoteBtn')}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
            <Button size="sm" variant="secondary" type="button" onClick={handleAddNote}>
              {t('common.save')}
            </Button>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[11.5px]">
            {designCopyStatus === 'ok' && (
              <Badge tone="success">
                نسخة التصميم داخل البرنامج سليمة (البصمة {(designCopyQ.data?.expectedHash ?? '').slice(0, 8)})
              </Badge>
            )}
            {designCopyStatus === 'missing' && (
              <Badge tone="danger">ملف التصميم غير موجود — النسخة الأصلية نُقلت أو حُذفت</Badge>
            )}
            {designCopyStatus === 'changed' && (
              <Badge tone="warning">ملف التصميم تغيّر بعد التسجيل — تأكد أنه نفس التصميم المعتمد</Badge>
            )}
            <Button size="sm" variant="outline" type="button" onClick={handleAttachDesignCopy}>
              اربط / حدّث نسخة التصميم
            </Button>
          </div>
          {detail.notes.length > 0 && (
            <ul className="text-xs space-y-1 text-text-muted">
              {detail.notes.map((n) => (
                <li key={n.id}>• {n.noteText} ({n.createdAt.slice(0, 10)})</li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {detail && <SilkDeliveryPanel orderId={detail.id} />}

      {detail && <TechPackPanel orderId={detail.id} />}

      <SilkPrintPreviewModal
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        orderId={selectedId > 0 ? selectedId : null}
      />
      <SilkSettlementModal
        orderId={settleOrderId}
        onClose={() => setSettleOrderId(null)}
      />
      <SilkShareModal orderId={shareOrderId} onClose={() => setShareOrderId(null)} />
      <SilkRepeatOrderModal
        source={repeatSource}
        onClose={() => setRepeatSource(null)}
        onCreated={(id) => setSelectedId(id)}
      />
    </div>
  )
}
