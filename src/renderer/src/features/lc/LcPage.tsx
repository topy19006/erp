import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Calculator, ChevronDown, ChevronUp, ShieldAlert } from 'lucide-react'
import type { LcPreviewDto } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { useRememberedId } from '@renderer/lib/lastUsed'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Tabs } from '@renderer/components/ui/Tabs'
import { ProfitBreakEvenCard } from '@renderer/components/shared/ProfitBreakEvenCard'
import { CostApprovalPanel } from '@renderer/components/shared/CostApprovalPanel'
import { localIsoDate } from '@renderer/lib/format'
import { LcCostCurveChart } from './LcCostCurveChart'
import {
  LcCompatibilityTab,
  LcMachinesTab,
  LcMaterialsTab,
  LcRemnantsTab
} from './LcMasterTabs'
import { LcOrdersTab } from './LcOrdersTab'
import { LcShopFloorTab } from './LcShopFloorTab'
import { LcPricingQuotationsTab } from './LcPricingQuotationsTab'
import { LcReportsTab } from './LcReportsTab'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

type LcTab = 'calculator' | 'orders' | 'shopfloor' | 'pricing' | 'reports' | 'machines' | 'materials' | 'compatibility' | 'remnants'

export function LcPage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<LcTab>('calculator')

  const machinesQ = useQuery({ queryKey: ['lc-machines'], queryFn: () => window.api.listLcMachines() })
  const materialsQ = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })
  const compatQ = useQuery({ queryKey: ['lc-compatibility'], queryFn: () => window.api.listLcCompatibility() })

  // بدون افتراضي: آخر ماكينة/خامة صالحة فقط، وإلا يبقى 0 لحد ما يختار المستخدم
  const [machineId, setMachineId] = useRememberedId('lc.calc.machineId', machinesQ.data ?? [])
  const [materialId, setMaterialId] = useRememberedId('lc.calc.materialId', materialsQ.data ?? [])
  const [processType, setProcessType] = useState<
    'laser_cut' | 'laser_engrave' | 'laser_cut_engrave' | 'plotter_cut' | 'plotter_cut_weed_tape' | 'htv_press'
  >('laser_cut')
  const [materialSource, setMaterialSource] = useState<'own' | 'customer' | 'offcut'>('own')
  const [isRush, setIsRush] = useState(false)
  const [sellingTotal, setSellingTotal] = useState('')
  const [profitPct, setProfitPct] = useState<number | null>(null)
  const [manualMaterialCost, setManualMaterialCost] = useState<number | null>(null)
  const handleApplySelling = useCallback(
    (res: { totalPriceEgp: number }) => setSellingTotal(String(res.totalPriceEgp)),
    []
  )
  const [manualMin, setManualMin] = useState('')
  const [overrideReason, setOverrideReason] = useState('')

  const [widthMm, setWidthMm] = useState('')
  const [heightMm, setHeightMm] = useState('')
  const [qty, setQty] = useState('')
  const [cutLenMm, setCutLenMm] = useState('')
  const [engCm2, setEngCm2] = useState('')
  const [pierceCnt, setPierceCnt] = useState('')

  const customersQ = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })
  const [customerId, setCustomerId] = useState<number>(0)
  const [jobName, setJobName] = useState('شغل قص')
  const [dueDate, setDueDate] = useState(localIsoDate())

  const [preview, setPreview] = useState<LcPreviewDto | null>(null)
  const [calcError, setCalcError] = useState<string | null>(null)
  const [expandedCat, setExpandedCat] = useState<string | null>(null)

  const selectedMachine = (machinesQ.data ?? []).find((m) => m.id === machineId)
  const selectedMaterial = (materialsQ.data ?? []).find((m) => m.id === materialId)
  const liveCompat = (compatQ.data ?? []).find(
    (c) =>
      c.materialCategory === selectedMaterial?.category &&
      c.machineType === selectedMachine?.machineType
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!machineId || !materialId) return
      void window.api
        .previewLcCost({
          machineId,
          materialId,
          processType,
          materialSource,
          isRush,
          sellingPriceTotal: Number(sellingTotal) || 0,
          manualMinutesOverride: manualMin !== '' ? Number(manualMin) : null,
          managerOverrideReason: overrideReason.trim() ? overrideReason : undefined,
          finishingStepCodes: ['packing'],
          designs: [
            {
              orderRef: 'LC-CALC',
              name: t('lc.defaultDesignName'),
              widthMm: Math.max(10, Number(widthMm) || 100),
              heightMm: Math.max(10, Number(heightMm) || 100),
              qty: Math.max(1, Number(qty) || 1),
              cutLengthMm: Math.max(0, Number(cutLenMm) || 0),
              engraveAreaCm2: Math.max(0, Number(engCm2) || 0),
              pierceCount: Math.max(0, Number(pierceCnt) || 0),
              allowRotation: true
            }
          ]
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
    machineId,
    materialId,
    processType,
    materialSource,
    isRush,
    sellingTotal,
    manualMin,
    overrideReason,
    widthMm,
    heightMm,
    qty,
    cutLenMm,
    engCm2,
    pierceCnt,
    t
  ])

  const lcOperation: 'cut' | 'engrave' | 'plotter_cut' =
    processType === 'laser_engrave'
      ? 'engrave'
      : processType.startsWith('plotter')
        ? 'plotter_cut'
        : 'cut'

  const approveLcOrder = async (): Promise<{ orderNumber: string } | null> => {
    const targetCustomer = customerId || customersQ.data?.[0]?.id
    if (!targetCustomer) throw new Error(t('lc.pickCustomer'))
    if (!machineId || !materialId) throw new Error(t('lc.machineMaterialRequired'))
    const res = await window.api.createApprovedDepartmentOrder({
      department: 'lc',
      approved: true,
      payload: {
        sourceType: 'external',
        customerId: targetCustomer,
        jobName: jobName.trim() || 'شغل قص',
        machineId,
        priority: isRush ? 'urgent' : 'normal',
        dueDate: dueDate || localIsoDate(),
        designApproved: true,
        lines: [
          {
            designName: t('lc.defaultDesignName'),
            previewImagePath: '',
            operation: lcOperation,
            materialId,
            ownerType: materialSource === 'customer' ? 'customer' : materialSource === 'offcut' ? 'remnant' : 'own',
            widthMm: Math.max(10, Math.round(Number(widthMm) || 100)),
            heightMm: Math.max(10, Math.round(Number(heightMm) || 100)),
            qty: Math.max(1, Math.round(Number(qty) || 1)),
            cutLengthMm: Math.max(0, Math.round(Number(cutLenMm) || 0)),
            engraveAreaCm2: Math.max(0, Math.round(Number(engCm2) || 0)),
            pierceCount: Math.max(0, Math.round(Number(pierceCnt) || 0)),
            allowRotation: true
          }
        ]
      }
    })
    return { orderNumber: res.orderNumber }
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('lc.title')} subtitle={t('lc.subtitle')} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('lc.title')} />
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as LcTab)}
        items={[
          { value: 'calculator', label: t('lc.tabCalculator') },
          { value: 'orders', label: t('lc.tabOrders') },
          { value: 'shopfloor', label: t('lc.tabShopfloor') },
          { value: 'pricing', label: t('lc.tabPricing') },
          { value: 'reports', label: t('lc.tabReports') },
          { value: 'machines', label: t('lc.tabMachines') },
          { value: 'materials', label: t('lc.tabMaterials') },
          { value: 'compatibility', label: t('lc.tabCompatibility') },
          { value: 'remnants', label: t('lc.tabRemnants') }
        ]}
      />

      {tab === 'calculator' && (
        <div className="space-y-4">
          {liveCompat && liveCompat.status !== 'allowed' && (
            <div
              className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-xs ${
                liveCompat.status === 'forbidden'
                  ? 'bg-danger/10 border-danger/40 text-danger'
                  : 'bg-warning/10 border-warning/40 text-warning'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                {liveCompat.status === 'forbidden' ? (
                  <ShieldAlert className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
                <span>
                  {liveCompat.status === 'forbidden'
                    ? t('lc.safetyForbiddenTitle')
                    : t('lc.safetyWarningTitle')}{' '}
                  {liveCompat.safetyNote}
                </span>
              </div>
              {liveCompat.status === 'forbidden' && (
                <div className="w-72">
                  <Input
                    label={t('lc.managerOverrideLabel')}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 space-y-4">
              <Section title={t('lc.tabCalculator')}>
                <div className="grid grid-cols-2 gap-3">
                  <Select label={t('lc.machineLabel')} value={machineId} onChange={(e) => setMachineId(Number(e.target.value))}>
                    <option value={0}>{t('common.selectPlaceholder')}</option>
                    {(machinesQ.data ?? []).map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </Select>
                  <Select label={t('lc.materialLabel')} value={materialId} onChange={(e) => setMaterialId(Number(e.target.value))}>
                    <option value={0}>{t('common.selectPlaceholder')}</option>
                    {(materialsQ.data ?? []).map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </Select>
                  <Select label={t('lc.processLabel')} value={processType} onChange={(e) => setProcessType(e.target.value as typeof processType)}>
                    <option value="laser_cut">{t('lc.processLaserCut')}</option>
                    <option value="laser_engrave">{t('lc.processLaserEngrave')}</option>
                    <option value="laser_cut_engrave">{t('lc.processLaserCutEngrave')}</option>
                    <option value="plotter_cut">{t('lc.processPlotterCut')}</option>
                    <option value="plotter_cut_weed_tape">{t('lc.processPlotterWeed')}</option>
                    <option value="htv_press">{t('lc.processHtv')}</option>
                  </Select>
                  <Select label={t('lc.sourceLabel')} value={materialSource} onChange={(e) => setMaterialSource(e.target.value as 'own' | 'customer' | 'offcut')}>
                    <option value="own">{t('lc.sourceOwn')}</option>
                    <option value="customer">{t('lc.sourceCustomer')}</option>
                    <option value="offcut">{t('lc.sourceOffcut')}</option>
                  </Select>
                  <Input label={t('lc.widthLabel')} type="number" value={widthMm} onChange={(e) => setWidthMm(e.target.value)} />
                  <Input label={t('lc.heightLabel')} type="number" value={heightMm} onChange={(e) => setHeightMm(e.target.value)} />
                  <Input label={t('sewing.qty')} type="number" value={qty} onChange={(e) => setQty(e.target.value)} />
                  <Input label={t('lc.cutLenPerPiece')} type="number" value={cutLenMm} onChange={(e) => setCutLenMm(e.target.value)} />
                  <Input label={t('lc.engraveArea')} type="number" value={engCm2} onChange={(e) => setEngCm2(e.target.value)} />
                  <Input label={t('lc.pierces')} type="number" value={pierceCnt} onChange={(e) => setPierceCnt(e.target.value)} />
                  <Input label={t('lc.manualMinLabel')} type="number" step="0.5" placeholder={t('lc.autoPlaceholder')} value={manualMin} onChange={(e) => setManualMin(e.target.value)} />
                  <Input label={t('dtf.sellingTotal')} type="number" value={sellingTotal} onChange={(e) => setSellingTotal(e.target.value)} />
                </div>
                <div className="mt-3">
                  <ProfitBreakEvenCard
                    qty={Math.max(1, Number(qty) || 1)}
                    unitLabel={t('lc.unitPiece')}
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
                <label className="mt-3 flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input type="checkbox" checked={isRush} onChange={(e) => setIsRush(e.target.checked)} />
                  <span>{t('silkscreen.rushFlagLabel')}</span>
                </label>
              </Section>

              {preview && (
                <Section
                  title={t('dtf.nestingPreviewTitle')}
                  actions={<Badge tone="info">{t('dtf.efficiencyLabel')}: {preview.packingEfficiencyPct}%</Badge>}
                >
                  <div
                    className="overflow-auto max-h-80 border border-border/50 rounded p-2 bg-surface"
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
                        <div className="text-text-muted">{t('lc.costPerPieceLabel')}</div>
                        <div className="font-bold text-sm text-primary tabular-nums">
                          {preview.costPerPieceInt !== null ? fromMoneyInt(preview.costPerPieceInt).toFixed(2) : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-surface-muted">
                        <div className="text-text-muted">{t('lc.costPerMeterCutLabel')}</div>
                        <div className="font-bold text-sm tabular-nums">
                          {preview.costPerMeterCutInt !== null ? fromMoneyInt(preview.costPerMeterCutInt).toFixed(2) : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-surface-muted">
                        <div className="text-text-muted">{t('lc.costPerMachineHourLabel')}</div>
                        <div className="font-bold text-sm tabular-nums">
                          {preview.costPerMachineHourInt !== null ? fromMoneyInt(preview.costPerMachineHourInt).toFixed(2) : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-surface-muted">
                        <div className="text-text-muted">{t('lc.machineTimeLabel', { source: preview.timeSource })}</div>
                        <div className="font-bold text-sm tabular-nums">{preview.totalMachineMinutes} {t('lc.minutesSuffix')}</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-surface-muted">
                        <div className="text-text-muted">{t('lc.remnantCreditLabel')}</div>
                        <div className="font-bold text-sm tabular-nums">
                          {preview.remnantCreditInt !== null ? fromMoneyInt(preview.remnantCreditInt).toFixed(2) : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-surface-muted">
                        <div className="text-text-muted">{t('lc.totalProfitLabel')}</div>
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
                                {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-text-muted" /> : <ChevronDown className="w-3.5 h-3.5 text-text-muted" />}
                                <span className="font-semibold">{line.description}</span>
                                <Badge tone={line.isFixed ? 'info' : 'neutral'}>{line.isFixed ? t('lc.fixedLabel') : t('lc.variableLabel')}</Badge>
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
                      qty: Number(qty) || 0,
                      unitLabel: 'قطعة',
                      totalCostInt: preview.estimatedCostInt,
                      unitCostInt: preview.costPerPieceInt,
                      sellingInt: preview.sellingPriceInt,
                      profitInt: preview.profitInt,
                      marginPctInt: preview.profitMarginPctInt
                    }}
                    resetKey={JSON.stringify([machineId, materialId, processType, materialSource, isRush, sellingTotal, manualMin, widthMm, heightMm, qty, cutLenMm, engCm2, pierceCnt])}
                    approveDisabledReason={
                      !machineId || !materialId ? t('lc.machineMaterialRequired') : null
                    }
                    onApprove={approveLcOrder}
                    onOpenOrders={() => setTab('orders')}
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
                    title={t('lc.costCurveTitle')}
                    hint={t('silkscreen.costCurveHint')}
                  >
                    <LcCostCurveChart points={preview.costCurve} title={t('lc.costCurveTitle')} />
                  </Section>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'orders' && <LcOrdersTab />}
      {tab === 'shopfloor' && <LcShopFloorTab />}
      {tab === 'pricing' && <LcPricingQuotationsTab />}
      {tab === 'reports' && <LcReportsTab />}
      {tab === 'machines' && <LcMachinesTab />}
      {tab === 'materials' && <LcMaterialsTab />}
      {tab === 'compatibility' && <LcCompatibilityTab />}
      {tab === 'remnants' && <LcRemnantsTab />}
    </div>
  )
}
