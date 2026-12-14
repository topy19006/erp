import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Database, Download, FolderOpen, ShieldCheck, Wrench } from 'lucide-react'
import type { BackupLogDto } from '@shared/contracts'
import { formatDateTime } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { DataTable } from '@renderer/components/ui/DataTable'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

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

  async function handleExportExternal() {
    try {
      const res = await window.api.exportBackupTo()
      if (!res.canceled && res.filePath) {
        pushToast('success', `تم حفظ النسخة الاحتياطية في: ${res.filePath}`)
        onRefetchBackups()
        void qc.invalidateQueries({ queryKey: ['system-health'] })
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
        `صيانة القاعدة: ${res.quickCheckOk ? 'سليمة' : 'تحذير'} | الحجم: ${Math.round(res.afterSizeBytes / 1024)} KB`
      )
      void qc.invalidateQueries({ queryKey: ['system-health'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const h = healthQ.data

  return (
    <div className="space-y-4">
      {h && (
        <Section
          title="صحة قاعدة البيانات والنظام"
          actions={
            <Button size="sm" variant="secondary" type="button" onClick={() => void handleMaintenance()}>
              <Wrench size={14} />
              <span>تحسين وضغط القاعدة (VACUUM)</span>
            </Button>
          }
        >
          {h.daysSinceLastBackup !== null && h.daysSinceLastBackup >= 3 && (
            <div className="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0 text-amber-600" />
              <span>تنبيه: مر {h.daysSinceLastBackup} يوم على آخر نسخة احتياطية؛ يُنصح بأخذ نسخة احتياطية الآن.</span>
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm mb-3">
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">سلامة SQLite</div>
              <div className="mt-1 flex items-center gap-1.5 font-bold">
                <ShieldCheck size={15} className={h.integrityOk ? 'text-emerald-600' : 'text-rose-600'} />
                <span>{h.integrityOk ? 'سليمة (OK)' : h.integrityMessage}</span>
              </div>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">حجم قاعدة البيانات</div>
              <strong className="text-base">{(h.dbFileSizeBytes / (1024 * 1024)).toFixed(2)} MB</strong>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">آخر نسخة احتياطية</div>
              <strong className="text-xs">{h.lastBackupAt ? formatDateTime(h.lastBackupAt) : 'لا توجد'}</strong>
            </div>
            <div className="p-3 bg-surface-subtle border border-border rounded-lg">
              <div className="text-xs text-text-muted">قيود اليومية / التدقيق</div>
              <strong className="text-base">
                {h.counts.journalEntries} / {h.counts.auditLogs}
              </strong>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-text-muted">
            <StatusBadge tone="neutral">المستخدمون: {h.counts.users}</StatusBadge>
            <StatusBadge tone="neutral">الموظفون: {h.counts.employees}</StatusBadge>
            <StatusBadge tone="neutral">العملاء: {h.counts.customers}</StatusBadge>
            <StatusBadge tone="neutral">أوامر الإنتاج: {h.counts.productionOrders}</StatusBadge>
          </div>
        </Section>
      )}

      <Section
        title={t('settings.backupSectionTitle')}
        description={`${t('settings.backupFolderLabel')}: ${backupFolderSetting || 'AppData/backups'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={onPickFolder}>
              <FolderOpen size={14} />
              <span>{t('settings.pickFolderBtn')}</span>
            </Button>
            <Button variant="outline" size="sm" type="button" onClick={() => void handleExportExternal()}>
              <Download size={14} />
              <span>تصدير لمسار خارجي</span>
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
