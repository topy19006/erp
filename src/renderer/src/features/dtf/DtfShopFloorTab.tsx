import { useEffect, useState } from 'react'
import { ShiftInput, useEntryDefaults } from '@renderer/components/shared/MachineShiftFields'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { EmptyState } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

const SHEET_STATUS_LABEL: Record<string, string> = {
  planned: 'مخطط',
  printed: 'مطبوع',
  cured: 'مُجفَّف',
  cut_pressed: 'مقصوص ومكبوس',
  done: 'منتهي'
}

/** أوضاع الجودة بالعربي بدل قيمة إنجليزي خام في جدول الكفاءة. */
const QUALITY_MODE_LABEL: Record<string, string> = {
  draft: 'سريع',
  normal: 'عادي',
  high: 'عالي'
}

export function DtfShopFloorTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const sheetsQ = useQuery({ queryKey: ['dtf-sheets'], queryFn: () => window.api.listDtfSheets() })
  const employeesQ = useQuery({ queryKey: ['employees'], queryFn: () => window.api.listEmployees() })
  const printersQ = useQuery({ queryKey: ['dtf-printers'], queryFn: () => window.api.listDtfPrinters() })
  const maintQ = useQuery({ queryKey: ['dtf-maint'], queryFn: () => window.api.listDtfMaintenance() })

  const [sheetId, setSheetId] = useState<number>(0)
  const [employeeId, setEmployeeId] = useState<number>(1)
  const [shiftName, setShiftName] = useState('')
  const [metersPrinted, setMetersPrinted] = useState('2.5')
  const [metersSpoiled, setMetersSpoiled] = useState('0.1')
  const [cmykMl, setCmykMl] = useState('15')
  const [whiteMl, setWhiteMl] = useState('22')
  const [powderOutG, setPowderOutG] = useState('40')
  const [powderRetG, setPowderRetG] = useState('5')
  const [curingMin, setCuringMin] = useState('12')

  const [maintType, setMaintType] = useState<'head_clean' | 'head_replace' | 'white_ink_maint'>('head_clean')
  const [maintCost, setMaintCost] = useState('150')

  // وردية افتراضية من وقت التسجيل.
  const entryDefaults = useEntryDefaults('dtf', employeeId)
  useEffect(() => {
    const d = entryDefaults.data
    if (!d) return
    setShiftName((prev) => prev || d.shiftName)
  }, [entryDefaults.data])

  useEffect(() => {
    if (!sheetId && (sheetsQ.data?.length ?? 0) > 0) setSheetId(sheetsQ.data![0]!.id)
  }, [sheetsQ.data, sheetId])

  useEffect(() => {
    if ((employeesQ.data?.length ?? 0) > 0) setEmployeeId(employeesQ.data![0]!.id)
  }, [employeesQ.data])

  const today = localIsoDate()

  const handleLog = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sheetId) return
    try {
      await window.api.recordDtfSheetLog({
        sheetId,
        workDate: today,
        shiftName: shiftName || undefined,
        employeeId,
        startTime: '09:00',
        endTime: '09:30',
        metersPrinted: Number(metersPrinted),
        metersSpoiled: Number(metersSpoiled),
        spoilReason: '',
        cmykInkMl: Number(cmykMl),
        whiteInkMl: Number(whiteMl),
        powderOutG: Number(powderOutG),
        powderReturnedG: Number(powderRetG),
        curingMinutes: Number(curingMin),
        pressedGoodQty: 0,
        pressedDefectQty: 0,
        spoiledOwnGarments: 0,
        spoiledCustGarments: 0
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['dtf-sheets'] })
      await qc.invalidateQueries({ queryKey: ['dtf-orders-v2'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleMaint = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.recordDtfMaintenance({
        printerId: printersQ.data?.[0]?.id ?? 1,
        maintType,
        maintDate: today,
        cost: Number(maintCost),
        metersSinceLast: 100,
        notes: ''
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['dtf-maint'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('dtf.tabShopFloor')}>
        {(sheetsQ.data ?? []).length === 0 ? (
          <EmptyState title={t('common.noData')} />
        ) : (
          <form onSubmit={handleLog} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
            <Select label={t('dtf.sheetLabel')} value={sheetId} onChange={(e) => setSheetId(Number(e.target.value))}>
              {(sheetsQ.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.sheetNumber} ({SHEET_STATUS_LABEL[s.status] ?? s.status})</option>
              ))}
            </Select>
            <Select label={t('sewing.workerLabel')} value={employeeId} onChange={(e) => setEmployeeId(Number(e.target.value))}>
              {(employeesQ.data ?? []).map((emp) => <option key={emp.id} value={emp.id}>{emp.fullName}</option>)}
            </Select>
            <ShiftInput
              department="dtf"
              employeeId={employeeId}
              value={shiftName}
              onChange={setShiftName}
              listKey="dtf"
            />
            <Input label={t('dtf.metersPrinted')} type="number" step="0.1" value={metersPrinted} onChange={(e) => setMetersPrinted(e.target.value)} />
            <Input label={t('dtf.metersSpoiled')} type="number" step="0.1" value={metersSpoiled} onChange={(e) => setMetersSpoiled(e.target.value)} />
            <Input label={t('dtf.cmykMlShort')} type="number" value={cmykMl} onChange={(e) => setCmykMl(e.target.value)} />
            <Input label={t('dtf.whiteMlShort')} type="number" value={whiteMl} onChange={(e) => setWhiteMl(e.target.value)} />
            <Input label={t('dtf.powderOut')} type="number" value={powderOutG} onChange={(e) => setPowderOutG(e.target.value)} />
            <Input label={t('dtf.powderReturned')} type="number" value={powderRetG} onChange={(e) => setPowderRetG(e.target.value)} />
            <Input label={t('dtf.curingMinutes')} type="number" value={curingMin} onChange={(e) => setCuringMin(e.target.value)} />
            <Button type="submit" size="sm">{t('common.save')}</Button>
          </form>
        )}
      </Section>

      <Section title={t('dtf.maintTitle')}>
        <form onSubmit={handleMaint} className="grid grid-cols-3 gap-3 items-end mb-4">
          <Select label={t('dtf.maintenanceType')} value={maintType} onChange={(e) => setMaintType(e.target.value as 'head_clean' | 'head_replace' | 'white_ink_maint')}>
            <option value="head_clean">{t('dtf.maintHeadClean')}</option>
            <option value="head_replace">{t('dtf.maintHeadReplace')}</option>
            <option value="white_ink_maint">{t('dtf.maintWhiteInk')}</option>
          </Select>
          <Input label={t('dtf.costEgp')} type="number" value={maintCost} onChange={(e) => setMaintCost(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </form>
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('dtf.colPrinter')}</th>
                <th className="py-2 px-3">{t('dtf.colType')}</th>
                <th className="py-2 px-3">{t('common.date')}</th>
                <th className="py-2 px-3">{t('dtf.colCost')}</th>
              </tr>
            </thead>
            <tbody>
              {(maintQ.data ?? []).map((m) => (
                <tr key={m.id} className="border-b border-border/40">
                  <td className="py-2 px-3">{m.printerName}</td>
                  <td className="py-2 px-3">{m.maintType}</td>
                  <td className="py-2 px-3 tabular-nums">{m.maintDate}</td>
                  <td className="py-2 px-3 tabular-nums">{fromMoneyInt(m.costInt).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}

export function DtfCalibrationTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const q = useQuery({ queryKey: ['dtf-calib'], queryFn: () => window.api.getDtfCalibrationSuggestions() })

  return (
    <Section
      title={t('dtf.calibrationTitle')}
      actions={<ExportDatasetMenu title={t('dtf.calibrationTitle')} />}
    >
      {(q.data ?? []).length === 0 ? (
        <EmptyState title={t('common.noData')} />
      ) : (
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('dtf.colQuality')}</th>
                <th className="py-2 px-3">{t('dtf.cmykMl')}</th>
                <th className="py-2 px-3">{t('dtf.whiteMl')}</th>
                <th className="py-2 px-3">{t('dtf.powderG')}</th>
                <th className="py-2 px-3">{t('dtf.speedLabel')}</th>
                <th className="py-2 px-3">{t('dtf.colSample')}</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody>
              {(q.data ?? []).map((c) => (
                <tr key={c.qualityMode} className="border-b border-border/40">
                  <td className="py-2 px-3 font-semibold">{QUALITY_MODE_LABEL[c.qualityMode] ?? c.qualityMode}</td>
                  <td className="py-2 px-3 tabular-nums">{c.suggestedCmykMlPerM2}</td>
                  <td className="py-2 px-3 tabular-nums">{c.suggestedWhiteMlPerM2}</td>
                  <td className="py-2 px-3 tabular-nums">{c.suggestedPowderGPerM2}</td>
                  <td className="py-2 px-3 tabular-nums">{c.suggestedSpeedM2Hr}</td>
                  <td className="py-2 px-3 tabular-nums">{c.sampleSize}</td>
                  <td className="py-2 px-3">
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await window.api.applyDtfCalibration(c)
                          pushToast('success', t('common.saved'))
                          await qc.invalidateQueries({ queryKey: ['dtf-rates'] })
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
  )
}
