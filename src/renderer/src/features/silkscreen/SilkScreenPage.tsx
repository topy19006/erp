import { useCallback, useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, Calculator, Plus, Trash2 } from 'lucide-react'
import type { CreateSilkOrderV2Schema, SilkCalculatorPreviewDto } from '@shared/contracts'
import type { z } from 'zod'

type CreateSilkOrderPayload = z.infer<typeof CreateSilkOrderV2Schema>
import {
  ALL_SIZES,
  DEFAULT_SIZE_PRESET,
  applyDistribution,
  pctsFromQtys,
  setRowPct,
  totalPct,
  type SizeDistributionRow
} from '@shared/sizeDistribution'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { readLastUsed, writeLastUsed } from '@renderer/lib/lastUsed'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { TabGroups } from '@renderer/components/ui/TabGroups'
import { ProfitBreakEvenCard } from '@renderer/components/shared/ProfitBreakEvenCard'
import { CostApprovalPanel } from '@renderer/components/shared/CostApprovalPanel'
import { localIsoDate } from '@renderer/lib/format'
import { useToastStore } from '@renderer/components/ui/Toast'
import { CostCurveChart } from './CostCurveChart'
import {
  SilkScreenInksTab,
  SilkScreenPressesTab,
  SilkScreenRecipesTab,
  SilkScreenScreensTab
} from './SilkScreenMasterTabs'
import { SilkScreenOrdersTab } from './SilkScreenOrdersTab'
import { SilkScreenQuotesTab } from './SilkScreenQuotesTab'
import { SilkMaintenanceTab } from './SilkMaintenanceTab'
import { SilkScreenCalibrationTab, SilkScreenShopFloorTab } from './SilkScreenShopFloorTab'
import { SilkDailyPlanTab } from './SilkDailyPlanTab'
import { SilkQualityTab } from './SilkQualityTab'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

type SilkTab =
  | 'calculator'
  | 'orders'
  | 'shopfloor'
  | 'daily'
  | 'quality'
  | 'calibration'
  | 'inks'
  | 'presses'
  | 'screens'
  | 'recipes'
  | 'quotes'
  | 'maintenance'

interface ColorRowState {
  name: string
  /** لون الخامة اللي اللون المطبوع ده بيتم عليه (فاضي = كل ألوان الخامة). */
  garmentColor: string
  isUnderbase: boolean
  inkTypeId: number
  recipeId: number
  areaCm2: string
  coveragePct: string
  meshCount: string
  screenMode: 'new' | 'reuse'
}

