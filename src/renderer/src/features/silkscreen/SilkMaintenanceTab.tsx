import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

const MACHINE_TYPES = ['squeegee', 'press', 'flash_dryer', 'other'] as const
type MachineType = (typeof MACHINE_TYPES)[number]

const MAINT_TYPES = ['clean', 'lubricate', 'blade_replace', 'screen_repair', 'heating_check', 'other'] as const
type MaintType = (typeof MAINT_TYPES)[number]

const MACHINE_LABEL_KEY: Record<MachineType, string> = {
  squeegee: 'silkscreen.machineSqueegee',
  press: 'silkscreen.machinePress',
  flash_dryer: 'silkscreen.machineFlashDryer',
  other: 'silkscreen.machineOther'
}

const MAINT_LABEL_KEY: Record<MaintType, string> = {
  clean: 'silkscreen.maintClean',
  lubricate: 'silkscreen.maintLubricate',
  blade_replace: 'silkscreen.maintBladeReplace',
  screen_repair: 'silkscreen.maintScreenRepair',
  heating_check: 'silkscreen.maintHeatingCheck',
  other: 'silkscreen.maintOtherType'
}

/** سجل صيانة ماكينات السلك سكرين (حل 23) — الساقية والمكبس والفانوس. */
export function SilkMaintenanceTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const maintenanceQ = useQuery({
    queryKey: ['silk-maintenance'],
    queryFn: () => window.api.listSilkMaintenance()
  })

  const [machineType, setMachineType] = useState<MachineType>('press')
  const [machineName, setMachineName] = useState('')
  const [maintType, setMaintType] = useState<MaintType>('clean')
  const [maintDate, setMaintDate] = useState(localIsoDate())
  const [cost, setCost] = useState('')
  const [notes, setNotes] = useState('')

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.recordSilkMaintenance({
        machineType,
        machineName: machineName.trim() || undefined,
        maintType,
        maintDate,
        costEgp: Number(cost) || 0,
        notes: notes.trim() || undefined
      })
      pushToast('success', t('silkscreen.maintSaved'))
      setCost('')
      setNotes('')
      setMachineName('')
      await qc.invalidateQueries({ queryKey: ['silk-maintenance'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const status = maintenanceQ.data?.status ?? []
  const rows = maintenanceQ.data?.rows ?? []
  const costByMachine = maintenanceQ.data?.costByMachine ?? []
  const intervalPieces = status[0]?.intervalPiecesInt ?? 0

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.maintTitle')}>
        <p className="text-xs text-text-muted mb-3">{t('silkscreen.maintHint')}</p>

        <div className="overflow-x-auto text-xs mb-4">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('silkscreen.maintMachine')}</th>
                <th className="py-2 px-3">{t('silkscreen.maintLastDate')}</th>
                <th className="py-2 px-3">{t('silkscreen.maintPiecesSince')}</th>
                <th className="py-2 px-3">{t('silkscreen.maintInterval')}</th>
                <th className="py-2 px-3">{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {status.map((s) => (
                <tr key={s.machineType} className="border-b border-border/40">
                  <td className="py-2 px-3 font-semibold">{t(MACHINE_LABEL_KEY[s.machineType])}</td>
                  <td className="py-2 px-3 tabular-nums">{s.lastMaintDate ?? t('silkscreen.maintNone')}</td>
                  <td className="py-2 px-3 tabular-nums">{s.piecesSinceInt}</td>
                  <td className="py-2 px-3 tabular-nums">
                    {s.intervalPiecesInt > 0 ? s.intervalPiecesInt : '—'}
                  </td>
                  <td className="py-2 px-3">
                    <Badge tone={s.due ? 'warning' : 'success'}>
                      {s.due ? t('silkscreen.maintDue') : t('silkscreen.maintOk')}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {intervalPieces === 0 && (
          <p className="text-xs text-text-subtle mb-3">{t('silkscreen.maintNoIntervalHint')}</p>
        )}

        <form onSubmit={handleRecord} className="grid grid-cols-2 md:grid-cols-3 gap-3 items-end">
          <Select
            label={t('silkscreen.maintMachine')}
            value={machineType}
            onChange={(e) => setMachineType(e.target.value as MachineType)}
          >
            {MACHINE_TYPES.map((m) => (
              <option key={m} value={m}>
                {t(MACHINE_LABEL_KEY[m])}
              </option>
            ))}
          </Select>
          <Input
            label={t('common.name')}
            value={machineName}
            onChange={(e) => setMachineName(e.target.value)}
            placeholder={t(MACHINE_LABEL_KEY[machineType])}
          />
          <Select
            label={t('silkscreen.maintType')}
            value={maintType}
            onChange={(e) => setMaintType(e.target.value as MaintType)}
          >
            {MAINT_TYPES.map((m) => (
              <option key={m} value={m}>
                {t(MAINT_LABEL_KEY[m])}
              </option>
            ))}
          </Select>
          <Input
            label={t('silkscreen.maintDate')}
            type="date"
            value={maintDate}
            onChange={(e) => setMaintDate(e.target.value)}
          />
          <Input
            label={t('silkscreen.maintCost')}
            type="number"
            min="0"
            step="0.01"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
          <Input
            label={t('silkscreen.maintNotes')}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="col-span-full">
            <Button type="submit" size="sm">
              {t('silkscreen.maintRecordBtn')}
            </Button>
          </div>
        </form>
      </Section>

      {costByMachine.length > 0 && (
        <Section title={t('silkscreen.maintCostTotal')}>
          <div className="flex flex-wrap gap-4 text-xs">
            {costByMachine.map((c) => (
              <div key={c.machineType} className="flex flex-col">
                <span className="text-text-muted">{t(MACHINE_LABEL_KEY[c.machineType])}</span>
                <span className="font-bold tabular-nums">
                  {fromMoneyInt(c.costInt).toFixed(2)} ج · {c.entries} {t('silkscreen.maintEntries')}
                </span>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title={t('silkscreen.maintHistory')}>
        {rows.length === 0 ? (
          <p className="text-xs text-text-subtle">{t('silkscreen.maintNone')}</p>
        ) : (
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="py-2 px-3">{t('silkscreen.maintDate')}</th>
                  <th className="py-2 px-3">{t('silkscreen.maintMachine')}</th>
                  <th className="py-2 px-3">{t('silkscreen.maintType')}</th>
                  <th className="py-2 px-3">{t('silkscreen.maintPiecesSince')}</th>
                  <th className="py-2 px-3">{t('silkscreen.maintCost')}</th>
                  <th className="py-2 px-3">{t('silkscreen.maintNotes')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-border/40">
                    <td className="py-2 px-3 tabular-nums">{r.maintDate}</td>
                    <td className="py-2 px-3">
                      {r.machineName || t(MACHINE_LABEL_KEY[r.machineType])}
                    </td>
                    <td className="py-2 px-3">{t(MAINT_LABEL_KEY[r.maintType])}</td>
                    <td className="py-2 px-3 tabular-nums">{r.piecesSinceLastInt}</td>
                    <td className="py-2 px-3 tabular-nums">{fromMoneyInt(r.costInt).toFixed(2)}</td>
                    <td className="py-2 px-3 text-text-muted">{r.notes}</td>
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
