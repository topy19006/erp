import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Network, RefreshCw, Save, ShieldCheck } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Card, Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/**
 * شاشة الشبكة (حل 29): محطة تانية على نفس قاعدة البيانات.
 *
 * الجهاز الرئيسي = server: بيفتح قاعدة البيانات زي العادة وبيسمع على الشبكة
 * المحلية. الأجهزة التانية = client: ما بتفتحش قاعدة بيانات، وكل أمر بيتبعت
 * للجهاز الرئيسي بنفس الصلاحيات. أي تغيير في الوضع أو المنفذ محتاج إعادة تشغيل.
 */

export function NetworkPage() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const queryClient = useQueryClient()

  const statusQuery = useQuery({
    queryKey: ['network-status'],
    queryFn: () => window.api.getNetworkStatus()
  })
  const status = statusQuery.data

  const [mode, setMode] = useState<'local' | 'server' | 'client'>('local')
  const [serverUrl, setServerUrl] = useState('')
  const [port, setPort] = useState('47825')
  const [host, setHost] = useState('0.0.0.0')
  const [token, setToken] = useState('')
  const [deviceName, setDeviceName] = useState('')

  useEffect(() => {
    if (!status) return
    setMode(status.config.mode)
    setServerUrl(status.config.serverUrl)
    setPort(String(status.config.port))
    setHost(status.config.host)
    setToken(status.config.token)
    setDeviceName(status.config.deviceName)
  }, [status])

  const saveMutation = useMutation({
    mutationFn: () =>
      window.api.saveNetworkConfig({
        mode,
        serverUrl,
        port: Number(port) || 47825,
        host,
        token,
        deviceName
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['network-status'] })
      pushToast(
        'success',
        res.restartRequired ? t('network.savedRestart') : t('network.saved')
      )
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const testMutation = useMutation({
    mutationFn: () => window.api.testNetworkConnection({ serverUrl, token }),
    onSuccess: (res) => {
      if (res.ok) pushToast('success', t('network.testOk', { version: res.version ?? '' }))
      else pushToast('error', res.error ?? t('network.testFailed'))
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="p-space-lg space-y-space-md">
      <PageHeader
        title={t('network.title')}
        subtitle={t('network.subtitle')}
        actions={
          <Badge tone={status?.config.mode === 'local' ? 'neutral' : 'info'}>
            {status?.config.mode === 'server'
              ? t('network.modeServer')
              : status?.config.mode === 'client'
                ? t('network.modeClient')
                : t('network.modeLocal')}
          </Badge>
        }
      />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('network.title')} />
      </div>

      {statusQuery.isLoading ? <Card>{t('app.loading')}</Card> : null}

      {status ? (
        <>
          <Section title={t('network.currentState')} icon={<Network size={16} />}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-space-sm text-sm">
              <div>
                <div className="text-xs text-text-subtle">{t('network.mode')}</div>
                <div className="font-semibold">
                  {status.config.mode === 'server'
                    ? t('network.modeServer')
                    : status.config.mode === 'client'
                      ? t('network.modeClient')
                      : t('network.modeLocal')}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-subtle">{t('network.port')}</div>
                <div className="font-semibold tabular-nums">{status.config.port}</div>
              </div>
              <div>
                <div className="text-xs text-text-subtle">{t('network.serverUrl')}</div>
                <div className="font-semibold">
                  {status.config.serverUrl || t('network.notSet')}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-subtle">{t('network.configPath')}</div>
                <div className="font-mono text-xs break-all" dir="ltr">{status.configPath}</div>
              </div>
            </div>
            {status.server ? (
              <div className="mt-space-sm text-xs text-text-muted">
                {t('network.serverStats', {
                  requests: status.server.requests,
                  sessions: status.server.activeSessions,
                  since: ''
                })}
                <span dir="ltr">{status.server.startedAt}</span>
              </div>
            ) : null}
            {status.server?.lastError ? (
              <div className="mt-space-xs text-xs text-danger">{status.server.lastError}</div>
            ) : null}
          </Section>

          <Section
            title={t('network.settings')}
            description={t('network.settingsHint')}
            icon={<ShieldCheck size={16} />}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-space-sm items-end">
              <Select
                label={t('network.mode')}
                value={mode}
                onChange={(e) => setMode(e.target.value as 'local' | 'server' | 'client')}
              >
                <option value="local">{t('network.modeLocal')}</option>
                <option value="server">{t('network.modeServer')}</option>
                <option value="client">{t('network.modeClient')}</option>
              </Select>
              <Input
                label={t('network.port')}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                inputMode="numeric"
              />
              <Input
                label={t('network.host')}
                value={host}
                onChange={(e) => setHost(e.target.value)}
              />
              <Input
                label={t('network.serverUrl')}
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="192.168.1.10:47825"
              />
              <Input
                label={t('network.token')}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                helperText={t('network.tokenHint')}
              />
              <Input
                label={t('network.deviceName')}
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-space-sm mt-space-sm">
              <Button
                loading={saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                <Save size={15} /> {t('network.save')}
              </Button>
              <Button
                variant="secondary"
                loading={testMutation.isPending}
                onClick={() => testMutation.mutate()}
              >
                <RefreshCw size={15} /> {t('network.test')}
              </Button>
            </div>
          </Section>

          <Section title={t('network.howItWorks')}>
            <ol className="list-decimal ps-5 space-y-1 text-sm">
              <li>{t('network.step1')}</li>
              <li>{t('network.step2')}</li>
              <li>{t('network.step3')}</li>
              <li>{t('network.step4')}</li>
            </ol>
            <p className="mt-space-sm text-xs text-text-muted">{t('network.limitations')}</p>
          </Section>
        </>
      ) : null}
    </div>
  )
}
