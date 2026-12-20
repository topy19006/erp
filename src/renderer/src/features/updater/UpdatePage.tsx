import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  ArrowDownToLine,
  DatabaseZap,
  DownloadCloud,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TriangleAlert
} from 'lucide-react'
import type { UpdateResult, UserRole } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { Checkbox } from '@renderer/components/ui/FormControls'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Section } from '@renderer/components/ui/Layout'
import { StatusDot } from '@renderer/components/ui/System'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * شاشة التحديثات:
 *  ١. تحديث أونلاين من GitHub Releases (electron-updater) — بيسأل المستخدم وينزّل
 *     ويستبدل نفسه، مع التحقق من الـhash قبل التركيب.
 *  ٢. حزمة تحديث أوفلاين (.json) للترقيات المحلية من غير نت.
 */
export function UpdatePage({ role }: { role: UserRole }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [result, setResult] = useState<UpdateResult | null>(null)
  const [running, setRunning] = useState(false)
  const [busy, setBusy] = useState(false)

  const stateQ = useQuery({
    queryKey: ['update-state'],
    queryFn: () => window.api.getUpdateState(),
    // أثناء التنزيل بنتابع النسبة كل ثانيتين.
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'downloading' || status === 'checking' ? 2000 : 30_000
    }
  })

  const state = stateQ.data
  const isAdmin = role === 'admin'

  async function run(action: 'check' | 'download' | 'install') {
    setBusy(true)
    try {
      const next =
        action === 'check'
          ? await window.api.checkForUpdates()
          : action === 'download'
            ? await window.api.downloadUpdate()
            : await window.api.installUpdate()
      qc.setQueryData(['update-state'], next)
      if (action === 'check' && next.status === 'up-to-date') pushToast('success', t('autoUpdate.upToDate'))
      if (next.status === 'error' && next.error) pushToast('error', next.error)
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function toggleAutoCheck(autoCheck: boolean) {
    try {
      const next = await window.api.saveUpdatePrefs({ autoCheck })
      qc.setQueryData(['update-state'], next)
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  async function handleRunUpdate() {
    setRunning(true)
    try {
      const res = await window.api.runOfflineUpdate()
      setResult(res)
    } finally {
      setRunning(false)
    }
  }

  const offlineState: 'idle' | 'success' | 'error' =
    !result || result.error === 'canceled' ? 'idle' : result.success ? 'success' : 'error'

  const tone =
    state?.status === 'error'
      ? 'danger'
      : state?.status === 'downloaded' || state?.status === 'up-to-date'
        ? 'success'
        : 'neutral'

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader title={t('updater.title')} subtitle={t('updater.subtitle')} />

      <Section
        title={t('autoUpdate.title')}
        description={t('autoUpdate.hint')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={tone}>
              {state ? t(`autoUpdate.status.${state.status}`) : t('autoUpdate.status.idle')}
            </StatusBadge>
            {isAdmin && (
              <Button
                size="sm"
                variant="secondary"
                type="button"
                loading={busy}
                disabled={state?.status === 'unsupported'}
                onClick={() => void run('check')}
              >
                <RefreshCw size={14} />
                <span>{t('autoUpdate.checkBtn')}</span>
              </Button>
            )}
          </div>
        }
      >
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg border border-border bg-surface-subtle p-3">
            <div className="text-xs text-text-muted">{t('autoUpdate.currentVersion')}</div>
            <div dir="ltr" className="mt-1 font-bold">
              {state?.currentVersion || '—'}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-surface-subtle p-3">
            <div className="text-xs text-text-muted">{t('autoUpdate.availableVersion')}</div>
            <div dir="ltr" className="mt-1 font-bold">
              {state?.availableVersion || t('autoUpdate.none')}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-surface-subtle p-3">
            <div className="text-xs text-text-muted">{t('autoUpdate.lastChecked')}</div>
            <div dir="ltr" className="mt-1 text-xs font-bold">
              {state?.lastCheckedAt ? new Date(state.lastCheckedAt).toLocaleString('ar-EG') : t('autoUpdate.never')}
            </div>
          </div>
        </div>

        {state?.status === 'unsupported' && (
          <div className="mt-3 sys-notice sys-notice-warn">
            <TriangleAlert size={15} className="shrink-0 text-amber-600" />
            <span>
              {state.unsupportedReason === 'portable'
                ? t('autoUpdate.unsupportedPortable')
                : t('autoUpdate.unsupportedDev')}
            </span>
          </div>
        )}

        {state?.status === 'downloading' && (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-xs text-text-muted">
              <span>{t('autoUpdate.downloading')}</span>
              <span dir="ltr">{state.progressPct ?? 0}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${Math.min(100, Math.max(0, state.progressPct ?? 0))}%` }}
              />
            </div>
          </div>
        )}

        {state?.status === 'available' && isAdmin && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="button" loading={busy} onClick={() => void run('download')}>
              <DownloadCloud size={15} />
              <span>{t('autoUpdate.downloadBtn')}</span>
            </Button>
            <span className="text-xs text-text-muted">{t('autoUpdate.downloadNote')}</span>
          </div>
        )}

        {state?.status === 'downloaded' && (
          <div className="mt-3 flex flex-col gap-3">
            <div className="sys-notice sys-notice-success">
              <ShieldCheck size={15} className="shrink-0 text-emerald-600" />
              <span>
                {state.hashVerified
                  ? t('autoUpdate.downloadedVerified', { version: state.availableVersion ?? '' })
                  : t('autoUpdate.downloadedUnverified')}
              </span>
            </div>
            {isAdmin && (
              <Button type="button" onClick={() => void run('install')}>
                <RotateCcw size={15} />
                <span>{t('autoUpdate.installBtn')}</span>
              </Button>
            )}
          </div>
        )}

        {state?.status === 'error' && state.error && (
          <div className="mt-3 sys-notice sys-notice-danger">
            <TriangleAlert size={15} className="shrink-0" />
            <span>{state.error}</span>
          </div>
        )}

        {state?.releaseNotes && state.status === 'available' && (
          <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-surface-subtle p-3 text-xs text-text-muted">
            {state.releaseNotes}
          </pre>
        )}

        {isAdmin && (
          <div className="mt-4 border-t border-border pt-3">
            <Checkbox
              label={t('autoUpdate.autoCheck')}
              checked={state?.autoCheck ?? true}
              disabled={state?.status === 'unsupported'}
              onChange={(checked) => void toggleAutoCheck(checked)}
            />
            <p className="mt-1 text-[11px] leading-5 text-text-muted">{t('autoUpdate.autoCheckHint')}</p>
          </div>
        )}
      </Section>

      <Section
        title={t('updater.runTitle')}
        hint={t('updater.hint')}
        actions={
          <StatusDot
            tone={
              offlineState === 'success' ? 'success' : offlineState === 'error' ? 'danger' : 'neutral'
            }
          >
            {offlineState === 'success'
              ? t('updater.stateDone')
              : offlineState === 'error'
                ? t('updater.stateFailed')
                : t('updater.stateIdle')}
          </StatusDot>
        }
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-container text-primary">
            <DatabaseZap size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] leading-6 text-text-muted">{t('updater.hint')}</p>
          </div>
        </div>

        {!isAdmin ? (
          <div className="mt-3 sys-notice sys-notice-warn">{t('updater.adminOnly')}</div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="button" loading={running} onClick={() => void handleRunUpdate()}>
              <ArrowDownToLine size={15} />
              <span>{running ? t('app.loading') : t('updater.runBtn')}</span>
            </Button>
            <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
              <ShieldCheck size={14} className="text-primary" />
              {t('updater.backupNote')}
            </span>
          </div>
        )}

        {offlineState === 'success' && (
          <div className="mt-3 sys-notice sys-notice-success">
            {t('updater.success', {
              count: result?.appliedMigrations ?? 0,
              path: result?.backupPath ?? ''
            })}
          </div>
        )}
        {offlineState === 'error' && (
          <div className="mt-3 sys-notice sys-notice-danger">
            {t('updater.failed', { error: result?.error ?? 'Unknown' })}
          </div>
        )}
      </Section>
    </div>
  )
}
