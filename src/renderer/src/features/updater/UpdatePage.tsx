import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UpdateResult, UserRole } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'

export function UpdatePage({ role }: { role: UserRole }) {
  const { t } = useTranslation()
  const [result, setResult] = useState<UpdateResult | null>(null)
  const [running, setRunning] = useState(false)

  async function handleRunUpdate() {
    setRunning(true)
    try {
      const res = await window.api.runOfflineUpdate()
      setResult(res)
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="max-w-2xl mx-auto bg-surface rounded-2xl border border-border shadow-md p-space-xl flex flex-col gap-space-md">
      <div>
        <h1 className="text-xl font-bold text-text">{t('updater.title')}</h1>
        <p className="text-sm text-text-muted">{t('updater.subtitle')}</p>
      </div>

      {role !== 'admin' ? (
        <div className="p-space-md rounded-lg bg-warning-container text-on-warning-container border border-warning/30 text-xs font-semibold">
          {t('updater.adminOnly')}
        </div>
      ) : (
        <div>
          <Button type="button" loading={running} onClick={() => void handleRunUpdate()}>
            {running ? t('app.loading') : t('updater.runBtn')}
          </Button>
        </div>
      )}

      {result && result.error !== 'canceled' && (
        <div
          className={
            result.success
              ? 'p-space-md rounded-lg bg-success-container text-on-success-container border border-success/30 text-xs font-semibold'
              : 'p-space-md rounded-lg bg-danger-container text-on-danger-container border border-danger/30 text-xs font-semibold'
          }
        >
          {result.success
            ? t('updater.success', { count: result.appliedMigrations, path: result.backupPath })
            : t('updater.failed', { error: result.error ?? 'Unknown' })}
        </div>
      )}
    </div>
  )
}
