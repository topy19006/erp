import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { TimerOff } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'
import { arabicCount } from '@renderer/lib/plural'
import { SILK_STOP_REASONS, type SilkStopReason } from '@shared/silkOpsContracts'

/** وقت محلي بصيغة ISO للدقيقة (YYYY-MM-DDTHH:mm) — اللي بيستخدمه input datetime-local. */
function nowLocal(): string {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${localIsoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * حل 26: تسجيل توقف الماكينة وسببه — بداية ونهاية وسبب، ومجموع الدقايق لكل سبب.
 */
export function SilkDowntimePanel() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-${today.slice(5, 7)}-01`)
  const [toDate, setToDate] = useState(today)
  const [machineName, setMachineName] = useState('')
  const [reason, setReason] = useState<SilkStopReason>('breakdown')
  const [startedAt, setStartedAt] = useState(nowLocal())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const stopsQ = useQuery({
    queryKey: ['silk-stops', fromDate, toDate],
    queryFn: () => window.api.listSilkMachineStops({ fromDate, toDate })
  })
  const summaryQ = useQuery({
    queryKey: ['silk-downtime-summary', fromDate, toDate],
    queryFn: () => window.api.getSilkDowntimeSummary({ fromDate, toDate })
  })

  const stops = stopsQ.data ?? []
  const summary = summaryQ.data

  const reasonLabel = useMemo(
    () => (r: SilkStopReason): string => t(`silkDowntime.reasons.${r}`),
    [t]
  )

  const refresh = async (): Promise<void> => {
    await qc.invalidateQueries({ queryKey: ['silk-stops'] })
    await qc.invalidateQueries({ queryKey: ['silk-downtime-summary'] })
  }

  const start = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.api.startSilkMachineStop({
        machineName,
        reason,
        startedAt: startedAt.length === 16 ? `${startedAt}:00` : startedAt,
        note
      })
      setNote('')
      pushToast('success', t('silkDowntime.started'))
      await refresh()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  const end = async (stopId: number): Promise<void> => {
    setBusy(true)
    try {
      const endedAt = nowLocal()
      await window.api.endSilkMachineStop({
        stopId,
        endedAt: endedAt.length === 16 ? `${endedAt}:00` : endedAt,
        note: ''
      })
      pushToast('success', t('silkDowntime.ended'))
      await refresh()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      icon={<TimerOff size={15} />}
      title={t('silkDowntime.title')}
      hint={t('silkDowntime.hint')}
      actions={
        summary ? (
          <Badge tone={summary.runningCount > 0 ? 'danger' : 'info'}>
            {`${t('silkDowntime.total')}: ${summary.totalMinutes} ${t('silkDowntime.minutes')}`}
          </Badge>
        ) : null
      }
    >
      <div className="flex flex-wrap items-end gap-2 mb-4">
        <Input
          label={t('silkDowntime.from')}
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
        />
        <Input
          label={t('silkDowntime.to')}
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-end gap-2 mb-4">
        <Input
          label={t('silkDowntime.machine')}
          value={machineName}
          onChange={(e) => setMachineName(e.target.value)}
          placeholder={t('silkDowntime.machinePlaceholder')}
        />
        <Select
          label={t('silkDowntime.reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value as SilkStopReason)}
        >
          {SILK_STOP_REASONS.map((r) => (
            <option key={r} value={r}>
              {reasonLabel(r)}
            </option>
          ))}
        </Select>
        <Input
          label={t('silkDowntime.startedAt')}
          type="datetime-local"
          value={startedAt}
          onChange={(e) => setStartedAt(e.target.value)}
        />
        <Input
          label={t('silkDowntime.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button size="sm" type="button" onClick={() => void start()} disabled={busy}>
          {t('silkDowntime.startBtn')}
        </Button>
      </div>

      {summary && summary.byReason.length > 0 && (
        <div className="flex flex-wrap gap-3 mb-4 text-xs">
          {summary.byReason.map((r) => (
            <div key={r.reason} className="px-2 py-1 rounded-lg bg-surface-muted">
              <span className="text-text-muted">{reasonLabel(r.reason)}: </span>
              <strong className="tabular-nums">{r.minutes}</strong>{' '}
              {t('silkDowntime.minutes')}
              <span className="text-text-subtle"> ({r.stops})</span>
            </div>
          ))}
        </div>
      )}

      {stops.length === 0 ? (
        <p className="text-xs text-text-subtle">{t('silkDowntime.empty')}</p>
      ) : (
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('silkDowntime.machine')}</th>
                <th className="py-2 px-3">{t('silkDowntime.reason')}</th>
                <th className="py-2 px-3">{t('silkDowntime.startedAt')}</th>
                <th className="py-2 px-3">{t('silkDowntime.endedAt')}</th>
                <th className="py-2 px-3">{t('silkDowntime.minutes')}</th>
                <th className="py-2 px-3">{t('silkDowntime.note')}</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody>
              {stops.map((s) => (
                <tr key={s.id} className="border-b border-border/40">
                  <td className="py-2 px-3">{s.machineName || '—'}</td>
                  <td className="py-2 px-3">{reasonLabel(s.reason)}</td>
                  <td className="py-2 px-3 tabular-nums" dir="ltr">
                    {s.startedAt.replace('T', ' ').slice(0, 16)}
                  </td>
                  <td className="py-2 px-3 tabular-nums" dir="ltr">
                    {s.endedAt ? s.endedAt.replace('T', ' ').slice(0, 16) : '—'}
                  </td>
                  <td className="py-2 px-3 tabular-nums font-bold">
                    {s.running ? t('silkDowntime.running') : s.minutes}
                  </td>
                  <td className="py-2 px-3 text-text-muted">{s.note || '—'}</td>
                  <td className="py-2 px-3">
                    {s.running && (
                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        onClick={() => void end(s.id)}
                        disabled={busy}
                      >
                        {t('silkDowntime.endBtn')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-text-subtle">
            {`${stops.length} ${arabicCount(stops.length, {
              one: 'توقف',
              two: 'توقفين',
              few: 'توقفات',
              many: 'توقف'
            })}`}
          </p>
        </div>
      )}
    </Section>
  )
}
