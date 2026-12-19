import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DatabaseZap, ShieldCheck } from 'lucide-react'
import type { UpdateResult, UserRole } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { StatusDot } from '@renderer/components/ui/System'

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

  const state: 'idle' | 'success' | 'error' =
    !result || result.error === 'canceled' ? 'idle' : result.success ? 'success' : 'error'

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader title={t('updater.title')} subtitle={t('updater.subtitle')} />

      <section className="sys-card p-[var(--card-p)] flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-container text-primary">
            <DatabaseZap size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-text">{t('updater.runTitle')}</h2>
              <StatusDot tone={state === 'success' ? 'success' : state === 'error' ? 'danger' : 'neutral'}>
                {state === 'success'
                  ? t('updater.stateDone')
                  : state === 'error'
                    ? t('updater.stateFailed')
                    : t('updater.stateIdle')}
              </StatusDot>
            </div>
            <p className="mt-1 text-[13px] leading-6 text-text-muted">{t('updater.hint')}</p>
          </div>
        </div>

        {role !== 'admin' ? (
          <div className="sys-notice sys-notice-warn">{t('updater.adminOnly')}</div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" loading={running} onClick={() => void handleRunUpdate()}>
              {running ? t('app.loading') : t('updater.runBtn')}
            </Button>
            <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
              <ShieldCheck size={14} className="text-primary" />
              {t('updater.backupNote')}
            </span>
          </div>
        )}

        {state === 'success' && (
          <div className="sys-notice sys-notice-success">
            {t('updater.success', {
              count: result?.appliedMigrations ?? 0,
              path: result?.backupPath ?? ''
            })}
          </div>
        )}
        {state === 'error' && (
          <div className="sys-notice sys-notice-danger">
            {t('updater.failed', { error: result?.error ?? 'Unknown' })}
          </div>
        )}
      </section>
    </div>
  )
}
