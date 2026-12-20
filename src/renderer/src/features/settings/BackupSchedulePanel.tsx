import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  CalendarClock,
  CheckCircle2,
  CloudUpload,
  FolderOpen,
  HardDrive,
  Network,
  Save,
  ShieldCheck
} from 'lucide-react'
import type { BackupDestinationKind, BackupScheduleInput } from '@shared/contracts'
import { formatDateTime } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Checkbox, Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { useToastStore } from '@renderer/components/ui/Toast'

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]

function toInput(dto: {
  enabled: boolean
  frequency: BackupScheduleInput['frequency']
  timeOfDay: string
  weekday: number
  retentionCount: number
  destinationKind: BackupDestinationKind
  destinationFolder: string
}): BackupScheduleInput {
  return {
    enabled: dto.enabled,
    frequency: dto.frequency,
    timeOfDay: dto.timeOfDay,
    weekday: dto.weekday,
    retentionCount: dto.retentionCount,
    destinationKind: dto.destinationKind,
    destinationFolder: dto.destinationFolder
  }
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—'
  const gb = bytes / (1024 * 1024 * 1024)
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

/**
 * لوحة النسخ الاحتياطي التلقائي: الجدول، عدد النسخ المحفوظة، ومكان النسخة.
 * النسخة نفسها بتتعمل في العملية الرئيسية بـ SQLite backup API.
 */
export function BackupSchedulePanel() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [draft, setDraft] = useState<BackupScheduleInput | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [driveFolders, setDriveFolders] = useState<string[] | null>(null)

  const scheduleQ = useQuery({
    queryKey: ['backup-schedule'],
    queryFn: () => window.api.getBackupSchedule(),
    refetchInterval: 60_000
  })

  const schedule = scheduleQ.data ?? null
  const value = draft ?? (schedule ? toInput(schedule) : null)

  function patch(changes: Partial<BackupScheduleInput>) {
    if (!value) return
    setDraft({ ...value, ...changes })
  }

  async function handlePick(kind: BackupDestinationKind) {
    try {
      const dto = await window.api.pickBackupDestination(kind)
      if (!dto) return
      setDraft(toInput(dto))
      pushToast('success', t('backupAuto.folderSaved', { path: dto.destinationFolder }))
      void qc.invalidateQueries({ queryKey: ['backup-schedule'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handleTest() {
    if (!value) return
    setTesting(true)
    try {
      const res = await window.api.testBackupDestination(value.destinationFolder)
      if (res.ok) {
        pushToast(
          'success',
          t('backupAuto.testOk', {
            path: res.folder,
            free: formatBytes(res.freeBytes)
          })
        )
      } else {
        pushToast('error', res.error ?? t('backupAuto.testFailed'))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setTesting(false)
    }
  }

  async function handleDetectDrive() {
    try {
      const folders = await window.api.detectGoogleDriveFolders()
      setDriveFolders(folders)
      if (folders.length === 0) pushToast('info', t('backupAuto.driveNone'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handleSave() {
    if (!value) return
    setSaving(true)
    try {
      await window.api.saveBackupSchedule(value)
      setDraft(null)
      pushToast('success', t('backupAuto.saved'))
      void qc.invalidateQueries({ queryKey: ['backup-schedule'] })
      void qc.invalidateQueries({ queryKey: ['backup-health'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  if (!value || !schedule) {
    return (
      <Section title={t('backupAuto.title')} description={t('backupAuto.hint')}>
        <p className="text-sm text-text-muted">
          {scheduleQ.isError ? t('common.loadError') : t('common.loading')}
        </p>
      </Section>
    )
  }

  const destinationOptions: Array<{
    kind: BackupDestinationKind
    label: string
    icon: ReactNode
  }> = [
    { kind: 'local', label: t('backupAuto.destLocal'), icon: <HardDrive size={15} /> },
    { kind: 'network', label: t('backupAuto.destNetwork'), icon: <Network size={15} /> },
    { kind: 'google_drive', label: t('backupAuto.destDrive'), icon: <CloudUpload size={15} /> }
  ]

  return (
    <Section
      title={t('backupAuto.title')}
      description={t('backupAuto.hint')}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={schedule.destinationReady ? 'success' : 'danger'}>
            {schedule.destinationReady ? t('backupAuto.ready') : t('backupAuto.notReady')}
          </StatusBadge>
          <Button size="sm" type="button" loading={saving} onClick={() => void handleSave()}>
            <Save size={14} />
            <span>{t('backupAuto.save')}</span>
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <Checkbox
            label={t('backupAuto.enabled')}
            checked={value.enabled}
            onChange={(checked) => patch({ enabled: checked })}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label={t('backupAuto.frequency')}
              value={value.frequency}
              onChange={(e) => patch({ frequency: e.target.value as BackupScheduleInput['frequency'] })}
            >
              <option value="hourly">{t('backupAuto.freqHourly')}</option>
              <option value="daily">{t('backupAuto.freqDaily')}</option>
              <option value="weekly">{t('backupAuto.freqWeekly')}</option>
            </Select>
            <Input
              label={t('backupAuto.timeOfDay')}
              type="time"
              value={value.timeOfDay}
              disabled={value.frequency === 'hourly'}
              onChange={(e) => patch({ timeOfDay: e.target.value || '23:00' })}
            />
          </div>

          {value.frequency === 'weekly' && (
            <Select
              label={t('backupAuto.weekday')}
              value={String(value.weekday)}
              onChange={(e) => patch({ weekday: Number(e.target.value) })}
            >
              {WEEKDAYS.map((day) => (
                <option key={day} value={day}>
                  {t(`backupAuto.weekdayName.${day}`)}
                </option>
              ))}
            </Select>
          )}

          <Input
            label={t('backupAuto.retention')}
            type="number"
            min={5}
            max={365}
            value={String(value.retentionCount)}
            hint={t('backupAuto.retentionHint')}
            onChange={(e) => patch({ retentionCount: Number(e.target.value) || 5 })}
          />
        </div>

        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-xs font-semibold text-text-muted">
              {t('backupAuto.destination')}
            </div>
            <div className="flex flex-wrap gap-2">
              {destinationOptions.map((option) => {
                const active = value.destinationKind === option.kind
                return (
                  <button
                    key={option.kind}
                    type="button"
                    onClick={() => patch({ destinationKind: option.kind })}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border-strong bg-surface text-text-muted hover:border-primary/50'
                    }`}
                  >
                    {option.icon}
                    <span>{option.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs">
            <div className="text-text-muted">{t('backupAuto.currentFolder')}</div>
            <div dir="ltr" className="mt-1 break-all font-bold text-text">
              {value.destinationFolder || t('backupAuto.notSet')}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() => void handlePick(value.destinationKind)}
              >
                <FolderOpen size={14} />
                <span>{t('backupAuto.pickFolder')}</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                type="button"
                loading={testing}
                onClick={() => void handleTest()}
              >
                <ShieldCheck size={14} />
                <span>{t('backupAuto.testPath')}</span>
              </Button>
              {value.destinationKind === 'google_drive' && (
                <Button size="sm" variant="outline" type="button" onClick={() => void handleDetectDrive()}>
                  <CloudUpload size={14} />
                  <span>{t('backupAuto.detectDrive')}</span>
                </Button>
              )}
            </div>
            {value.destinationKind === 'google_drive' && (
              <p className="mt-2 text-[11px] leading-5 text-text-muted">{t('backupAuto.driveHint')}</p>
            )}
            {driveFolders && driveFolders.length > 0 && (
              <div className="mt-2 space-y-1">
                <div className="text-[11px] text-text-muted">{t('backupAuto.driveFound')}</div>
                {driveFolders.map((folder) => (
                  <button
                    key={folder}
                    type="button"
                    dir="ltr"
                    onClick={() => patch({ destinationFolder: folder, destinationKind: 'google_drive' })}
                    className="block w-full truncate rounded border border-border bg-surface px-2 py-1 text-start text-[11px] text-text hover:border-primary"
                  >
                    {folder}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface-subtle p-3">
          <div className="text-text-muted">{t('backupAuto.nextRun')}</div>
          <div className="mt-1 flex items-center gap-1.5 font-bold">
            <CalendarClock size={14} className="text-primary" />
            {schedule.nextRunAt ? (
              <span dir="ltr">{formatDateTime(schedule.nextRunAt)}</span>
            ) : (
              <span>{t('backupAuto.never')}</span>
            )}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-subtle p-3">
          <div className="text-text-muted">{t('backupAuto.lastRun')}</div>
          <div className="mt-1 font-bold">
            {schedule.lastBackupAt ? (
              <span dir="ltr">{formatDateTime(schedule.lastBackupAt)}</span>
            ) : (
              t('backupAuto.never')
            )}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-subtle p-3">
          <div className="text-text-muted">{t('backupAuto.count')}</div>
          <div className="mt-1 flex items-center gap-1.5 font-bold">
            <CheckCircle2 size={14} className="text-emerald-600" />
            <span dir="ltr">
              {schedule.backupCount} / {schedule.retentionCount}
            </span>
          </div>
        </div>
      </div>
    </Section>
  )
}
