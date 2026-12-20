import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Calculator, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import type { DtfPreviewV2Dto } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { TabGroups } from '@renderer/components/ui/TabGroups'
import { ProfitBreakEvenCard } from '@renderer/components/shared/ProfitBreakEvenCard'
import { CostApprovalPanel } from '@renderer/components/shared/CostApprovalPanel'
import { localIsoDate } from '@renderer/lib/format'
import { DtfCostCurveChart } from './DtfCostCurveChart'
import { DtfConsumablesTab, DtfPrintersTab, DtfRatesTab } from './DtfMasterTabs'
import { DtfOrdersTab } from './DtfOrdersTab'
import { DtfCalibrationTab, DtfShopFloorTab } from './DtfShopFloorTab'
import { DtfPricingQuotationsTab } from './DtfPricingQuotationsTab'
import { DtfReportsTab } from './DtfReportsTab'

type DtfTab = 'calculator' | 'orders' | 'shopfloor' | 'calibration' | 'pricing' | 'reports' | 'printers' | 'consumables' | 'rates'

interface DesignDraft {
  designKey: string
  orderRef: string
  name: string
  widthCm: string
  heightCm: string
  qty: string
  allowRotation: boolean
}

export function DtfPage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<DtfTab>('calculator')

  const printersQ = useQuery({ queryKey: ['dtf-printers'], queryFn: () => window.api.listDtfPrinters() })

  const [qualityMode, setQualityMode] = useState<'draft' | 'normal' | 'high'>('normal')
  const [whiteCov, setWhiteCov] = useState('')
  const [includePressing, setIncludePressing] = useState(false)
  const [blanksSource, setBlanksSource] = useState<'own' | 'customer'>('customer')
  const [isRush, setIsRush] = useState(false)
  const [isSpecialFilm, setIsSpecialFilm] = useState(false)
  const [sellingTotal, setSellingTotal] = useState('')
  const [profitPct, setProfitPct] = useState<number | null>(null)
  const [manualMaterialCost, setManualMaterialCost] = useState<number | null>(null)
  const handleApplySelling = useCallback(
    (res: { totalPriceEgp: number }) => setSellingTotal(String(res.totalPriceEgp)),
    []
  )

  const [designs, setDesigns] = useState<DesignDraft[]>([
    {
      designKey: 'D1',
      orderRef: 'ORD-1',
      name: '',
      widthCm: '',
      heightCm: '',
      qty: '',
      allowRotation: true
    }
  ])

  const customersQ = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })
  const [customerId, setCustomerId] = useState<number>(0)
  const [jobName, setJobName] = useState('شغل DTF')
  const [dueDate, setDueDate] = useState(localIsoDate())

  const [preview, setPreview] = useState<DtfPreviewV2Dto | null>(null)
  const [calcError, setCalcError] = useState<string | null>(null)
  const [expandedCat, setExpandedCat] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      if (designs.length === 0) return
      void window.api
        .previewDtfV2({
          printerId: printersQ.data?.[0]?.id ?? null,
          qualityMode,
          whiteCoveragePct: Number(whiteCov) || 0,
          includePressing,
          blanksSource,
          blankItemId: null,
          isRush,
          isSpecialFilm,
          sellingPriceTotal: Number(sellingTotal) || 0,
          designs: designs.map((d) => ({
            designKey: d.designKey,
            orderRef: d.orderRef || 'ORD-1',
            name: d.name || 'تصميم',
            widthCm: Math.max(1, Number(d.widthCm) || 10),
            heightCm: Math.max(1, Number(d.heightCm) || 10),
            qty: Math.max(1, Number(d.qty) || 1),
            allowRotation: d.allowRotation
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
    designs,
    qualityMode,
    whiteCov,
    includePressing,
    blanksSource,
    isRush,
    isSpecialFilm,
    sellingTotal,
    printersQ.data,
    t
  ])

  const approveDtfOrder = async (): Promise<{ orderNumber: string } | null> => {
    const targetCustomer = customerId || customersQ.data?.[0]?.id
    if (!targetCustomer) throw new Error(t('dtf.pickCustomer'))
    if (designs.length === 0) throw new Error(t('dtf.designRequired'))
    const res = await window.api.createApprovedDepartmentOrder({
      department: 'dtf',
      approved: true,
      payload: {
        serviceType: includePressing ? 'pressing' : 'film_only',
        sourceType: 'external',
        customerId: targetCustomer,
        jobName: jobName.trim() || 'شغل DTF',
        printerId: printersQ.data?.[0]?.id ?? null,
        qualityMode,
        whiteInkMode: true,
        priority: isRush ? 'urgent' : 'normal',
        shiftName: 'صباحي',
        supervisorName: '',
        startDate: localIsoDate(),
        dueDate: dueDate || localIsoDate(),
        isRush,
        isSpecialFilm,
        sellingPriceTotal: Number(sellingTotal) || 0,
        approveImmediately: true,
        designs: designs.map((d) => ({
          designName: d.name || 'تصميم',
          imagePath: '',
          widthCm: Math.max(1, Number(d.widthCm) || 10),
          heightCm: Math.max(1, Number(d.heightCm) || 10),
          qty: Math.max(1, Math.round(Number(d.qty) || 1)),
          allowRotation: d.allowRotation,
          customerApproved: true,
          notes: ''
        }))
      }
    })
    return { orderNumber: res.orderNumber }
  }

  const addDesign = () => {
    setDesigns((p) => [
      ...p,
      {
        designKey: `D${p.length + 1}`,
        orderRef: 'ORD-1',
        name: `تصميم ${p.length + 1}`,
        widthCm: '15',
        heightCm: '15',
        qty: '10',
        allowRotation: true
      }
    ])
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('dtf.title')} subtitle={t('dtf.subtitle')} />

      <TabGroups
        value={tab}
        onValueChange={(v) => setTab(v as DtfTab)}
        groups={[
          {
            value: 'group_calc',
            label: t('dtf.groupCalc'),
            items: [
              { value: 'calculator', label: t('dtf.tabCalculator') },
              { value: 'pricing', label: t('dtf.tabPricing') }
            ]
          },
          {
            value: 'group_ops',
            label: t('dtf.groupOps'),
            items: [
              { value: 'orders', label: t('dtf.tabOrders') },
              { value: 'shopfloor', label: t('dtf.tabShopFloor') }
            ]
          },
          {
            value: 'group_master',
            label: t('dtf.groupMaster'),
            items: [
              { value: 'printers', label: t('dtf.tabPrinters'), badge: printersQ.data?.length },
              { value: 'consumables', label: t('dtf.tabConsumables') },
              { value: 'rates', label: t('dtf.tabRates') },
              { value: 'calibration', label: t('dtf.tabCalibration') }
            ]
          },
          {
            value: 'group_reports',
            label: t('dtf.groupReports'),
            items: [{ value: 'reports', label: t('dtf.tabReports') }]
          }
        ]}
      />

      {tab === 'calculator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 space-y-4">
            <Section
              title={t('dtf.designsTitle')}
              actions={
                <Button size="sm" variant="secondary" type="button" onClick={addDesign}>
                  <Plus className="w-3.5 h-3.5 ml-1" />
                  {t('dtf.addDesignBtn')}
                </Button>
              }
            >
              <div className="space-y-2 mb-4">
                {designs.map((d, idx) => (
                  <div key={d.designKey} className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end p-2 rounded border border-border/60 text-xs">
                    <Input
                      label={t('common.name')}
                      value={d.name}
                      onChange={(e) =>
                        setDesigns((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                      }
                    />
                    <Input
                      label={t('dtf.widthCmLabel')}
                      type="number"
                      value={d.widthCm}
                      onChange={(e) =>
                        setDesigns((p) => p.map((x, i) => (i === idx ? { ...x, widthCm: e.target.value } : x)))
                      }
                    />
                    <Input
                      label={t('dtf.heightCmLabel')}
                      type="number"
                      value={d.heightCm}
                      onChange={(e) =>
                        setDesigns((p) => p.map((x, i) => (i === idx ? { ...x, heightCm: e.target.value } : x)))
                      }
                    />
                    <Input
                      label={t('dtf.qty')}
                      type="number"
                      value={d.qty}
                      onChange={(e) =>
                        setDesigns((p) => p.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))
                      }
                    />
                    <Input
                      label={t('dtf.orderRefLabel')}
                      value={d.orderRef}
                      onChange={(e) =>
                        setDesigns((p) => p.map((x, i) => (i === idx ? { ...x, orderRef: e.target.value } : x)))
                      }
                    />
                    <div className="flex items-center justify-between pb-1">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={d.allowRotation}
                          onChange={(e) =>
                            setDesigns((p) =>
                              p.map((x, i) => (i === idx ? { ...x, allowRotation: e.target.checked } : x))
                            )
                          }
                        />
                        <span>{t('dtf.rotationLabel')}</span>
                      </label>
                      {designs.length > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => setDesigns((p) => p.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-danger" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
                <Select
                  label={t('dtf.qualityModeLabel')}
                  value={qualityMode}
                  onChange={(e) => setQualityMode(e.target.value as 'draft' | 'normal' | 'high')}
                >
                  <option value="draft">{t('dtf.qualityDraft')}</option>
                  <option value="normal">{t('dtf.qualityNormal')}</option>
                  <option value="high">{t('dtf.qualityHigh')}</option>
                </Select>
                <Input
                  label={t('dtf.whiteCovLabel')}
                  type="number"
                  value={whiteCov}
                  onChange={(e) => setWhiteCov(e.target.value)}
                />
                <Select
                  label={t('silkscreen.blanksSourceLabel')}
                  value={blanksSource}
                  onChange={(e) => setBlanksSource(e.target.value as 'own' | 'customer')}
                >
                  <option value="customer">{t('silkscreen.blanksCustomer')}</option>
                  <option value="own">{t('silkscreen.blanksOwn')}</option>
                </Select>
                <Input
                  label={t('dtf.sellingTotal')}
                  type="number"
                  value={sellingTotal}
                  onChange={(e) => setSellingTotal(e.target.value)}
                />
              </div>

              <div className="mt-3">
                <ProfitBreakEvenCard
                  qty={Math.max(
                    1,
                    designs.reduce((s, d) => s + (Number(d.qty) || 0), 0)
                  )}
                  unitLabel="تحويلة"
                  materialCostTotalEgp={
                    manualMaterialCost ??
                    (preview?.estimatedCostInt !== null &&
                    preview?.estimatedCostInt !== undefined &&
                    preview.estimatedCostInt > 0
                      ? fromMoneyInt(preview.estimatedCostInt).toNumber()
                      : null)
                  }
                  onMaterialCostChange={setManualMaterialCost}
                  fixedSetupCostEgp={0}
                  otherVariableCostTotalEgp={0}
                  profitPct={profitPct}
                  onProfitPctChange={setProfitPct}
                  onApplySellingPrice={handleApplySelling}
                />
              </div>

              <div className="mt-3 flex flex-wrap gap-4 text-xs font-semibold">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includePressing} onChange={(e) => setIncludePressing(e.target.checked)} />
                  <span>{t('dtf.includePressingLabel')}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
                  <span>{t('silkscreen.rushFlagLabel')}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={isSpecialFilm} onChange={(e) => setIsSpecialFilm(e.target.checked)} />
                  <span>{t('dtf.specialFilmLabel')}</span>
                </label>
              </div>
            </Section>

            {preview && (
              <Section
                title={t('dtf.nestingPreviewTitle')}
                actions={
                  <Badge tone="info">
                    {t('dtf.efficiencyLabel')}: {preview.overallEfficiencyPct}%
                  </Badge>
                }
              >
                <div
                  className="overflow-auto max-h-96 border border-border/50 rounded p-2 bg-surface"
                  dangerouslySetInnerHTML={{ __html: preview.svgMarkup }}
                />
              </Section>
            )}
          </div>

          <div className="lg:col-span-6 space-y-4">
            {!preview && (
              <Section icon={<Calculator size={15} />} title={t('sewing.summaryTitle')}>
                {calcError ? (
                  <div className="sys-notice sys-notice-warn">{calcError}</div>
                ) : (
                  <div className="sys-guide">
                    <div className="sys-guide-icon">
                      <Calculator size={22} />
                    </div>
                    <div className="sys-guide-title">{t('common.resultGuideTitle')}</div>
                    <p className="sys-guide-hint">{t('common.resultGuideHint')}</p>
                  </div>
                )}
              </Section>
            )}

            {preview && (
              <>
                <Section title={t('sewing.summaryTitle')}>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs mb-4">
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('dtf.netFilmLabel')} / {t('dtf.grossFilmLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        <span dir="ltr">{preview.netFilmLengthM.toFixed(2)} / {preview.grossFilmLengthM.toFixed(2)}</span> م
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('dtf.costPerMeterLabel')}</div>
                      <div className="font-bold text-sm text-primary tabular-nums">
                        {preview.costPerMeterInt !== null ? fromMoneyInt(preview.costPerMeterInt).toFixed(2) : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('dtf.costPerTransferLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.costPerTransferInt !== null ? fromMoneyInt(preview.costPerTransferInt).toFixed(2) : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('dtf.costPerCm2Label')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.costPerCm2Int !== null ? fromMoneyInt(preview.costPerCm2Int).toFixed(2) : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted">
                      <div className="text-text-muted">{t('dtf.efficiencyWhatIfLabel')}</div>
                      <div className="font-bold text-sm tabular-nums">
                        {preview.efficiencyWhatIfAt85PctTransferInt !== null
                          ? fromMoneyInt(preview.efficiencyWhatIfAt85PctTransferInt).toFixed(2)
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
                              {line.estimatedInt !== null ? fromMoneyInt(line.estimatedInt).toFixed(2) : '—'}
                            </span>
                          </button>
                          {isOpen && (
                            <div className="mt-1 mr-6 text-text-muted bg-surface-muted/70 p-2 rounded">
                              <strong>{t('silkscreen.howCalculatedLabel')}:</strong> {line.formulaExplanation}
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
                    qty: designs.reduce((sum, d) => sum + (Number(d.qty) || 0), 0),
                    unitLabel: 'ترانسفير',
                    totalCostInt: preview.estimatedCostInt,
                    unitCostInt: preview.costPerTransferInt,
                    sellingInt: preview.sellingPriceInt,
                    profitInt: preview.profitInt,
                    marginPctInt: preview.profitMarginPctInt
                  }}
                  resetKey={JSON.stringify([designs, qualityMode, whiteCov, includePressing, blanksSource, isRush, isSpecialFilm, sellingTotal])}
                  approveDisabledReason={designs.length === 0 ? t('dtf.designRequired') : null}
                  onApprove={approveDtfOrder}
                  onOpenOrders={() => setTab('orders')}
                  onApplyMarginPrice={(total) => setSellingTotal(total.toFixed(2))}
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
                      label={t('approval.jobName')}
                      value={jobName}
                      onChange={(e) => setJobName(e.target.value)}
                    />
                    <Input
                      label={t('approval.dueDate')}
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                </CostApprovalPanel>

                <Section
                  icon={<Calculator size={15} />}
                  title={t('dtf.costCurveTitle')}
                  hint={t('silkscreen.costCurveHint')}
                >
                  <DtfCostCurveChart points={preview.costCurve} title={t('dtf.costCurveTitle')} />
                </Section>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'orders' && <DtfOrdersTab />}
      {tab === 'shopfloor' && <DtfShopFloorTab />}
      {tab === 'calibration' && <DtfCalibrationTab />}
      {tab === 'pricing' && <DtfPricingQuotationsTab />}
      {tab === 'reports' && <DtfReportsTab />}
      {tab === 'printers' && <DtfPrintersTab />}
      {tab === 'consumables' && <DtfConsumablesTab />}
      {tab === 'rates' && <DtfRatesTab />}
    </div>
  )
}
