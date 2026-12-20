import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CalendarRange, Gauge, RefreshCw, Settings2 } from 'lucide-react'
import { Badge } from '@renderer/components/ui/Feedback'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import type { MachineScheduleDto } from '@main/modules/scheduling/gantt'
import type { ScheduleStageBar } from '@shared/machineSchedule'

const DAY_MS = 86_400_000

const STAGE_COLOR: Record<string, string> = {
  screen_prep: 'bg-violet-500/85',
  print: 'bg-emerald-600/85',
  cure: 'bg-amber-500/85',
  finish: 'bg-sky-600/85',
  dtf_print: 'bg-indigo-500/85',
  dtf_powder: 'bg-amber-500/85',
  dtf_press: 'bg-rose-500/85',
  lc_cut: 'bg-teal-600/85',
  lc_finish: 'bg-cyan-600/85',
  sew_cut: 'bg-teal-600/85',
  sew_sew: 'bg-blue-600/85',
  sew_finish: 'bg-sky-600/85',
  sew_pack: 'bg-slate-500/85'
}

/**
 * جدولة الآلات (Gantt): أوامر التشغيل على خط زمني لكل ماكينة/قسم.
 * الشاشة للعرض والتخطيط بس — مابتغيّرش أي تاريخ تسليم، والمدد تقديرية.
 */
