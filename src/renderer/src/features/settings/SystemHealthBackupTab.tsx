import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Database, Download, FolderOpen, KeyRound, Lock, ShieldCheck, ShieldOff, Wrench } from 'lucide-react'
import type { BackupLogDto } from '@shared/contracts'
import { formatDateTime } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { DataTable } from '@renderer/components/ui/DataTable'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { BackupSchedulePanel } from './BackupSchedulePanel'

export function SystemHealthBackupTab({
  backupFolderSetting,
  backupsData,
  backupsLoading,
  backupsError,
  onRefetchBackups,
  backupColumns,
  onPickFolder,
  onBackupNow
}: {
  backupFolderSetting: string
  backupsData: BackupLogDto[]
  backupsLoading: boolean
  backupsError: boolean
  onRefetchBackups: () => void
  backupColumns: ColumnDef<BackupLogDto, unknown>[]
  onPickFolder: () => void
  onBackupNow: () => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const healthQ = useQuery({
    queryKey: ['system-health'],
    queryFn: () => window.api.getSystemHealth()
  })

  const backupHealthQ = useQuery({
    queryKey: ['backup-health'],
    queryFn: () => window.api.getBackupHealth()
  })

  const integrityQ = useQuery({
    queryKey: ['integrity-checks'],
    queryFn: () => window.api.listIntegrityChecks()
  })

  async function handleExportExternal() {
    try {
      const res = await window.api.exportBackupTo()
      if (!res.canceled && res.filePath) {
        pushToast('success', t('settings.backupSavedTo', { path: res.filePath }))
        onRefetchBackups()
        void qc.invalidateQueries({ queryKey: ['system-health'] })
        void qc.invalidateQueries({ queryKey: ['backup-health'] })
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handleMaintenance() {
    try {
      const res = await window.api.runDatabaseMaintenance()
      pushToast(
        res.quickCheckOk ? 'success' : 'error',
        t('settings.maintenanceResult', { status: res.quickCheckOk ? t('settings.healthy') : t('settings.warning'), size: Math.round(res.afterSizeBytes / 1024) })
      )
      void qc.invalidateQueries({ queryKey: ['system-health'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handlePickSecondary() {
    try {
      const picked = await window.api.pickSecondaryBackupFolder()
      if (picked) {
        pushToast('success', t('ops.secondaryFolderSaved', { path: picked }))
        void qc.invalidateQueries({ queryKey: ['backup-health'] })
        void qc.invalidateQueries({ queryKey: ['settings'] })
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handleExportKey() {
    try {
      const res = await window.api.exportBackupKey()
      if (!res.canceled && res.filePath) {
        pushToast('success', t('ops.keyExported', { path: res.filePath }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handleIntegrityCheck() {
    try {
      const res = await window.api.runIntegrityCheck()
      pushToast(res.ok ? 'success' : 'error', t('ops.integrityResult', { result: res.ok ? t('settings.healthy') : res.message }))
      void qc.invalidateQueries({ queryKey: ['integrity-checks'] })
      void qc.invalidateQueries({ queryKey: ['system-health'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const h = healthQ.data
  const bh = backupHealthQ.data
  const integrity = integrityQ.data ?? []
  const lastIntegrity = integrity[0]

  return (
    <div className="space-y-4">
      <BackupSchedulePanel />
      {h && (
        <Section
          title={t('settings.healthTitle')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" type="button" onClick={() => void handleIntegrityCheck()}>
                <ShieldCheck size={14} />
                <span>{t('ops.runIntegrityCheck')}</span>
              </Button>
              <Button size="sm" variant="secondary" type="button" onClick={() => void handleMaintenance()}>
                <Wrench size={14} />
                <span>{t('settings.vacuumBtn')}</span>
              </Button>
            </div>
          }
        >
          {h.daysSinceLastBackup !== null && h.daysSinceLastBackup >= 3 && (
            <div className="mb-3 sys-notice sys-notice-warn">
              <AlertTriangle size={15} className="shrink-0 text-amber-600" />
              <span>{t('settings.backupOverdue', { days: h.daysSinceLastBackup })}</span>
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm mb-3">
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('settings.sqliteIntegrity')}</div>
              <div className="mt-1 flex items-center gap-1.5 font-bold">
                <ShieldCheck size={15} className={h.integrityOk ? 'text-emerald-600' : 'text-rose-600'} />
                <span>{h.integrityOk ? t('settings.integrityOkShort') : h.integrityMessage}</span>
              </div>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('settings.dbSize')}</div>
              <strong className="text-base">{(h.dbFileSizeBytes / (1024 * 1024)).toFixed(2)} MB</strong>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('settings.lastBackup')}</div>
              <strong className="text-xs">{h.lastBackupAt ? <span dir="ltr">{formatDateTime(h.lastBackupAt)}</span> : t('settings.none')}</strong>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('ops.lastIntegrityCheck')}</div>
              <strong className="text-xs">
                {lastIntegrity ? <span dir="ltr">{formatDateTime(lastIntegrity.checkedAt)}</span> : t('settings.none')}
              </strong>
              {lastIntegrity && (
                <div className="mt-1 text-[11px]">
                  <StatusBadge tone={lastIntegrity.ok ? 'success' : 'danger'}>
                    {lastIntegrity.ok ? t('settings.healthy') : lastIntegrity.message}
                  </StatusBadge>
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-text-muted">
            <StatusBadge tone="neutral">{t('settings.countUsers')} {h.counts.users}</StatusBadge>
            <StatusBadge tone="neutral">{t('settings.countEmployees')} {h.counts.employees}</StatusBadge>
            <StatusBadge tone="neutral">{t('settings.countCustomers')} {h.counts.customers}</StatusBadge>
            <StatusBadge tone="neutral">{t('settings.countOrders')} {h.counts.productionOrders}</StatusBadge>
          </div>
        </Section>
      )}

      {bh && (
        <Section
          title={t('ops.backupSafetyTitle')}
          description={t('ops.backupSafetyHint')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" type="button" onClick={() => void handlePickSecondary()}>
                <FolderOpen size={14} />
                <span>{t('ops.pickSecondaryFolder')}</span>
              </Button>
              <Button variant="outline" size="sm" type="button" onClick={() => void handleExportKey()}>
                <KeyRound size={14} />
                <span>{t('ops.exportKey')}</span>
              </Button>
            </div>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm mb-3">
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('ops.secondaryFolder')}</div>
              <div className="mt-1 text-xs font-bold break-all">
                {bh.secondaryConfigured ? bh.secondaryFolder : t('ops.secondaryNotSet')}
              </div>
              <div className="mt-1 text-[11px] text-text-muted">
                {t('ops.secondaryCopies', { count: bh.secondaryCopyCount })}
                {bh.lastSecondaryOk === false && (
                  <span className="text-rose-600"> — {t('ops.problems.secondary_failed')}</span>
                )}
              </div>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('ops.encryption')}</div>
              <div className="mt-1 flex items-center gap-1.5 font-bold text-xs">
                {bh.encryptionEnabled ? (
                  <>
                    <Lock size={14} className="text-emerald-600" />
                    <span>{t('ops.encryptionOn')}</span>
                  </>
                ) : (
                  <>
                    <ShieldOff size={14} className="text-amber-600" />
                    <span>{t('ops.encryptionOff')}</span>
                  </>
                )}
              </div>
              <div className="mt-1 text-[11px] text-text-muted">
                {bh.encryptionKeyExists ? t('ops.keyPresent') : t('ops.keyMissing')}
              </div>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">{t('ops.backupAge')}</div>
              <div className="mt-1 text-xs font-bold">
                {bh.lastBackupAgeHours === null
                  ? t('settings.none')
                  : t('ops.hoursAgo', { hours: bh.lastBackupAgeHours })}
              </div>
              <div className="mt-1 text-[11px] text-text-muted">
                {t('ops.alertAfterDays', { days: bh.alertDays })}
              </div>
            </div>
          </div>

          {bh.problems.length > 0 && (
            <ul className="space-y-1.5">
              {bh.problems.map((p) => (
                <li
                  key={p.code}
                  className={`flex items-start gap-2 text-xs rounded-lg border px-3 py-2 ${
                    p.severity === 'danger'
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : p.severity === 'warning'
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-border bg-surface-subtle text-text-muted'
                  }`}
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{t(`ops.problems.${p.code}`, { days: p.value ?? 0 })}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section
        title={t('settings.backupSectionTitle')}
        hint={
          <>
            {t('settings.backupFolderLabel')}:{' '}
            <span dir="ltr" className="text-text-muted">
              {backupFolderSetting || 'AppData/backups'}
            </span>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={onPickFolder}>
              <FolderOpen size={14} />
              <span>{t('settings.pickFolderBtn')}</span>
            </Button>
            <Button variant="outline" size="sm" type="button" onClick={() => void handleExportExternal()}>
              <Download size={14} />
              <span>{t('settings.exportToPath')}</span>
            </Button>
            <Button size="sm" type="button" onClick={onBackupNow}>
              <Database size={14} />
              <span>{t('settings.backupNowBtn')}</span>
            </Button>
          </div>
        }
      >
        <DataTable
          data={backupsData}
          columns={backupColumns}
          hideSearch
          loading={backupsLoading}
          error={backupsError ? t('common.loadError') : null}
          onRetry={onRefetchBackups}
        />
      </Section>
    </div>
  )
}
