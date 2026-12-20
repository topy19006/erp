import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge, EmptyState } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'
import { toMoneyInt } from '@shared/money'

import {
  MachineInput,
  useEntryDefaults
} from '@renderer/components/shared/MachineShiftFields'
import { SilkDowntimePanel } from './SilkDowntimePanel'

export function SilkScreenShopFloorTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const ordersQ = useQuery({
    queryKey: ['silk-orders-v2'],
    queryFn: () => window.api.listSilkOrdersV2()
  })
  const employeesQ = useQuery({
    queryKey: ['employees'],
    queryFn: () => window.api.listEmployees()
  })
  const recipesQ = useQuery({
    queryKey: ['silk-recipes'],
    queryFn: () => window.api.listSilkColorRecipes()
  })


  const orders = ordersQ.data ?? []
  const [orderId, setOrderId] = useState<number>(0)

  useEffect(() => {
    if (!orderId && orders.length > 0) setOrderId(orders[0]!.id)
  }, [orders, orderId])

  const detailQ = useQuery({
    queryKey: ['silk-order-detail', orderId],
    queryFn: () => window.api.getSilkOrderDetailV2(orderId),
    enabled: orderId > 0
  })
  const snapQ = useQuery({
    queryKey: ['silk-shopfloor', orderId],
    queryFn: () => window.api.getSilkShopFloorSnapshot(orderId),
    enabled: orderId > 0
  })

  const today = localIsoDate()
  const [workDate, setWorkDate] = useState(today)
  const [shiftName, setShiftName] = useState('')
  const [machineName, setMachineName] = useState('')
  const [employeeId, setEmployeeId] = useState<number>(1)

  // ماكينة ووردية افتراضية: آخر ماكينة للعامل + وردية الوقت الحالي.
  const entryDefaults = useEntryDefaults('silk_screen', employeeId)
  useEffect(() => {
    const d = entryDefaults.data
    if (!d) return
    setMachineName((prev) => prev || d.machineName)
    setShiftName((prev) => prev || d.shiftName)
  }, [entryDefaults.data])
  const [goodQty, setGoodQty] = useState('50')
  const [defectQty, setDefectQty] = useState('2')
  const [setupMin, setSetupMin] = useState('15')
  const [printMin, setPrintMin] = useState('60')
  const [cureMin, setCureMin] = useState('20')
  const [finishMin, setFinishMin] = useState('25')
  const [colorId, setColorId] = useState<number>(0)
  const [inkOutG, setInkOutG] = useState('300')
  const [inkRetG, setInkRetG] = useState('50')
  const [spoiledOwn, setSpoiledOwn] = useState('0')
  const [spoiledCust, setSpoiledCust] = useState('2')
  const [pieceRate, setPieceRate] = useState('')
  // حل 16: سبب العيب من قائمة ثابتة بدل نص حر
  const [defectReasonId, setDefectReasonId] = useState<number>(0)
  const [scanCode, setScanCode] = useState('')
  const [newReasonCode, setNewReasonCode] = useState('')
  const [newReasonName, setNewReasonName] = useState('')

  const defectReasonsQ = useQuery({
    queryKey: ['silk-defect-reasons'],
    queryFn: () => window.api.listSilkDefectReasons(false)
  })
  const activeReasons = (defectReasonsQ.data ?? []).filter((r) => r.isActive)

  const selectedEmployee = (employeesQ.data ?? []).find((e) => e.id === employeeId)
  const isPiecework = selectedEmployee?.payType === 'piecework'
  const pieceRateMissing = isPiecework && Number(pieceRate || 0) <= 0

  useEffect(() => {
    const emps = employeesQ.data ?? []
    if (emps.length > 0) setEmployeeId(emps[0]!.id)
  }, [employeesQ.data])

  const [batchWeightG, setBatchWeightG] = useState('1000')
  const [batchRecipeId, setBatchRecipeId] = useState<number>(0)

  const handleRecordStage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!orderId) return
    if (pieceRateMissing) {
      pushToast('warning', t('silkscreen.pieceRateRequired'))
      return
    }
    try {
      const res = await window.api.recordSilkStageLog({
        productionOrderId: orderId,
        workDate,
        shiftName,
        machineName,
        employeeId,
        goodQty: Number(goodQty),
        defectQty: Number(defectQty),
        setupMinutes: Number(setupMin),
        printMinutes: Number(printMin),
        cureMinutes: Number(cureMin),
        finishingMinutes: Number(finishMin),
        orderColorId: colorId > 0 ? colorId : null,
        inkOutG: Number(inkOutG),
        inkReturnedG: Number(inkRetG),
        spoiledOwnQty: Number(spoiledOwn),
        spoiledCustomerQty: Number(spoiledCust),
        defectReason: '',
        defectReasonId: defectReasonId > 0 ? defectReasonId : null,
        pieceRateInt: pieceRate.trim() === '' ? 0 : toMoneyInt(Number(pieceRate))
      })
      pushToast('success', t('common.saved'))
      if (res.shiftWarning) pushToast('warning', res.shiftWarning)
      await qc.invalidateQueries({ queryKey: ['silk-shopfloor', orderId] })
      await qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleRecordBatch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!orderId) return
    try {
      await window.api.recordSilkInkBatch({
        productionOrderId: orderId,
        recipeId: batchRecipeId > 0 ? batchRecipeId : null,
        inkTypeId: null,
        mixDate: today,
        batchWeightG: Number(batchWeightG),
        notes: ''
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['silk-shopfloor', orderId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  if (orders.length === 0) return <EmptyState title={t('common.noData')} />
  const snap = snapQ.data

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.tabShopFloor')}>
        <div className="mb-3 max-w-sm">
          <Input
            label="امسح كارت الأمر (باركود) لاختيار الأمر والتسجيل عليه"
            value={scanCode}
            onChange={(e) => setScanCode(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              const code = scanCode.trim()
              if (!code) return
              try {
                const found = await window.api.scanProductionOrder(code)
                if (!found) {
                  pushToast('error', 'هذا الكود لا يخص أمر إنتاج')
                  return
                }
                if (found.department !== 'silk_screen') {
                  pushToast('warning', `${found.orderNumber} ليس أمر سلك سكرين (${found.department})`)
                  return
                }
                setOrderId(found.orderId)
                setGoodQty(String(found.progress.remainingQty))
                setDefectQty('0')
                setDefectReasonId(0)
                setScanCode('')
                pushToast('success', `${found.orderNumber} — باقي ${found.progress.remainingQty} قطعة`)
              } catch (err) {
                pushToast('error', err instanceof Error ? err.message : t('common.error'))
              }
            }}
          />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <Select label={t('sewing.orderNumber')} value={orderId} onChange={(e) => setOrderId(Number(e.target.value))}>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>{o.orderNumber} — {o.designName}</option>
            ))}
          </Select>
          {snap && (
            <>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">الوارد</div>
                <div className="font-bold text-sm tabular-nums">{snap.blanksIn}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">{t('sewing.stageGood')}</div>
                <div className="font-bold text-sm text-success tabular-nums">{snap.goodQty}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">{t('sewing.stageDefect')}</div>
                <div className="font-bold text-sm text-danger tabular-nums">{snap.defectQty}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">{t('sewing.stageRemaining')}</div>
                <div className="font-bold text-sm tabular-nums">{snap.remainingQty}</div>
              </div>
            </>
          )}
        </div>
      </Section>

      <Section title={t('silkscreen.stageEntryTitle')}>
        <form onSubmit={handleRecordStage} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
          <Input label={t('common.date')} type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} required />
          <Input label={t('silkscreen.shiftLabel')} value={shiftName} onChange={(e) => setShiftName(e.target.value)} />
          <MachineInput
            department="silk_screen"
            employeeId={employeeId}
            value={machineName}
            onChange={setMachineName}
            listKey="silk"
          />
          <Select label={t('sewing.workerLabel')} value={employeeId} onChange={(e) => setEmployeeId(Number(e.target.value))}>
            {(employeesQ.data ?? []).map((emp) => (
              <option key={emp.id} value={emp.id}>{emp.fullName}</option>
            ))}
          </Select>
          <Input label={t('sewing.stageGood')} type="number" value={goodQty} onChange={(e) => setGoodQty(e.target.value)} />
          <Input label={t('sewing.stageDefect')} type="number" value={defectQty} onChange={(e) => setDefectQty(e.target.value)} />
          <Input label={t('silkscreen.setupMinLabel')} type="number" value={setupMin} onChange={(e) => setSetupMin(e.target.value)} />
          <Input label={t('silkscreen.printMinLabel')} type="number" value={printMin} onChange={(e) => setPrintMin(e.target.value)} />
          <Input label={t('silkscreen.cureMinLabel')} type="number" value={cureMin} onChange={(e) => setCureMin(e.target.value)} />
          <Input label={t('silkscreen.finishMinLabel')} type="number" value={finishMin} onChange={(e) => setFinishMin(e.target.value)} />
          <Select label={t('silkscreen.colorNameLabel')} value={colorId} onChange={(e) => setColorId(Number(e.target.value))}>
            <option value={0}>—</option>
            {(detailQ.data?.colors ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.colorName}</option>
            ))}
          </Select>
          <Input label={t('silkscreen.inkOutLabel')} type="number" value={inkOutG} onChange={(e) => setInkOutG(e.target.value)} />
          <Input label={t('silkscreen.inkReturnedLabel')} type="number" value={inkRetG} onChange={(e) => setInkRetG(e.target.value)} />
          <Input label={t('silkscreen.spoiledOwnLabel')} type="number" value={spoiledOwn} onChange={(e) => setSpoiledOwn(e.target.value)} />
          <Input label={t('silkscreen.spoiledCustLabel')} type="number" value={spoiledCust} onChange={(e) => setSpoiledCust(e.target.value)} />
          <Input
            label={t('silkscreen.pieceRateLabel')}
            type="number"
            step="0.01"
            value={pieceRate}
            onChange={(e) => setPieceRate(e.target.value)}
            error={pieceRateMissing ? t('silkscreen.pieceRateRequired') : undefined}
            helperText={isPiecework ? t('silkscreen.pieceRateHelper') : undefined}
          />
          <div className="flex gap-2 items-end">
            <Select
              label={t('sewing.defectReasonLabel')}
              value={defectReasonId}
              onChange={(e) => setDefectReasonId(Number(e.target.value))}
            >
              <option value={0}>— بدون سبب (إن لم توجد عيوب)</option>
              {activeReasons.map((r) => (
                <option key={r.id} value={r.id}>{r.code} — {r.nameAr}</option>
              ))}
            </Select>
            <Button type="submit" size="sm">{t('common.save')}</Button>
          </div>
        </form>
      </Section>

      <SilkDowntimePanel />

      <Section title={t('silkscreen.inkBatchesTitle')}>
        <form onSubmit={handleRecordBatch} className="grid grid-cols-3 gap-3 items-end mb-4">
          <Select label={t('silkscreen.recipeNameLabel')} value={batchRecipeId} onChange={(e) => setBatchRecipeId(Number(e.target.value))}>
            <option value={0}>—</option>
            {(recipesQ.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </Select>
          <Input label={t('silkscreen.batchWeightLabel')} type="number" value={batchWeightG} onChange={(e) => setBatchWeightG(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </form>
        {snap && snap.colorConsumption.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            {snap.colorConsumption.map((cc) => (
              <Badge key={cc.id} tone="info">
                {cc.colorName}: فعلي {cc.actualInkG} جم / مخطط {cc.plannedInkG} جم
              </Badge>
            ))}
          </div>
        )}
      </Section>

      <Section title="أسباب العيوب (قائمة ثابتة)">
        <div className="mb-3 flex flex-wrap gap-2 text-xs">
          {(snap?.defectsByReason ?? []).length === 0 && (
            <span className="text-text-muted">لا توجد عيوب مسجلة على هذا الأمر.</span>
          )}
          {(snap?.defectsByReason ?? []).map((row) => (
            <Badge key={`${row.reasonId ?? 'none'}-${row.code}`} tone="warning">
              {row.code || '—'} {row.nameAr}: {row.defectQty} قطعة ({(row.sharePctInt / 100).toFixed(1)}%)
            </Badge>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-2 text-[11.5px] text-text-muted">
          {(defectReasonsQ.data ?? []).map((r) => (
            <span
              key={r.id}
              className={`rounded border border-border px-2 py-0.5 ${r.isActive ? '' : 'line-through opacity-60'}`}
            >
              {r.code} — {r.nameAr}
            </span>
          ))}
        </div>
        <form
          className="flex flex-wrap gap-2 items-end"
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              await window.api.saveSilkDefectReason({
                code: newReasonCode,
                nameAr: newReasonName,
                isActive: true
              })
              setNewReasonCode('')
              setNewReasonName('')
              pushToast('success', t('common.saved'))
              await qc.invalidateQueries({ queryKey: ['silk-defect-reasons'] })
            } catch (err) {
              pushToast('error', err instanceof Error ? err.message : t('common.error'))
            }
          }}
        >
          <Input label="كود السبب" value={newReasonCode} onChange={(e) => setNewReasonCode(e.target.value)} />
          <Input label="اسم السبب" value={newReasonName} onChange={(e) => setNewReasonName(e.target.value)} />
          <Button type="submit" size="sm" variant="secondary">إضافة سبب</Button>
        </form>
      </Section>
    </div>
  )
}

export function SilkScreenCalibrationTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const ordersQ = useQuery({ queryKey: ['silk-orders-v2'], queryFn: () => window.api.listSilkOrdersV2() })
  const [orderId, setOrderId] = useState<number>(0)
  useEffect(() => {
    if (!orderId && (ordersQ.data?.length ?? 0) > 0) setOrderId(ordersQ.data![0]!.id)
  }, [ordersQ.data, orderId])

  const varianceQ = useQuery({
    queryKey: ['silk-variance', orderId],
    queryFn: () => window.api.getSilkOrderVariance(orderId),
    enabled: orderId > 0
  })
  const calibQ = useQuery({
    queryKey: ['silk-calibration'],
    queryFn: () => window.api.getSilkCalibrationSuggestions()
  })

  const toneMap = { green: 'success', orange: 'warning', red: 'danger' } as const

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.varianceTitle')}>
        <div className="mb-3 max-w-xs">
          <Select label={t('sewing.orderNumber')} value={orderId} onChange={(e) => setOrderId(Number(e.target.value))}>
            {(ordersQ.data ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.orderNumber}</option>
            ))}
          </Select>
        </div>
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">البند</th>
                <th className="py-2 px-3">التقديري</th>
                <th className="py-2 px-3">الفعلي</th>
                <th className="py-2 px-3">الانحراف %</th>
              </tr>
            </thead>
            <tbody>
              {(varianceQ.data ?? []).map((v) => (
                <tr key={v.metric} className="border-b border-border/40">
                  <td className="py-2 px-3 font-semibold">{v.label}</td>
                  <td className="py-2 px-3 tabular-nums">{v.estimated}</td>
                  <td className="py-2 px-3 tabular-nums">{v.actual}</td>
                  <td className="py-2 px-3">
                    <Badge tone={toneMap[v.status]}>{v.variancePct}%</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t('silkscreen.calibrationTitle')}>
        {(calibQ.data ?? []).length === 0 ? (
          <EmptyState title={t('common.noData')} />
        ) : (
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="py-2 px-3">{t('silkscreen.inkNameLabel')}</th>
                  <th className="py-2 px-3">{t('silkscreen.meshCountLabel')}</th>
                  <th className="py-2 px-3">الحالي</th>
                  <th className="py-2 px-3">المقترح</th>
                  <th className="py-2 px-3">العيوب % / السرعة</th>
                  <th className="py-2 px-3">العينة</th>
                  <th className="py-2 px-3" />
                </tr>
              </thead>
              <tbody>
                {(calibQ.data ?? []).map((c, idx) => (
                  <tr key={idx} className="border-b border-border/40">
                    <td className="py-2 px-3 font-semibold">{c.inkName}</td>
                    <td className="py-2 px-3 tabular-nums">{c.meshCount}</td>
                    <td className="py-2 px-3 tabular-nums">{c.currentDepositGPerCm2.toFixed(4)}</td>
                    <td className="py-2 px-3 tabular-nums font-bold">{c.suggestedDepositGPerCm2.toFixed(4)}</td>
                    <td className="py-2 px-3 tabular-nums">{c.suggestedDefectPct}% / {c.suggestedPiecesPerHour} ق/س</td>
                    <td className="py-2 px-3 tabular-nums">{c.sampleSize}</td>
                    <td className="py-2 px-3">
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await window.api.applySilkCalibration(c)
                            pushToast('success', t('common.saved'))
                            await qc.invalidateQueries({ queryKey: ['silk-deposits'] })
                          } catch (err) {
                            pushToast('error', err instanceof Error ? err.message : t('common.error'))
                          }
                        }}
                      >
                        {t('silkscreen.applyCalibrationBtn')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  )
}