export function SilkScreenPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [tab, setTab] = useState<SilkTab>('calculator')

  const inksQ = useQuery({ queryKey: ['silk-inks'], queryFn: () => window.api.listSilkInkTypes() })
  // لا نضع نوع حبر افتراضي: القيمة المحفوظة من آخر استخدام تُقبل فقط لو النوع موجود فعلاً
  const lastInkId = readLastUsed<number>('silk.inkTypeId')
  const rememberedInkId =
    lastInkId && (inksQ.data ?? []).some((i) => i.id === lastInkId) ? lastInkId : 0
  const recipesQ = useQuery({
    queryKey: ['silk-recipes'],
    queryFn: () => window.api.listSilkColorRecipes()
  })
  const itemsQ = useQuery({ queryKey: ['items'], queryFn: () => window.api.listItems() })

  const pushToast = useToastStore((s) => s.push)
  const [goodQty, setGoodQty] = useState('')
  const [fabricType, setFabricType] = useState('cotton')
  const [pressType, setPressType] = useState<'manual_carousel' | 'automatic'>('manual_carousel')
  const [blanksSource, setBlanksSource] = useState<'own' | 'customer'>('customer')
  const [blankItemId, setBlankItemId] = useState<number>(0)
  const [isRush, setIsRush] = useState(false)
  const [sellingPrice, setSellingPrice] = useState('')
  const [profitPct, setProfitPct] = useState<number | null>(null)
  const [manualMaterialCost, setManualMaterialCost] = useState<number | null>(null)
  const handleApplySelling = useCallback(
    (res: { unitPriceEgp: number }) => setSellingPrice(String(res.unitPriceEgp)),
    []
  )

  // Sensitivity overrides
  const [defectOverride, setDefectOverride] = useState('')
  const [inkPriceOverride, setInkPriceOverride] = useState('')
  const [speedOverride, setSpeedOverride] = useState('')

  const [colors, setColors] = useState<ColorRowState[]>([
    {
      name: '',
      garmentColor: '',
      isUnderbase: true,
      inkTypeId: 0,
      recipeId: 0,
      areaCm2: '',
      coveragePct: '',
      meshCount: '43',
      screenMode: 'new'
    },
    {
      name: 'أحمر أساسي',
      garmentColor: '',
      isUnderbase: false,
      inkTypeId: 0,
      recipeId: 0,
      areaCm2: '350',
      coveragePct: '45',
      meshCount: '55',
      screenMode: 'new'
    }
  ])

  const customersQ = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })
  const [customerId, setCustomerId] = useState<number>(0)
  const [productName, setProductName] = useState('تيشيرت')
  const [designName, setDesignName] = useState('تصميم')
  const [sizeLabel, setSizeLabel] = useState('M')
  // مصفوفة المقاسات بنسبة توزيع: كل صف مقاس ونسبته والكمية المحسوبة منه
  const [sizeRows, setSizeRows] = useState<SizeDistributionRow[]>(
    DEFAULT_SIZE_PRESET.map((r) => ({ ...r, qty: 0 }))
  )
  const [dueDate, setDueDate] = useState(localIsoDate())

  const [preview, setPreview] = useState<SilkCalculatorPreviewDto | null>(null)
  const [calcError, setCalcError] = useState<string | null>(null)
  const [expandedCat, setExpandedCat] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      const missingInk = colors.some((c) => c.recipeId <= 0 && c.inkTypeId <= 0)
      if (missingInk) {
        setPreview(null)
        setCalcError(t('silkscreen.selectInkRequired'))
        return
      }
      const qNum = Number(goodQty)
      if (!qNum || qNum <= 0 || colors.length === 0) return
      void window.api
        .previewSilkScreenV2({
          goodQty: qNum,
          fabricType,
          pressType,
          blanksSource,
          blankItemId: blankItemId > 0 ? blankItemId : null,
          isRush,
          defectRatePctOverride: defectOverride !== '' ? Number(defectOverride) : null,
          inkPricePerKgOverride: inkPriceOverride !== '' ? Number(inkPriceOverride) : null,
          piecesPerHourOverride: speedOverride !== '' ? Number(speedOverride) : null,
          sellingPricePerPiece: Number(sellingPrice) || 0,
          colors: colors.map((c) => ({
            name: c.name || 'لون',
            isUnderbase: c.isUnderbase,
            inkTypeId: c.recipeId > 0 ? null : c.inkTypeId,
            recipeId: c.recipeId > 0 ? c.recipeId : null,
            areaCm2: Math.max(1, Number(c.areaCm2) || 100),
            coveragePct: Math.min(100, Math.max(0, Number(c.coveragePct) || 0)),
            meshCount: Math.max(10, Number(c.meshCount) || 55),
            screenMode: c.screenMode,
            screenId: null
          }))
        })
        .then((res) => {
          setPreview(res)
          setCalcError(null)
        })
        .catch((err) => {
          setCalcError(err instanceof Error ? err.message : t('common.error'))
        })
    }, 150)
    return () => clearTimeout(timer)
  }, [
    goodQty,
    fabricType,
    pressType,
    blanksSource,
    blankItemId,
    isRush,
    defectOverride,
    inkPriceOverride,
    speedOverride,
    sellingPrice,
    colors,
    t
  ])

  const buildOrderPayload = (): CreateSilkOrderPayload => {
    const targetCustomer = customerId || customersQ.data?.[0]?.id
    if (!targetCustomer) throw new Error(t('silkscreen.pickCustomer'))
    if (!Number(goodQty)) throw new Error(t('silkscreen.qtyRequired'))
    return {
      sourceType: 'external',
      customerId: targetCustomer,
      productName: productName.trim() || 'منتج',
      designName: designName.trim() || 'تصميم',
      positionsText: 'صدر',
      pressType,
      fabricType,
      priority: isRush ? 'urgent' : 'normal',
      startDate: localIsoDate(),
      dueDate: dueDate || localIsoDate(),
      designImagePath: '',
      designVersion: 'v1',
      customerApproved: true,
      isRush,
      sellingPricePerPiece: Number(sellingPrice) || 0,
      approveImmediately: true,
      matrix: (sizeRows.some((r) => r.qty > 0)
        ? sizeRows
            .filter((r) => r.qty > 0)
            .map((r) => ({
              size: r.size,
              garmentColor: garmentColors[0]?.name || 'أسود',
              garmentHex: garmentColors[0]?.hex || '#111827',
              qty: Math.max(1, r.qty),
              blanksSource,
              blankItemId: blanksSource === 'own' && blankItemId > 0 ? blankItemId : null
            }))
        : [
            {
              size: sizeLabel.trim() || 'M',
              garmentColor: garmentColors[0]?.name || 'أسود',
              garmentHex: garmentColors[0]?.hex || '#111827',
              qty: Math.max(1, Math.round(Number(goodQty) || 1)),
              blanksSource,
              blankItemId: blanksSource === 'own' && blankItemId > 0 ? blankItemId : null
            }
          ]),
      positions: [
        {
          positionType: 'front' as const,
          widthCm: 28,
          heightCm: 32,
          offsetFromCollarCm: 8,
          offsetFromCenterCm: 0,
          referencePoint: 'collar'
        }
      ],
      colors: colors.map((c) => ({
        colorName: c.name || 'لون',
        garmentColor: c.garmentColor || '',
        garmentHex: garmentColors.find((g) => g.name === c.garmentColor)?.hex ?? '#111827',
        isUnderbase: c.isUnderbase,
        inkTypeId: c.recipeId > 0 ? null : c.inkTypeId || null,
        recipeId: c.recipeId > 0 ? c.recipeId : null,
        meshCount: Math.max(10, Number(c.meshCount) || 55),
        areaCm2: Math.max(1, Number(c.areaCm2) || 100),
        coveragePct: Math.min(100, Math.max(0, Number(c.coveragePct) || 0)),
        screenMode: c.screenMode
      }))
    }
  }

  const approveSilkOrder = async (): Promise<{ orderNumber: string } | null> => {
    const payload = buildOrderPayload()
    const res = await window.api.createApprovedDepartmentOrder({
      department: 'silk_screen',
      approved: true,
      payload
    })
    return { orderNumber: res.orderNumber }
  }

  /**
   * حفظ الحساب الحالي كعرض سعر (حل 12): نفس بيانات الأمر (مقاسات وألوان ومواضع)
   * بتتحفظ مع العرض، فتحويله لأمر بعد كده بيبني الأمر على نفس اللي اتسعّر عليه.
   */
  const saveAsSilkQuote = async (): Promise<void> => {
    try {
      const payload = buildOrderPayload()
      const qty = payload.matrix.reduce((sum, row) => sum + row.qty, 0)
      const quote = await window.api.createSilkQuotation({
        customerId: payload.customerId,
        quoteDate: localIsoDate(),
        designName: payload.designName,
        productName: payload.productName,
        colorCount: payload.colors.length,
        qty,
        unitPriceEgp: Number(sellingPrice) || 0,
        orderPayload: { ...payload, approveImmediately: false, customerApproved: false }
      })
      pushToast('success', t('silkscreen.quoteSaved', { number: quote.quoteNumber }))
      void qc.invalidateQueries({ queryKey: ['silk-quotations'] })
      setTab('quotes')
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  // ألوان الخامة: كل لون مطبوع بيتحدد بيتم على أنهي لون خامة
  const [garmentColors, setGarmentColors] = useState<{ name: string; hex: string }[]>([
    { name: 'أبيض', hex: '#ffffff' },
    { name: 'أسود', hex: '#111827' }
  ])
  const addGarmentColor = () => {
    setGarmentColors((prev) => [...prev, { name: `لون ${prev.length + 1}`, hex: '#0b7a57' }])
  }
  const patchGarmentColor = (idx: number, patch: Partial<{ name: string; hex: string }>) => {
    setGarmentColors((prev) => prev.map((g, i) => (i === idx ? { ...g, ...patch } : g)))
  }

  const addColor = () => {
    setColors((prev) => [
      ...prev,
      {
        name: `لون ${prev.length + 1}`,
        garmentColor: '',
        isUnderbase: false,
        inkTypeId: rememberedInkId,
        recipeId: 0,
        areaCm2: '300',
        coveragePct: '40',
        meshCount: '55',
        screenMode: 'new'
      }
    ])
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('silkscreen.title')} subtitle={t('silkscreen.subtitle')} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('silkscreen.title')} />
      </div>

      <TabGroups
        value={tab}
        onValueChange={(v) => setTab(v as SilkTab)}
        groups={[
          {
            value: 'group_calc',
            label: t('silkscreen.groupCalc'),
            items: [
              { value: 'calculator', label: t('silkscreen.tabCalculator') },
              { value: 'quotes', label: t('silkscreen.tabQuotes') }
            ]
          },
          {
            value: 'group_ops',
            label: t('silkscreen.groupOps'),
            items: [
              { value: 'orders', label: t('silkscreen.tabOrders') },
              { value: 'shopfloor', label: t('silkscreen.tabShopFloor') },
              { value: 'daily', label: t('silkscreen.tabDailyPlan') },
              { value: 'quality', label: t('silkscreen.tabQuality') }
            ]
          },
          {
            value: 'group_master',
            label: t('silkscreen.groupMaster'),
            items: [
              { value: 'inks', label: t('silkscreen.tabInks'), badge: inksQ.data?.length },
              { value: 'presses', label: t('silkscreen.tabPresses') },
              { value: 'screens', label: t('silkscreen.tabScreens') },
              { value: 'recipes', label: t('silkscreen.tabRecipes'), badge: recipesQ.data?.length },
              { value: 'calibration', label: t('silkscreen.tabCalibration') }
            ]
          },
          {
            value: 'group_maintenance',
            label: t('silkscreen.groupMaintenance'),
            items: [{ value: 'maintenance', label: t('silkscreen.tabMaintenance') }]
          }
        ]}
      />

      {tab === 'calculator' && (
        <div className="flex flex-col gap-4">
          {/* شاشة واحدة بالترتيب: نوع الأمر → الكمية والمقاسات → الألوان والشبلونات → العمالة → الخامات → المصاريف → النتيجة */}
          <div className="space-y-4">
            <Section title={t('silkscreen.step1Title')}>
              <div className="grid grid-cols-2 gap-3">
                <Select
                  label={t('silkscreen.pressTypeLabel')}
                  value={pressType}
                  onChange={(e) => setPressType(e.target.value as 'manual_carousel' | 'automatic')}
                >
                  <option value="manual_carousel">{t('silkscreen.pressManual')}</option>
                  <option value="automatic">{t('silkscreen.pressAutomatic')}</option>
                </Select>                <Select
                  label={t('silkscreen.fabricTypeLabel')}
                  value={fabricType}
                  onChange={(e) => setFabricType(e.target.value)}
                >
                  <option value="cotton">{t('silkscreen.fabricCotton')}</option>
                  <option value="poly">{t('silkscreen.fabricPoly')}</option>
                  <option value="blend">{t('silkscreen.fabricBlend')}</option>
                  <option value="fleece">{t('silkscreen.fabricFleece')}</option>
                </Select>                <Select
                  label={t('silkscreen.blanksSourceLabel')}
                  value={blanksSource}
                  onChange={(e) => setBlanksSource(e.target.value as 'own' | 'customer')}
                >
                  <option value="customer">{t('silkscreen.blanksCustomer')}</option>
                  <option value="own">{t('silkscreen.blanksOwn')}</option>
                </Select>
                {blanksSource === 'own' && (
                  <Select
                    label={t('silkscreen.blankItemLabel')}
                    value={blankItemId}
                    onChange={(e) => setBlankItemId(Number(e.target.value))}
                  >
                    <option value={0}>—</option>
                    {(itemsQ.data ?? []).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.sku} — {it.name}
                      </option>
                    ))}
                  </Select>
                )}              </div>
            </Section>

            <Section title={t('silkscreen.step2Title')}>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={t('silkscreen.goodQtyLabel')}
                  type="number"
                  value={goodQty}
                  onChange={(e) => {
                    const next = e.target.value
                    setGoodQty(next)
                    setSizeRows((rows) =>
                      applyDistribution(Number(next) || 0, rows.map((r) => ({ size: r.size, pct: r.pct })))
                    )
                  }}
                />                <div className="col-span-2 rounded-lg border border-border p-2.5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[12px] font-semibold">{t('silkscreen.sizeMatrixTitle')}</span>
                    <span className="text-[11.5px] text-text-muted tabular-nums">
                      {t('silkscreen.distTotal')} <b>{totalPct(sizeRows)}%</b> ·{' '}
                      {sizeRows.reduce((sum, r) => sum + r.qty, 0)} {t('silkscreen.pieces')}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-[11px] text-text-muted mb-1">
                    <span>{t('silkscreen.sizeCol')}</span>
                    <span>{t('silkscreen.distPctCol')}</span>
                    <span>{t('silkscreen.distQtyCol')}</span>
                    <span />
                  </div>
                  {sizeRows.map((row, idx) => (
                    <div key={`${row.size}-${idx}`} className="grid grid-cols-4 gap-1.5 items-center mb-1">
                      <Select
                        value={row.size}
                        onChange={(e) =>
                          setSizeRows((rows) =>
                            rows.map((r, i) => (i === idx ? { ...r, size: e.target.value } : r))
                          )
                        }
                      >
                        {ALL_SIZES.map((sz) => (
                          <option key={sz} value={sz}>
                            {sz}
                          </option>
                        ))}
                      </Select>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={row.pct}
                        onChange={(e) =>
                          setSizeRows((rows) =>
                            setRowPct(
                              Number(goodQty) || 0,
                              rows.map((r) => ({ size: r.size, pct: r.pct })),
                              idx,
                              Number(e.target.value) || 0
                            )
                          )
                        }
                        className="h-[var(--control-h)] w-full px-2 rounded-lg bg-surface border border-border-strong text-sm text-text tabular-nums"
                      />
                      <input
                        type="number"
                        min={0}
                        value={row.qty}
                        onChange={(e) => {
                          const qty = Number(e.target.value) || 0
                          setSizeRows((rows) =>
                            pctsFromQtys(
                              rows.map((r, i) => ({ size: r.size, qty: i === idx ? qty : r.qty }))
                            )
                          )
                        }}
                        className="h-[var(--control-h)] w-full px-2 rounded-lg bg-surface border border-border-strong text-sm text-text tabular-nums"
                      />
                      <button
                        type="button"
                        className="text-[11.5px] text-danger"
                        onClick={() => setSizeRows((rows) => rows.filter((_, i) => i !== idx))}
                      >
                        {t('common.delete')}
                      </button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setSizeRows((rows) => [
                        ...rows,
                        { size: ALL_SIZES.find((s) => !rows.some((r) => r.size === s)) ?? '2XL', pct: 0, qty: 0 }
                      ])
                    }
                  >
                    {t('silkscreen.addSizeRow')}
                  </Button>
                </div>              </div>
            </Section>

            <Section
              title={t('silkscreen.step3Title')}
              actions={
                <Button size="sm" variant="secondary" type="button" onClick={addColor}>
                  <Plus className="w-3.5 h-3.5 ml-1" />
                  {t('silkscreen.addColorBtn')}
                </Button>
              }
            >
              {calcError && <div className="sys-notice sys-notice-warn mb-3">{calcError}</div>}

              <div className="mb-3">
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div>
                    <div className="text-[12.5px] font-semibold text-text">
                      {t('silkscreen.garmentColorsTitle')}
                    </div>
                    <p className="text-[11.5px] text-text-subtle">
                      {t('silkscreen.garmentColorsHint')}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" type="button" onClick={addGarmentColor}>
                    <Plus className="w-3.5 h-3.5 ml-1" />
                    {t('silkscreen.addGarmentColor')}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {garmentColors.map((g, gi) => (
                    <div
                      key={gi}
                      className="flex items-center gap-1.5 pl-1 pr-2 h-9 rounded-full border border-border bg-surface"
                    >
                      <input
                        type="color"
                        value={g.hex}
                        onChange={(e) => patchGarmentColor(gi, { hex: e.target.value })}
                        className="w-6 h-6 rounded-full border border-border cursor-pointer bg-transparent"
                        aria-label={t('silkscreen.garmentColorLabel')}
                      />
                      <input
                        value={g.name}
                        onChange={(e) => patchGarmentColor(gi, { name: e.target.value })}
                        placeholder={t('silkscreen.garmentNamePlaceholder')}
                        className="w-24 bg-transparent text-[12.5px] text-text outline-none"
                      />
                      {garmentColors.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setGarmentColors((prev) => prev.filter((_, i) => i !== gi))
                          }
                          className="text-text-subtle hover:text-danger"
                          aria-label={t('common.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {colors.map((c, idx) => (
                  <div key={idx} className="p-3 rounded-lg border border-border/60 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <Input
                        label={t('silkscreen.colorNameLabel')}
                        value={c.name}
                        onChange={(e) =>
                          setColors((p) =>
                            p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                          )
                        }
                      />
                      <label className="flex items-center gap-1 pt-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={c.isUnderbase}
                          onChange={(e) =>
                            setColors((p) =>
                              p.map((x, i) =>
                                i === idx ? { ...x, isUnderbase: e.target.checked } : x
                              )
                            )
                          }
                        />
                        <span>{t('silkscreen.underbaseLabel')}</span>
                      </label>
                    </div>
                    <Select
                      label={t('silkscreen.garmentColorLabel')}
                      value={c.garmentColor}
                      onChange={(e) =>
                        setColors((p) =>
                          p.map((x, i) => (i === idx ? { ...x, garmentColor: e.target.value } : x))
                        )
                      }
                    >
                      <option value="">{t('silkscreen.garmentAllColors')}</option>
                      {garmentColors.map((g) => (
                        <option key={g.name} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    </Select>
                    <div className="flex items-center gap-2">
                      {colors.length > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => setColors((p) => p.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-danger" />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                      <Select
                        label={t('silkscreen.inkOrRecipeLabel')}
                        value={c.recipeId > 0 ? `r:${c.recipeId}` : `i:${c.inkTypeId}`}
                        onChange={(e) => {
                          const v = e.target.value
                          if (v.startsWith('r:')) {
                            setColors((p) =>
                              p.map((x, i) =>
                                i === idx ? { ...x, recipeId: Number(v.slice(2)) } : x
                              )
                            )
                          } else {
                            setColors((p) =>
                              p.map((x, i) =>
                                i === idx
                                  ? { ...x, recipeId: 0, inkTypeId: Number(v.slice(2)) }
                                  : x
                              )
                            )
                            if (v.startsWith('i:')) writeLastUsed('silk.inkTypeId', Number(v.slice(2)))
                          }
                        }}
                      >
                        <option value="i:0">{t('common.selectPlaceholder')}</option>
                        {(inksQ.data ?? []).map((ink) => (
                          <option key={`i-${ink.id}`} value={`i:${ink.id}`}>
                            {ink.name}
                          </option>
                        ))}
                        {(recipesQ.data ?? []).map((rec) => (
                          <option key={`r-${rec.id}`} value={`r:${rec.id}`}>
                            {rec.name}
                          </option>
                        ))}
                      </Select>
                      <Input
                        label={t('silkscreen.areaCm2Label')}
                        type="number"
                        value={c.areaCm2}
                        onChange={(e) =>
                          setColors((p) =>
                            p.map((x, i) => (i === idx ? { ...x, areaCm2: e.target.value } : x))
                          )
                        }
                      />
                      <Input
                        label={t('silkscreen.coveragePctLabel')}
                        type="number"
                        value={c.coveragePct}
                        onChange={(e) =>
                          setColors((p) =>
                            p.map((x, i) => (i === idx ? { ...x, coveragePct: e.target.value } : x))
                          )
                        }
                      />
                      <Input
                        label={t('silkscreen.meshCountLabel')}
                        type="number"
                        value={c.meshCount}
                        onChange={(e) =>
                          setColors((p) =>
                            p.map((x, i) => (i === idx ? { ...x, meshCount: e.target.value } : x))
                          )
                        }
                      />
                      <Select
                        label={t('silkscreen.screenModeLabel')}
                        value={c.screenMode}
                        onChange={(e) =>
                          setColors((p) =>
                            p.map((x, i) =>
                              i === idx
                                ? { ...x, screenMode: e.target.value as 'new' | 'reuse' }
                                : x
                            )
                          )
                        }
                      >
                        <option value="new">{t('silkscreen.screenNew')}</option>
                        <option value="reuse">{t('silkscreen.screenReuse')}</option>
                      </Select>
                    </div>
                  </div>
                ))}
              </div>
            </Section>

            <Section title={t('silkscreen.step4Title')}>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={t('silkscreen.speedOverrideLabel')}
                  type="number"
                  placeholder="140"
                  value={speedOverride}
                  onChange={(e) => setSpeedOverride(e.target.value)}
                />                <Input
                  label={t('silkscreen.defectOverrideLabel')}
                  type="number"
                  step="0.5"
                  placeholder="3"
                  value={defectOverride}
                  onChange={(e) => setDefectOverride(e.target.value)}
                />              </div>
            </Section>

            <Section title={t('silkscreen.step5Title')}>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={t('silkscreen.inkPriceOverrideLabel')}
                  type="number"
                  placeholder="320"
                  value={inkPriceOverride}
                  onChange={(e) => setInkPriceOverride(e.target.value)}
                />              </div>
              <div className="mt-3">
                <ProfitBreakEvenCard
                  qty={Math.max(1, Number(goodQty) || 1)}
                  unitLabel="قطعة"
                  materialCostTotalEgp={
                    manualMaterialCost ??
                    (preview?.variableCostInt !== null &&
                    preview?.variableCostInt !== undefined &&
                    preview.variableCostInt > 0
                      ? fromMoneyInt(preview.variableCostInt).toNumber()
                      : null)
                  }
                  onMaterialCostChange={setManualMaterialCost}
                  fixedSetupCostEgp={
                    preview?.fixedCostInt !== null && preview?.fixedCostInt !== undefined
                      ? fromMoneyInt(preview.fixedCostInt).toNumber()
                      : 0
                  }
                  otherVariableCostTotalEgp={0}
                  profitPct={profitPct}
                  onProfitPctChange={setProfitPct}
                  onApplySellingPrice={handleApplySelling}
                />
              </div>
            </Section>

            <Section title={t('silkscreen.step6Title')}>
              <label className="mt-3 flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRush}
                  onChange={(e) => setIsRush(e.target.checked)}
                />
                <span>{t('silkscreen.rushFlagLabel')}</span>
              </label>
            </Section>
          </div>

          {/* النتيجة: شريط ثابت + صندوق ربحية + تفصيل التكلفة والموافقة */}
          <div className="space-y-4">
            <Section title={t('silkscreen.step7Title')}>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={t('silkscreen.sellingPrice')}
                  type="number"
                  step="0.5"
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                />
              </div>
            </Section>
            {/* شريط النتيجة الثابت: أهم ٥ أرقام دايمًا في النص قدام المستخدم */}
            {preview && (
              <div className="sticky top-0 z-10 rounded-lg border border-border bg-surface/95 backdrop-blur px-3 py-2">
                <div className="grid grid-cols-5 gap-2 text-center text-[11px]">
                  <div>
                    <div className="text-text-muted">{t('silkscreen.goodQtyLabel')}</div>
                    <div className="font-bold tabular-nums">{Number(goodQty) || 0}</div>
                  </div>
                  <div>
                    <div className="text-text-muted">{t('silkscreen.stickyUnitCost')}</div>
                    <div className="font-bold tabular-nums">
                      {preview.costPerGoodPieceInt !== null
                        ? fromMoneyInt(preview.costPerGoodPieceInt).toFixed(2)
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-text-muted">{t('silkscreen.stickySelling')}</div>
                    <div className="font-bold tabular-nums">
                      {Number(sellingPrice) ? Number(sellingPrice).toFixed(2) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-text-muted">{t('silkscreen.stickyProfit')}</div>
                    <div
                      className={`font-bold tabular-nums ${(preview.profitInt ?? 0) < 0 ? 'text-danger' : 'text-primary'}`}
                    >
                      {preview.profitInt !== null ? fromMoneyInt(preview.profitInt).toFixed(2) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-text-muted">{t('silkscreen.stickyMargin')}</div>
                    <div className="font-bold tabular-nums">
                      {preview.profitMarginPctInt !== null
                        ? `${(preview.profitMarginPctInt / 10000).toFixed(1)}%`
                        : '—'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {preview && (
              <div className="rounded-lg border-2 border-primary/40 bg-primary-fixed/30 px-3.5 py-3">
                <div className="text-[12px] font-bold mb-1">{t('silkscreen.profitBoxTitle')}</div>
                <p className="text-[12.5px] leading-relaxed">
                  {preview.costPerGoodPieceInt !== null && Number(sellingPrice) > 0
                    ? t('silkscreen.profitBoxSentence', {
                        cost: fromMoneyInt(preview.costPerGoodPieceInt).toFixed(2),
                        price: Number(sellingPrice).toFixed(2),
                        unitProfit: (
                          Number(sellingPrice) - fromMoneyInt(preview.costPerGoodPieceInt).toNumber()
                        ).toFixed(2),
                        qty: Number(goodQty) || 0,
                        totalProfit: fromMoneyInt(preview.profitInt ?? 0).toFixed(2),
                        margin:
                          preview.profitMarginPctInt !== null
                            ? (preview.profitMarginPctInt / 10000).toFixed(1)
                            : '0'
                      })
                    : t('silkscreen.profitBoxEmpty')}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    disabled={preview.costPerGoodPieceInt === null}
                    onClick={() => {
                      if (preview.costPerGoodPieceInt === null) return
                      const suggested = (
                        fromMoneyInt(preview.costPerGoodPieceInt).toNumber() / 0.7
                      ).toFixed(2)
                      setSellingPrice(suggested)
                      pushToast('success', `${t('silkscreen.priceApplied')} ${suggested} ج`)
                    }}
                  >
                    {t('approval.applyPrice')}
                  </Button>
                  <span className="text-[11px] text-text-muted">{t('silkscreen.applyPriceHint')}</span>
                </div>
              </div>
            )}

            {!preview && (
              <Section icon={<Calculator size={15} />} title={t('sewing.summaryTitle')}>
                <div className="sys-guide">
                  <div className="sys-guide-icon">
                    <Calculator size={22} />
                  </div>
                  <div className="sys-guide-title">{t('silkscreen.resultEmptyTitle')}</div>
                  <p className="sys-guide-hint">{t('silkscreen.resultEmptyHint')}</p>
                  <ol className="sys-guide-steps">
                    {[1, 2, 3].map((n) => (
                      <li key={n}>
                        <span className="sys-guide-step">{n}</span>
                        <span>{t(`silkscreen.resultStep${n}`)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </Section>
            )}

            <Section
              icon={<Calculator size={15} />}
              title={t('silkscreen.printedPerGarmentTitle')}
              hint={t('silkscreen.garmentColorsHint')}
            >
              {colors.filter((c) => c.name.trim()).length === 0 ? (
                <p className="text-[12.5px] text-text-subtle">
                  {t('silkscreen.printedPerGarmentEmpty')}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {[...garmentColors.map((g) => g.name), ''].map((gc) => {
                    const list = colors.filter((c) =>
                      gc === '' ? !c.garmentColor : c.garmentColor === gc
                    )
                    if (list.length === 0) return null
                    const gcHex = garmentColors.find((g) => g.name === gc)?.hex
                    return (
                      <div key={gc || 'all'} className="flex items-start gap-2.5 py-1.5">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-border shrink-0 mt-1"
                          style={{ background: gcHex ?? 'transparent' }}
                        />
                        <div className="min-w-0">
                          <div className="text-[12px] font-semibold text-text">
                            {gc || t('silkscreen.garmentAllColors')}
                          </div>
                          <div className="flex flex-wrap gap-1.5 mt-1">
                            {list.map((c, i) => (
                              <span
                                key={`${c.name}-${i}`}
                                className="px-2 h-[22px] inline-flex items-center rounded-full bg-surface-muted text-[11.5px] text-text"
                              >
                                {c.name}
                                {c.isUnderbase ? ` · ${t('silkscreen.underbaseLabel')}` : ''}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </Section>

            {!preview && (
              <Section
                icon={<Calculator size={15} />}
                title={t('silkscreen.costPartsTitle')}
                hint={t('silkscreen.costPartsHint')}
              >
                <ul className="sys-part-list">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <li key={n}>
                      <span className="sys-part-dot" />
                      <span>{t(`silkscreen.costPart${n}`)}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {preview && (
              <>
                <Section title={t('sewing.summaryTitle')}>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs mb-4">
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('silkscreen.grossQtyLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.grossQty} ({preview.spoiledQty} هالك)
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('silkscreen.costPerGoodPieceLabel')}</div>
                      <div className="font-bold text-sm text-primary tabular-nums">
                        {preview.costPerGoodPieceInt !== null
                          ? fromMoneyInt(preview.costPerGoodPieceInt).toFixed(2)
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('silkscreen.breakEvenLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.breakEvenPiecesAtPrice ?? '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('silkscreen.fixedCostLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.fixedCostInt !== null
                          ? fromMoneyInt(preview.fixedCostInt).toFixed(2)
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('silkscreen.variableCostLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.variableCostInt !== null
                          ? fromMoneyInt(preview.variableCostInt).toFixed(2)
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">الإجمالي / الربح</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.estimatedCostInt !== null
                          ? `${fromMoneyInt(preview.estimatedCostInt).toFixed(2)} / ${fromMoneyInt(preview.profitInt ?? 0).toFixed(2)}`
                          : '—'}
                      </div>
                    </div>
                  </div>

                  {preview.customerBlankClaimQty > 0 && (
                    <div className="mb-3">
                      <Badge tone="warning">
                        مطالبة هالك عميل زائد: {preview.customerBlankClaimQty} قطعة
                      </Badge>
                    </div>
                  )}

                  <div className="divide-y divide-border/50 text-xs">
                    {preview.detailedLines.map((line) => {
                      const isOpen = expandedCat === line.category
                      return (
                        <div key={line.category} className="py-2">
                          <button
                            type="button"
                            className="w-full flex items-center justify-between text-right hover:bg-surface-muted/50 px-1 py-0.5 rounded"
                            onClick={() => setExpandedCat(isOpen ? null : line.category)}
                          >
                            <div className="flex items-center gap-2">
                              {isOpen ? (
                                <ChevronUp className="w-3.5 h-3.5 text-text-muted" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-text-muted" />
                              )}
                              <span className="font-semibold">{line.description}</span>
                              <Badge tone={line.isFixed ? 'info' : 'neutral'}>
                                {line.isFixed ? 'ثابت' : 'متغير'}
                              </Badge>
                            </div>
                            <span className="font-bold tabular-nums">
                              {line.estimatedInt !== null
                                ? fromMoneyInt(line.estimatedInt).toFixed(2)
                                : '—'}
                            </span>
                          </button>
                          {isOpen && (
                            <div className="mt-1 mr-6 text-text-muted bg-surface-muted/70 p-2 rounded">
                              <strong>{t('silkscreen.howCalculatedLabel')}:</strong>{' '}
                              {line.formulaExplanation}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </Section>

                <CostApprovalPanel
                  lines={preview.detailedLines.map((line) => ({
                    key: line.category,
                    category: line.category,
                    description: line.description,
                    isFixed: line.isFixed,
                    costInt: line.estimatedInt
                  }))}
                  totals={{
                    qty: Number(goodQty) || 0,
                    unitLabel: 'قطعة',
                    totalCostInt: preview.estimatedCostInt,
                    unitCostInt: preview.costPerGoodPieceInt,
                    sellingInt: preview.sellingPriceInt,
                    profitInt: preview.profitInt,
                    marginPctInt: preview.profitMarginPctInt
                  }}
                  resetKey={JSON.stringify([goodQty, fabricType, pressType, blanksSource, blankItemId, isRush, sellingPrice, colors])}
                  approveDisabledReason={!Number(goodQty) ? t('silkscreen.qtyRequired') : null}
                  onApprove={approveSilkOrder}
                  onOpenOrders={() => setTab('orders')}
                  onApplyMarginPrice={(_total, perUnit) => {
                    if (perUnit !== null) setSellingPrice(perUnit.toFixed(2))
                  }}
                >
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                    <Select
                      label={t('approval.customer')}
                      value={customerId}
                      onChange={(e) => setCustomerId(Number(e.target.value))}
                    >
                      <option value={0}>—</option>
                      {(customersQ.data ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                    <Input
                      label={t('approval.productName')}
                      value={productName}
                      onChange={(e) => setProductName(e.target.value)}
                    />
                    <Input
                      label={t('approval.designName')}
                      value={designName}
                      onChange={(e) => setDesignName(e.target.value)}
                    />
                    <Input
                      label={t('approval.sizeLabel')}
                      value={sizeLabel}
                      onChange={(e) => setSizeLabel(e.target.value)}
                    />
                    <Input
                      label={t('approval.dueDate')}
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                </CostApprovalPanel>

                <div className="flex justify-end">
                  <Button variant="secondary" type="button" onClick={() => void saveAsSilkQuote()}>
                    {t('silkscreen.saveAsQuoteBtn')}
                  </Button>
                </div>

                <Section
                  icon={<Calculator size={15} />}
                  title={t('silkscreen.costCurveTitle')}
                  hint={t('silkscreen.costCurveHint')}
                >
                  <CostCurveChart
                    points={preview.costCurve}
                    title={t('silkscreen.costCurveTitle')}
                  />
                </Section>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'orders' && <SilkScreenOrdersTab />}
      {tab === 'shopfloor' && <SilkScreenShopFloorTab />}
      {tab === 'daily' && <SilkDailyPlanTab />}
      {tab === 'quality' && <SilkQualityTab />}
      {tab === 'calibration' && <SilkScreenCalibrationTab />}
      {tab === 'inks' && <SilkScreenInksTab />}
      {tab === 'presses' && <SilkScreenPressesTab />}
      {tab === 'screens' && <SilkScreenScreensTab />}
      {tab === 'recipes' && <SilkScreenRecipesTab />}
      {tab === 'quotes' && <SilkScreenQuotesTab />}
      {tab === 'maintenance' && <SilkMaintenanceTab />}
    </div>
  )
}
