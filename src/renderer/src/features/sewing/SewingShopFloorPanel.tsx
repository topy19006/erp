import { useEffect, useState } from 'react'
import {
  MachineInput,
  ShiftInput,
  useEntryDefaults
} from '@renderer/components/shared/MachineShiftFields'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { FileDown, Printer } from 'lucide-react'
import { SEWING_STAGES, type OwnerType, type SewingStage } from '@shared/constants'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge, EmptyState } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { SewingPipelineBatchSection } from './SewingPipelineBatchSection'
import { localIsoDate } from '@renderer/lib/format'

export function SewingShopFloorPanel() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const pushToast = useToastStore((s) => s.push)

  const ordersQuery = useQuery({
    queryKey: ['production-orders', 'sewing'],
    queryFn: async () => {
      const all = await window.api.listProductionOrders()
      return all.filter((o) => o.orderNumber.startsWith('SEW-') || o.department.startsWith('sewing'))
    }
  })
  const itemsQuery = useQuery({
    queryKey: ['items'],
    queryFn: () => window.api.listItems()
  })
  const employeesQuery = useQuery({
    queryKey: ['employees'],
    queryFn: () => window.api.listEmployees()
  })
  const opsQuery = useQuery({
    queryKey: ['sewing-operations'],
    queryFn: () => window.api.listSewingOperations()
  })
  const defectReasonsQuery = useQuery({
    queryKey: ['sewing-defect-reasons'],
    queryFn: () => window.api.listDefectReasons()
  })

  const orders = ordersQuery.data ?? []
  const [selectedOrderId, setSelectedOrderId] = useState<number>(0)

  useEffect(() => {
    if (!selectedOrderId && orders.length > 0) {
      setSelectedOrderId(orders[0]!.id)
    }
  }, [orders, selectedOrderId])

  const snapshotQuery = useQuery({
    queryKey: ['sewing-shopfloor', selectedOrderId],
    queryFn: () => window.api.getSewingShopFloorSnapshot(selectedOrderId),
    enabled: selectedOrderId > 0
  })

  const today = localIsoDate()

  // Cutting form
  const [cutDate, setCutDate] = useState(today)
  const [cutShift, setCutShift] = useState('')
  const [cutMachine, setCutMachine] = useState('')
  const [cutItemId, setCutItemId] = useState<number>(0)
  const [cutOwnerType, setCutOwnerType] = useState<OwnerType>('own')
  const [cutMeters, setCutMeters] = useState('50')
  const [cutWaste, setCutWaste] = useState('1')
  const [cutSize, setCutSize] = useState('M')
  const [cutColor, setCutColor] = useState('أسود')
  const [cutQty, setCutQty] = useState('100')
  const [overCutReason, setOverCutReason] = useState('')

  useEffect(() => {
    const items = itemsQuery.data ?? []
    if (!cutItemId && items.length > 0) setCutItemId(items[0]!.id)
  }, [itemsQuery.data, cutItemId])

  // Stage quick-entry form
  const [workDate, setWorkDate] = useState(today)
  const [entryShift, setEntryShift] = useState('')
  const [entryMachine, setEntryMachine] = useState('')
  const [stage, setStage] = useState<SewingStage>('sewing')
  const [employeeId, setEmployeeId] = useState<number>(0)
  const [operationId, setOperationId] = useState<number>(0)
  const [qtyGood, setQtyGood] = useState('20')
  const [qtyDefect, setQtyDefect] = useState('0')
  const [qtyRework, setQtyRework] = useState('0')
  const [reworkTargetStage, setReworkTargetStage] = useState<SewingStage>('cutting')
  const [defectReasonId, setDefectReasonId] = useState<number>(0)
  const [minutesWorked, setMinutesWorked] = useState('120')

  useEffect(() => {
    const emps = employeesQuery.data ?? []
    if (!employeeId && emps.length > 0) setEmployeeId(emps[0]!.id)
  }, [employeesQuery.data, employeeId])

  // Packing carton form
  const [cartonNo, setCartonNo] = useState('CTN-01')
  const [packSize, setPackSize] = useState('M')
  const [packColor, setPackColor] = useState('أسود')
  const [packQty, setPackQty] = useState('25')
  const [packWeight, setPackWeight] = useState('6')

  // Delivery form
  const [deliveredDate, setDeliveredDate] = useState(today)
  const [deliveredQty, setDeliveredQty] = useState('100')
  const [closeCustodyAction, setCloseCustodyAction] = useState<'none' | 'return' | 'waste'>('none')
  const [wasteReason, setWasteReason] = useState('')

  // افتراضي الماكينة والوردية: آخر ماكينة للعامل + وردية الوقت الحالي.
  const entryDefaults = useEntryDefaults('sewing_own', employeeId)
  useEffect(() => {
    const d = entryDefaults.data
    if (!d) return
    setCutMachine((prev) => prev || d.machineName)
    setCutShift((prev) => prev || d.shiftName)
    setEntryMachine((prev) => prev || d.machineName)
    setEntryShift((prev) => prev || d.shiftName)
  }, [entryDefaults.data])

  const snap = snapshotQuery.data

  const handleRecordCutting = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderId || !cutItemId) return
    try {
      await window.api.recordCuttingLog({
        productionOrderId: selectedOrderId,
        cutDate,
        shiftName: cutShift || undefined,
        machineName: cutMachine || undefined,
        itemId: cutItemId,
        ownerType: cutOwnerType,
        metersConsumed: Number(cutMeters),
        endBitsWaste: Number(cutWaste),
        details: [{ size: cutSize, color: cutColor, qty: Number(cutQty) }],
        reason: overCutReason,
        notes: ''
      })
      pushToast('success', t('sewing.cuttingSavedOk'))
      setOverCutReason('')
      await qc.invalidateQueries({ queryKey: ['sewing-shopfloor', selectedOrderId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleRecordStage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderId || !employeeId) return
    try {
      const res = await window.api.recordStageEntry({
        productionOrderId: selectedOrderId,
        workDate,
        stage,
        shiftName: entryShift || undefined,
        machineName: entryMachine || undefined,
        employeeId,
        operationId: operationId > 0 ? operationId : null,
        bundleCode: '',
        qtyGood: Number(qtyGood),
        qtyDefect: Number(qtyDefect),
        qtyRework: Number(qtyRework),
        reworkTargetStage: Number(qtyRework) > 0 ? reworkTargetStage : null,
        defectReasonId: defectReasonId > 0 ? defectReasonId : null,
        minutesWorked: Number(minutesWorked),
        notes: ''
      })
      pushToast(
        'success',
        `${t('sewing.stageSavedOk')}${res.wageInt ? ` — ${fromMoneyInt(res.wageInt).toFixed(2)}` : ''}`
      )
      if (res.shiftWarning) {
        pushToast('warning', res.shiftWarning)
      }
      await qc.invalidateQueries({ queryKey: ['sewing-shopfloor', selectedOrderId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleAddCarton = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderId) return
    try {
      await window.api.addPackingCarton({
        productionOrderId: selectedOrderId,
        cartonNo,
        size: packSize,
        color: packColor,
        qty: Number(packQty),
        netWeightKg: Number(packWeight)
      })
      pushToast('success', t('sewing.cartonSavedOk'))
      await qc.invalidateQueries({ queryKey: ['sewing-shopfloor', selectedOrderId] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleRecordDelivery = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderId) return
    try {
      const res = await window.api.recordSewingDelivery({
        productionOrderId: selectedOrderId,
        deliveredDate,
        deliveredQty: Number(deliveredQty),
        closeCustodyAction,
        wasteReason,
        notes: ''
      })
      pushToast('success', `${t('sewing.deliverySavedOk')}: ${res.deliveryNumber}`)
      await qc.invalidateQueries({ queryKey: ['sewing-shopfloor', selectedOrderId] })
      await qc.invalidateQueries({ queryKey: ['production-orders', 'sewing'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handlePrintPdf = async (
    kind: 'worker_card' | 'cutting_sheet' | 'packing_list' | 'delivery_note' | 'custody_reconciliation'
  ) => {
    if (!selectedOrderId) return
    try {
      const res = await window.api.printSewingPdf({ kind, orderId: selectedOrderId })
      if (!res.canceled) pushToast('success', t('common.exportedOk'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleExportReport = async (
    reportKind:
      | 'order_profit'
      | 'fabric_yield'
      | 'piecework_earnings'
      | 'wip_by_stage'
      | 'customer_reconciliation',
    format: 'excel' | 'pdf' | 'word'
  ) => {
    try {
      const res = await window.api.exportSewingReport({ reportKind, format })
      if (!res.canceled) pushToast('success', t('common.exportedOk'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  if (orders.length === 0) {
    return <EmptyState title={t('common.noData')} />
  }

  return (
    <div className="space-y-4">
      <SewingPipelineBatchSection
        employees={(employeesQuery.data ?? []).map((e) => ({ id: e.id, fullName: e.fullName }))}
        onRecorded={() => {
          void qc.invalidateQueries({ queryKey: ['sewing-shopfloor', selectedOrderId] })
          void qc.invalidateQueries({ queryKey: ['production-orders', 'sewing'] })
        }}
      />
      <Section title={t('sewing.selectOrderLabel')}>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <Select
            label={t('sewing.selectOrderLabel')}
            value={selectedOrderId}
            onChange={(e) => setSelectedOrderId(Number(e.target.value))}
          >
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber} — {o.customerName} ({o.qty})
              </option>
            ))}
          </Select>

          {snap && (
            <>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">{t('sewing.orderedQtyLabel')}</div>
                <div className="font-bold text-sm">{snap.orderedQty}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">{t('sewing.totalCutLabel')}</div>
                <div className="font-bold text-sm">
                  {snap.totalCutQty} ({fromQtyInt(snap.totalMetersConsumedInt).toFixed(2)} م)
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs">
                <div className="text-text-muted">{t('sewing.progressLabel')}</div>
                <div className="font-bold text-sm text-primary">{snap.progressPct}%</div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-muted text-xs flex items-center justify-between">
                <div>
                  <div className="text-text-muted">{t('sewing.defectRateLabel')}</div>
                  <div className="font-bold text-sm">{snap.defectRatePct}%</div>
                </div>
                {snap.defectThresholdAlert && (
                  <Badge tone="danger">{t('sewing.defectThresholdAlert')}</Badge>
                )}
              </div>
            </>
          )}
        </div>
      </Section>

      {/* Stage Balance WIP Table */}
      {snap && (
        <Section title={t('sewing.stageTrackingTitle')}>
          <div className="overflow-x-auto mb-4">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="sys-thead">
                  <th className="py-2 px-3">{t('common.status')}</th>
                  <th className="py-2 px-3">{t('sewing.stageIn')}</th>
                  <th className="py-2 px-3">{t('sewing.stageGood')}</th>
                  <th className="py-2 px-3">{t('sewing.stageDefect')}</th>
                  <th className="py-2 px-3">{t('sewing.stageRework')}</th>
                  <th className="py-2 px-3">{t('sewing.stageRemaining')}</th>
                </tr>
              </thead>
              <tbody>
                {snap.stages.map((st) => (
                  <tr key={st.stage} className="border-b border-border/50">
                    <td className="py-2 px-3 font-semibold">{t(`sewing.stages.${st.stage}`)}</td>
                    <td className="py-2 px-3 tabular-nums">{st.inQty}</td>
                    <td className="py-2 px-3 tabular-nums text-success font-semibold">{st.goodQty}</td>
                    <td className="py-2 px-3 tabular-nums text-danger">{st.defectQty}</td>
                    <td className="py-2 px-3 tabular-nums text-warning">{st.reworkOutQty}</td>
                    <td className="py-2 px-3 tabular-nums font-bold">{st.remainingQty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleRecordStage} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
            <Input
              label={t('common.date')}
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              required
            />
            <Select
              label={t('common.status')}
              value={stage}
              onChange={(e) => setStage(e.target.value as SewingStage)}
            >
              {SEWING_STAGES.map((st) => (
                <option key={st} value={st}>
                  {t(`sewing.stages.${st}`)}
                </option>
              ))}
            </Select>
            <Select
              label={t('sewing.workerLabel')}
              value={employeeId}
              onChange={(e) => setEmployeeId(Number(e.target.value))}
            >
              {(employeesQuery.data ?? []).map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName}
                </option>
              ))}
            </Select>
            <Select
              label={t('sewing.operationLabel')}
              value={operationId}
              onChange={(e) => setOperationId(Number(e.target.value))}
            >
              <option value={0}>—</option>
              {(opsQuery.data ?? []).map((op) => (
                <option key={op.id} value={op.id}>
                  {op.code} — {op.name}
                </option>
              ))}
            </Select>
            <Input
              label={t('sewing.minutesWorkedLabel')}
              type="number"
              value={minutesWorked}
              onChange={(e) => setMinutesWorked(e.target.value)}
            />
            <MachineInput
              department="sewing_own"
              employeeId={employeeId}
              value={entryMachine}
              onChange={setEntryMachine}
              listKey="entry"
            />
            <ShiftInput
              department="sewing_own"
              employeeId={employeeId}
              value={entryShift}
              onChange={setEntryShift}
              listKey="entry"
            />
            <Input
              label={t('sewing.stageGood')}
              type="number"
              value={qtyGood}
              onChange={(e) => setQtyGood(e.target.value)}
            />
            <Input
              label={t('sewing.stageDefect')}
              type="number"
              value={qtyDefect}
              onChange={(e) => setQtyDefect(e.target.value)}
            />
            <Select
              label={t('sewing.defectReasonLabel')}
              value={defectReasonId}
              onChange={(e) => setDefectReasonId(Number(e.target.value))}
            >
              <option value={0}>—</option>
              {(defectReasonsQuery.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
            <Input
              label={t('sewing.stageRework')}
              type="number"
              value={qtyRework}
              onChange={(e) => setQtyRework(e.target.value)}
            />
            {Number(qtyRework) > 0 && (
              <Select
                label={t('sewing.reworkTargetLabel')}
                value={reworkTargetStage}
                onChange={(e) => setReworkTargetStage(e.target.value as SewingStage)}
              >
                {SEWING_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {t(`sewing.stages.${st}`)}
                  </option>
                ))}
              </Select>
            )}
            <div className="col-span-full flex justify-end">
              <Button type="submit" size="sm">
                {t('sewing.recordStageBtn')}
              </Button>
            </div>
          </form>
        </Section>
      )}

      {/* Cutting Log */}
      <Section title={t('sewing.cuttingLogTitle')}>
        <form onSubmit={handleRecordCutting} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
          <Input
            label={t('sewing.cutDateLabel')}
            type="date"
            value={cutDate}
            onChange={(e) => setCutDate(e.target.value)}
            required
          />
          <Select
            label={t('sewing.fabricItemLabel')}
            value={cutItemId}
            onChange={(e) => setCutItemId(Number(e.target.value))}
          >
            {(itemsQuery.data ?? []).map((it) => (
              <option key={it.id} value={it.id}>
                {it.sku} — {it.name}
              </option>
            ))}
          </Select>
          <Select
            label={t('sewing.ownerTypeLabel')}
            value={cutOwnerType}
            onChange={(e) => setCutOwnerType(e.target.value as OwnerType)}
          >
            <option value="own">{t('sewing.ownerOwn')}</option>
            <option value="customer">{t('sewing.ownerCustomer')}</option>
          </Select>
          <MachineInput
            department="sewing_own"
            employeeId={employeeId}
            value={cutMachine}
            onChange={setCutMachine}
            listKey="cut"
          />
          <ShiftInput
            department="sewing_own"
            employeeId={employeeId}
            value={cutShift}
            onChange={setCutShift}
            listKey="cut"
          />
          <Input
            label={t('sewing.metersConsumedLabel')}
            type="number"
            step="0.1"
            value={cutMeters}
            onChange={(e) => setCutMeters(e.target.value)}
            required
          />
          <Input
            label={t('sewing.endBitsWasteLabel')}
            type="number"
            step="0.1"
            value={cutWaste}
            onChange={(e) => setCutWaste(e.target.value)}
          />
          <Input
            label={t('sewing.sizeLabel')}
            value={cutSize}
            onChange={(e) => setCutSize(e.target.value)}
          />
          <Input
            label={t('sewing.colorLabel')}
            value={cutColor}
            onChange={(e) => setCutColor(e.target.value)}
          />
          <Input
            label={t('sewing.cutQtyLabel')}
            type="number"
            value={cutQty}
            onChange={(e) => setCutQty(e.target.value)}
            required
          />
          <div className="col-span-2 md:col-span-3">
            <Input
              label={t('sewing.overCutReasonLabel')}
              value={overCutReason}
              onChange={(e) => setOverCutReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm">
              {t('sewing.recordCuttingBtn')}
            </Button>
          </div>
        </form>
      </Section>

      {/* Packing & Delivery */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section
          title={t('sewing.packingTitle')}
          actions={snap ? <Badge tone="info">{snap.totalPackedQty} {t('costing.unitPiece')}</Badge> : undefined}
        >
          <form onSubmit={handleAddCarton} className="grid grid-cols-2 gap-3 items-end mb-3">
            <Input
              label={t('sewing.cartonNoLabel')}
              value={cartonNo}
              onChange={(e) => setCartonNo(e.target.value)}
              required
            />
            <Input
              label={t('sewing.qty')}
              type="number"
              value={packQty}
              onChange={(e) => setPackQty(e.target.value)}
              required
            />
            <Input
              label={t('sewing.sizeLabel')}
              value={packSize}
              onChange={(e) => setPackSize(e.target.value)}
            />
            <Input
              label={t('sewing.colorLabel')}
              value={packColor}
              onChange={(e) => setPackColor(e.target.value)}
            />
            <Input
              label={t('sewing.netWeightLabel')}
              type="number"
              step="0.1"
              value={packWeight}
              onChange={(e) => setPackWeight(e.target.value)}
            />
            <Button type="submit" size="sm">
              {t('sewing.addCartonBtn')}
            </Button>
          </form>
        </Section>

        <Section
          title={t('sewing.deliveryTitle')}
          actions={
            snap ? (
              <Badge tone="success">
                <span dir="ltr">{snap.totalDeliveredQty} / {snap.orderedQty}</span>
              </Badge>
            ) : undefined
          }
        >
          <form onSubmit={handleRecordDelivery} className="grid grid-cols-2 gap-3 items-end">
            <Input
              label={t('sewing.deliveredDateLabel')}
              type="date"
              value={deliveredDate}
              onChange={(e) => setDeliveredDate(e.target.value)}
              required
            />
            <Input
              label={t('sewing.deliveredQtyLabel')}
              type="number"
              value={deliveredQty}
              onChange={(e) => setDeliveredQty(e.target.value)}
              required
            />
            <Select
              label={t('sewing.closeCustodyLabel')}
              value={closeCustodyAction}
              onChange={(e) => setCloseCustodyAction(e.target.value as 'none' | 'return' | 'waste')}
            >
              <option value="none">{t('sewing.closeCustodyNone')}</option>
              <option value="return">{t('sewing.closeCustodyReturn')}</option>
              <option value="waste">{t('sewing.closeCustodyWaste')}</option>
            </Select>
            {closeCustodyAction === 'waste' && (
              <Input
                label={t('sewing.wasteReasonLabel')}
                value={wasteReason}
                onChange={(e) => setWasteReason(e.target.value)}
              />
            )}
            <div className="col-span-2 flex flex-wrap justify-between gap-2 pt-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => navigate('/accounting')}>
                {t('sewing.goToInvoicesBtn')}
              </Button>
              <Button type="submit" size="sm">
                {t('sewing.recordDeliveryBtn')}
              </Button>
            </div>
          </form>
        </Section>
      </div>

      {/* PDFs & Reports */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title={t('sewing.pdfsTitle')}>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => handlePrintPdf('worker_card')}>
              <Printer className="w-4 h-4 ml-1" />
              {t('sewing.pdfWorkerCard')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => handlePrintPdf('cutting_sheet')}>
              <Printer className="w-4 h-4 ml-1" />
              {t('sewing.pdfCuttingSheet')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => handlePrintPdf('packing_list')}>
              <Printer className="w-4 h-4 ml-1" />
              {t('sewing.pdfPackingList')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => handlePrintPdf('delivery_note')}>
              <Printer className="w-4 h-4 ml-1" />
              {t('sewing.pdfDeliveryNote')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => handlePrintPdf('custody_reconciliation')}>
              <Printer className="w-4 h-4 ml-1" />
              {t('sewing.pdfCustodyRec')}
            </Button>
          </div>
        </Section>

        <Section title={t('sewing.reportsTitle')}>
          <div className="space-y-2 text-xs">
            {(
              [
                ['order_profit', 'repOrderProfit'],
                ['fabric_yield', 'repFabricYield'],
                ['piecework_earnings', 'repPiecework'],
                ['wip_by_stage', 'repWipStage'],
                ['customer_reconciliation', 'repCustomerRec']
              ] as const
            ).map(([kind, labelKey]) => (
              <div key={kind} className="flex items-center justify-between border-b border-border/40 pb-1.5">
                <span className="font-medium">{t(`sewing.${labelKey}`)}</span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => handleExportReport(kind, 'excel')}>
                    <FileDown className="w-3.5 h-3.5 ml-1" />
                    {t('sewing.exportExcel')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => handleExportReport(kind, 'pdf')}>
                    <FileDown className="w-3.5 h-3.5 ml-1" />
                    {t('sewing.exportPdf')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => handleExportReport(kind, 'word')}>
                    <FileDown className="w-3.5 h-3.5 ml-1" />
                    {t('sewing.exportWord')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  )
}
