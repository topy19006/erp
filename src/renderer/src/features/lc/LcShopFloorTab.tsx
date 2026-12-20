import { useEffect, useState } from 'react'
import { ShiftInput, useEntryDefaults } from '@renderer/components/shared/MachineShiftFields'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, Wrench, Sliders } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useRememberedId } from '@renderer/lib/lastUsed'

export function LcShopFloorTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const sheetsQ = useQuery({ queryKey: ['lc-sheets'], queryFn: () => window.api.listLcSheets() })
  const ordersQ = useQuery({ queryKey: ['lc-orders'], queryFn: () => window.api.listLcOrders() })
  const machinesQ = useQuery({ queryKey: ['lc-machines'], queryFn: () => window.api.listLcMachines() })
  const materialsQ = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })
  const maintQ = useQuery({
    queryKey: ['lc-maint'],
    queryFn: () => window.api.getLcMaintenanceStatus()
  })

  const [selectedOrderId, setSelectedOrderId] = useState<number>(0)
  const [sheetId, setSheetId] = useState<number>(0)
  const [operatorName, setOperatorName] = useState('')
  const [shiftName, setShiftName] = useState('')
  const [actualMinutes, setActualMinutes] = useState('15')
  const [finishingMinutes, setFinishingMinutes] = useState('5')
  const [goodPieces, setGoodPieces] = useState('10')
  const [defectPieces, setDefectPieces] = useState('0')
  const [spoiledPieces, setSpoiledPieces] = useState('0')
  const [spoilReason, setSpoilReason] = useState('')
  const [usedQty, setUsedQty] = useState('0.5')
  const [spoiledQty, setSpoiledQty] = useState('0')
  const [remW, setRemW] = useState('0')
  const [remL, setRemL] = useState('0')
  const [msg, setMsg] = useState<string | null>(null)

  const [maintMachineId, setMaintMachineId] = useRememberedId('lc.maint.machineId', machinesQ.data ?? [])
  const [maintType, setMaintType] = useState<'tube_replacement' | 'lens_cleaning' | 'blade_change' | 'general'>('lens_cleaning')
  const [maintCost, setMaintCost] = useState('0')

  // وردية افتراضية من وقت التسجيل.
  const entryDefaults = useEntryDefaults('lc', undefined)
  useEffect(() => {
    const d = entryDefaults.data
    if (!d) return
    setShiftName((prev) => prev || d.shiftName)
  }, [entryDefaults.data])

  const [calResult, setCalResult] = useState<{
    calibrationId: number
    sampleSize: number
    avgEstMinutes: number
    avgActualMinutes: number
    suggestedSpeedMmS: number
    actualDefectRatePct: number
  } | null>(null)

  const createSheetMut = useMutation({
    mutationFn: () => {
      const ord = (ordersQ.data ?? []).find((o) => o.id === selectedOrderId)
      if (!ord) throw new Error(t('lc.selectApprovedOrderFirst'))
      return window.api.createLcSheet({
        orderIds: [ord.id],
        machineId: ord.machineId ?? 0,
        materialId: (materialsQ.data ?? [])[0]?.id ?? 0,
        ownerType: 'own'
      })
    },
    onSuccess: (res) => {
      setSheetId(res.sheetId)
      setMsg(t('lc.msgSheetCreated', { number: res.sheetNumber }))
      void qc.invalidateQueries({ queryKey: ['lc-sheets'] })
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const logMut = useMutation({
    mutationFn: () =>
      window.api.recordLcShopfloor({
        sheetId: sheetId || ((sheetsQ.data ?? [])[0]?.id as number) || 1,
        operatorName: operatorName.trim() || t('lc.defaultOperator'),
        shiftName: shiftName || undefined,
        actualMinutes: Number(actualMinutes) || 0,
        finishingMinutes: Number(finishingMinutes) || 0,
        goodPieces: Number(goodPieces) || 0,
        defectPieces: Number(defectPieces) || 0,
        spoiledPieces: Number(spoiledPieces) || 0,
        spoilReason,
        usedQty: Number(usedQty) || 0,
        spoiledQty: Number(spoiledQty) || 0,
        remnantWidthMm: Number(remW) || 0,
        remnantLengthMm: Number(remL) || 0
      }),
    onSuccess: (res) => {
      setMsg(t('lc.msgRecorded', { remaining: res.balance.remaining }))
      void qc.invalidateQueries({ queryKey: ['lc-sheets'] })
      void qc.invalidateQueries({ queryKey: ['lc-orders'] })
      void qc.invalidateQueries({ queryKey: ['lc-maint'] })
      void qc.invalidateQueries({ queryKey: ['lc-remnants'] })
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : String(err))
  })

  const maintMut = useMutation({
    mutationFn: () =>
      window.api.recordLcMaintenance({
        machineId: maintMachineId,
        eventType: maintType,
        costEgp: Number(maintCost) || 0
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lc-maint'] })
  })

  return (
    <div className="space-y-4">
      {(maintQ.data?.alerts ?? []).length > 0 && (
        <div className="sys-notice sys-notice-warn flex-col items-start space-y-1">
          {maintQ.data!.alerts.map((a, i) => (
            <div key={i} className="flex items-center gap-2 text-sm font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              {a.message}
            </div>
          ))}
        </div>
      )}

      <Section title={t('lc.sheetSectionTitle')}>
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label={t('lc.approvedOrderLabel')}
            value={selectedOrderId}
            onChange={(e) => setSelectedOrderId(Number(e.target.value))}
          >
            <option value={0}>{t('lc.selectOrder')}</option>
            {(ordersQ.data ?? [])
              .filter((o) => o.status === 'approved' || o.status === 'in_progress')
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderNumber} — {o.jobName}
                </option>
              ))}
          </Select>
          <Button onClick={() => createSheetMut.mutate()}>{t('lc.generateSheetBtn')}</Button>
        </div>
      </Section>

      <Section title={t('lc.shopfloorEntryTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Select label={t('lc.sheetLabel')} value={sheetId} onChange={(e) => setSheetId(Number(e.target.value))}>
            <option value={0}>{t('lc.latestSheet')}</option>
            {(sheetsQ.data ?? []).map((s) => (
              <option key={String(s.id)} value={Number(s.id)}>
                {String(s.sheetNumber)} ({String(s.materialName)})
              </option>
            ))}
          </Select>
          <Input label={t('lc.operatorLabel')} value={operatorName} onChange={(e) => setOperatorName(e.target.value)} />
          <Input label={t('lc.machineMinutesLabel')} value={actualMinutes} onChange={(e) => setActualMinutes(e.target.value)} />
          <Input label={t('lc.finishingMinutesLabel')} value={finishingMinutes} onChange={(e) => setFinishingMinutes(e.target.value)} />
          <ShiftInput
            department="lc"
            value={shiftName}
            onChange={setShiftName}
            listKey="lc"
          />
          <Input label={t('lc.goodPiecesLabel')} value={goodPieces} onChange={(e) => setGoodPieces(e.target.value)} />
          <Input label={t('lc.defectPiecesLabel')} value={defectPieces} onChange={(e) => setDefectPieces(e.target.value)} />
          <Input label={t('lc.spoiledPiecesLabel')} value={spoiledPieces} onChange={(e) => setSpoiledPieces(e.target.value)} />
          <Input label={t('lc.spoilReasonLabel')} value={spoilReason} onChange={(e) => setSpoilReason(e.target.value)} />
          <Input label={t('lc.usedQtyLabel')} value={usedQty} onChange={(e) => setUsedQty(e.target.value)} />
          <Input label={t('lc.spoiledQtyLabel')} value={spoiledQty} onChange={(e) => setSpoiledQty(e.target.value)} />
          <Input label={t('lc.remWidthLabel')} value={remW} onChange={(e) => setRemW(e.target.value)} />
          <Input label={t('lc.remLengthLabel')} value={remL} onChange={(e) => setRemL(e.target.value)} />
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button onClick={() => logMut.mutate()}>
            <Check className="w-4 h-4 ml-1" />{t('lc.saveProductionBtn')}
          </Button>
          {msg && <span className="text-sm text-emerald-700 font-medium">{msg}</span>}
        </div>
      </Section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title={t('lc.maintenanceTitle')}>
          <div className="flex flex-wrap items-end gap-2 mb-3">
            <Select label={t('lc.machineLabel')} value={maintMachineId} onChange={(e) => setMaintMachineId(Number(e.target.value))}>
              <option value={0}>{t('lc.selectMachine')}</option>
              {(machinesQ.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
            <Select label={t('lc.maintenanceTypeLabel')} value={maintType} onChange={(e) => setMaintType(e.target.value as typeof maintType)}>
              <option value="lens_cleaning">{t('lc.maintLens')}</option>
              <option value="tube_replacement">{t('lc.maintTube')}</option>
              <option value="blade_change">{t('lc.maintBlade')}</option>
              <option value="general">{t('lc.maintGeneral')}</option>
            </Select>
            <Input label={t('lc.costEgpLabel')} value={maintCost} onChange={(e) => setMaintCost(e.target.value)} />
            <Button onClick={() => maintMut.mutate()}>
              <Wrench className="w-4 h-4 ml-1" />{t('lc.recordMaintenanceBtn')}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="p-2">{t('lc.machineLabel')}</th>
                  <th className="p-2">{t('lc.colTubeHours')}</th>
                  <th className="p-2">{t('lc.colLensHours')}</th>
                  <th className="p-2">{t('lc.colBladeMeters')}</th>
                </tr>
              </thead>
              <tbody>
                {(maintQ.data?.summary ?? []).map((r) => (
                  <tr key={r.machineId} className="border-b border-slate-100">
                    <td className="p-2">{r.machineName}</td>
                    <td className="p-2">{r.tubeHours}</td>
                    <td className="p-2">{r.lensHours}</td>
                    <td className="p-2">{r.bladeMeters}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title={t('lc.calibrationTitle')}>
          <div className="flex items-center gap-2 mb-3">
            <Button
              variant="secondary"
              onClick={async () => {
                try {
                  const res = await window.api.suggestLcCalibration(
                    (machinesQ.data ?? [])[0]?.id ?? 0,
                    (materialsQ.data ?? [])[0]?.id ?? 0,
                    'cut'
                  )
                  setCalResult(res)
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : String(err))
                }
              }}
            >
              <Sliders className="w-4 h-4 ml-1" />{t('lc.calcCalibrationBtn')}
            </Button>
            {calResult && (
              <Button
                onClick={async () => {
                  await window.api.approveLcCalibration(calResult.calibrationId)
                  setMsg(t('lc.msgCalibrationSaved'))
                  setCalResult(null)
                }}
              >
                {t('lc.managerOverrideApply')}
              </Button>
            )}
          </div>
          {calResult && (
            <div className="text-sm space-y-1 bg-surface-subtle p-3 rounded-lg border">
              <div>{t('lc.calSampleSize')} {calResult.sampleSize}</div>
              <div>{t('lc.calAvgMinutes')} {calResult.avgEstMinutes} | {t('lc.calActual')} {calResult.avgActualMinutes}</div>
              <div>{t('lc.calSuggestedSpeed')} {calResult.suggestedSpeedMmS} {t('lc.mmPerSec')}</div>
              <div>{t('lc.calDefectRate')} {calResult.actualDefectRatePct}%</div>
            </div>
          )}
        </Section>
      </div>
    </div>
  )
}