export function MachineSchedulePage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [department, setDepartment] = useState('all')
  const [showRates, setShowRates] = useState(false)
  const [rates, setRates] = useState<Record<string, number>>({})
  const [setups, setSetups] = useState<Record<string, number>>({})
  const dragRef = useRef<{ orderId: number; stage: string; laneKey: string } | null>(null)

  const scheduleQ = useQuery({
    queryKey: ['machine-schedule', department],
    queryFn: () => window.api.getMachineSchedule({ department })
  })
  const schedule = scheduleQ.data

  const planMut = useMutation({
    mutationFn: (input: Parameters<typeof window.api.saveSchedulePlan>[0]) =>
      window.api.saveSchedulePlan(input),
    onSuccess: () => {
      pushToast('success', t('machineSchedule.saved'))
      void qc.invalidateQueries({ queryKey: ['machine-schedule'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const configMut = useMutation({
    mutationFn: (input: Parameters<typeof window.api.saveScheduleConfig>[0]) =>
      window.api.saveScheduleConfig(input),
    onSuccess: () => {
      pushToast('success', t('machineSchedule.ratesSaved'))
      setShowRates(false)
      void qc.invalidateQueries({ queryKey: ['machine-schedule'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const timeline = useMemo(() => {
    if (!schedule) return null
    const start = new Date(schedule.rangeStartIso)
    start.setHours(0, 0, 0, 0)
    const end = new Date(schedule.rangeEndIso)
    end.setHours(0, 0, 0, 0)
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1)
    return { startMs: start.getTime(), totalMs: days * DAY_MS, days }
  }, [schedule])

  function pct(iso: string): number {
    if (!timeline) return 0
    return ((Date.parse(iso) - timeline.startMs) / timeline.totalMs) * 100
  }

  function dayLabels(): Date[] {
    if (!timeline) return []
    return Array.from(
      { length: timeline.days },
      (_, index) => new Date(timeline.startMs + index * DAY_MS)
    )
  }

  function dropOn(target: ScheduleStageBar, lane: MachineScheduleDto['lanes'][number]) {
    const dragged = dragRef.current
    dragRef.current = null
    if (!dragged || dragged.stage !== target.stage) return
    if (dragged.orderId === target.orderId) return
    const ids = lane.bars
      .filter((bar) => bar.stage === target.stage)
      .sort((a, b) => a.seq - b.seq)
      .map((bar) => bar.orderId)
    const from = ids.indexOf(dragged.orderId)
    const to = ids.indexOf(target.orderId)
    if (from < 0 || to < 0) return
    const reordered = [...ids]
    reordered.splice(from, 1)
    reordered.splice(to, 0, dragged.orderId)
    planMut.mutate({
      entries: reordered.map((orderId, index) => ({
        productionOrderId: orderId,
        stage: target.stage,
        laneKey: lane.key,
        seq: index
      }))
    })
  }

  return (
    <div className="space-y-space-lg">
      <PageHeader
        title={t('machineSchedule.title')}
        subtitle={t('machineSchedule.hint')}
        breadcrumbs={[{ label: t('nav.machineSchedule') }]}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => void scheduleQ.refetch()}>
              <RefreshCw className="ml-1 h-3.5 w-3.5" />
              {t('machineSchedule.reload')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setShowRates((value) => !value)}>
              <Settings2 className="ml-1 h-3.5 w-3.5" />
              {t('machineSchedule.ratesTitle')}
            </Button>
          </div>
        }
      />

      <div className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
        {t('machineSchedule.planOnlyNotice')}
      </div>

      <Section
        title={t('machineSchedule.title')}
        hint={`${t('machineSchedule.orderCount', { count: schedule?.orderCount ?? 0 })} — ${t(
          'machineSchedule.dragHint'
        )}`}
        icon={<CalendarRange className="w-4 h-4" />}
        actions={
          <select
            className="rounded-md border border-border bg-surface px-2 py-1 text-[12px]"
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
          >
            <option value="all">{t('machineSchedule.allDepartments')}</option>
            {(schedule?.departments ?? []).map((dept) => (
              <option key={dept.key} value={dept.key}>
                {dept.label}
              </option>
            ))}
          </select>
        }
      >
        {scheduleQ.isLoading ? (
          <div className="text-[12px] text-text-muted">{t('app.loading')}</div>
        ) : !schedule || schedule.lanes.every((lane) => lane.bars.length === 0) ? (
          <div className="text-[12px] text-text-muted">
            <p>{t('machineSchedule.empty')}</p>
            <p className="mt-1 text-text-subtle">{t('machineSchedule.emptyHint')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <div className="mb-1 flex items-end gap-2">
                <div className="w-40 shrink-0 text-[11px] font-semibold text-text-muted">
                  {t('machineSchedule.lane')}
                </div>
                <div className="relative flex-1">
                  <div className="flex">
                    {dayLabels().map((day) => (
                      <div
                        key={day.toISOString()}
                        className="flex-1 border-r border-border/40 text-center text-[10px] text-text-subtle"
                      >
                        {day.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {schedule.lanes.map((lane) => (
                <div key={lane.key} className="mb-1 flex items-stretch gap-2">
                  <div className="w-40 shrink-0 rounded-md border border-border bg-surface-subtle px-2 py-1">
                    <div className="truncate text-[12px] font-semibold">{lane.label}</div>
                    <div className="text-[10px] text-text-muted">
                      {lane.bars.length > 0
                        ? t('machineSchedule.stageCount', { count: lane.bars.length })
                        : t('machineSchedule.busy')}
                    </div>
                  </div>
                  <div
                    className="relative h-14 flex-1 rounded-md border border-border bg-surface"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(to right, transparent 0, transparent calc(100%/7 - 1px), var(--border-color, #e5e7eb) calc(100%/7 - 1px), var(--border-color, #e5e7eb) calc(100%/7))'
                    }}
                  >
                    {lane.bars.map((bar) => {
                      const left = pct(bar.startIso)
                      const width = Math.max(1.5, pct(bar.endIso) - left)
                      return (
                        <div
                          key={`${bar.orderId}-${bar.stage}`}
                          draggable
                          onDragStart={() =>
                            (dragRef.current = {
                              orderId: bar.orderId,
                              stage: bar.stage,
                              laneKey: lane.key
                            })
                          }
                          onDragOver={(event) => event.preventDefault()}
                          onDrop={(event) => {
                            event.preventDefault()
                            dropOn(bar, lane)
                          }}
                          title={`${bar.orderNumber} — ${bar.stageLabel} · ${bar.minutes} ${t(
                            'machineSchedule.minutes'
                          )}${bar.late ? ` · ${t('machineSchedule.alertLate')}` : ''}`}
                          className={`absolute top-1.5 flex h-11 cursor-grab items-center overflow-hidden rounded px-1.5 text-[10px] font-semibold text-white ${
                            STAGE_COLOR[bar.stage] ?? 'bg-slate-500/85'
                          } ${bar.late ? 'ring-2 ring-red-600' : ''}`}
                          style={{ left: `${left}%`, width: `${width}%` }}
                        >
                          <span className="truncate">
                            {bar.orderNumber} · {bar.stageLabel}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Section>

      <Section
        title={t('machineSchedule.alerts')}
        icon={<AlertTriangle className="w-4 h-4" />}
        hint={
          schedule?.generatedAt
            ? t('machineSchedule.generatedAt', {
                time: new Date(schedule.generatedAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit'
                })
              })
            : undefined
        }
      >
        {!schedule || schedule.alerts.length === 0 ? (
          <div className="text-[12px] text-text-muted">{t('machineSchedule.noAlerts')}</div>
        ) : (
          <ul className="space-y-1 text-[12px]">
            {schedule.alerts.map((alert, index) => (
              <li
                key={`${alert.kind}-${alert.orderNumber}-${index}`}
                className="flex items-center gap-2"
              >
                <Badge
                  tone={
                    alert.kind === 'late' ? 'danger' : alert.kind === 'queue' ? 'warning' : 'info'
                  }
                >
                  {alert.kind === 'late'
                    ? t('machineSchedule.alertLate')
                    : alert.kind === 'queue'
                      ? t('machineSchedule.alertQueue')
                      : t('machineSchedule.alertOverlap')}
                </Badge>
                <span>{alert.message}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {showRates && schedule && (
        <Section
          title={t('machineSchedule.ratesTitle')}
          hint={t('machineSchedule.ratesHint')}
          icon={<Gauge className="w-4 h-4" />}
          actions={
            <Button
              size="sm"
              variant="secondary"
              disabled={configMut.isPending}
              onClick={() =>
                configMut.mutate({
                  piecesPerHour: rates,
                  setupMinutes: setups
                })
              }
            >
              {t('machineSchedule.saveRates')}
            </Button>
          }
        >
          <div className="grid gap-2 md:grid-cols-2">
            {schedule.departments.map((dept) => (
              <div key={dept.key} className="rounded-md border border-border p-2">
                <div className="mb-1 text-[12px] font-bold">{dept.label}</div>
                {dept.stages.map((stage) => (
                  <div key={stage.key} className="mb-1 flex items-center gap-2">
                    <span className="w-32 shrink-0 truncate text-[11px] text-text-muted">
                      {stage.label}
                    </span>
                    <Input
                      type="number"
                      label=""
                      value={String(
                        rates[stage.key] ?? schedule.config.piecesPerHour[stage.key] ?? ''
                      )}
                      placeholder={t('machineSchedule.piecesPerHour')}
                      onChange={(event) =>
                        setRates((prev) => ({ ...prev, [stage.key]: Number(event.target.value) }))
                      }
                    />
                    <Input
                      type="number"
                      label=""
                      value={String(
                        setups[stage.key] ?? schedule.config.setupMinutes[stage.key] ?? ''
                      )}
                      placeholder={t('machineSchedule.setupMinutes')}
                      onChange={(event) =>
                        setSetups((prev) => ({ ...prev, [stage.key]: Number(event.target.value) }))
                      }
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}
