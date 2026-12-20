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

/**
 * شاشة الشبكة (حل 26): محطة تانية على نفس قاعدة البيانات.
 *
 * الجهاز الرئيسي = server: بيفتح قاعدة البيانات زي العادة وبيسمع على الشبكة
 * المحلية. الأجهزة التانية = client: ما بتفتحش قاعدة بيانات، وكل أمر بيتبعت
 * للجهاز الرئيسي بنفس الصلاحيات. أي تغيير في الوضع أو المنفذ محتاج إعادة تشغيل.
 *
 * الشاشة دي بتقرأ إعدادات الجهاز نفسه (أمر محلي) عشان تشتغل صح على العميل
 * كمان — العميل بيشوف عنوانه وسر اتصاله وحالة اتصاله، مش إعدادات السيرفر.
 */
export function NetworkPage() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const queryClient = useQueryClient()

  const setupQuery = useQuery({
    queryKey: ['network-setup'],
    queryFn: () => window.api.getNetworkSetupState()
  })
  const setup = setupQuery.data

  const connectionQuery = useQuery({
    queryKey: ['network-connection'],
    queryFn: () => window.api.getNetworkConnectionStatus()
  })
  const connection = connectionQuery.data ?? null

  // إحصائيات السيرفر: على الجهاز الرئيسي بس، وبالصلاحية (admin/manager).
  const serverStatusQuery = useQuery({
    queryKey: ['network-status'],
    queryFn: () => window.api.getNetworkStatus(),
    enabled: setup?.mode === 'server'
  })

  const [mode, setMode] = useState<'local' | 'server' | 'client'>('local')
  const [serverUrl, setServerUrl] = useState('')
  const [port, setPort] = useState('47825')
  const [host, setHost] = useState('0.0.0.0')
  const [token, setToken] = useState('')
  const [deviceName, setDeviceName] = useState('')

  useEffect(() => {
    if (!setup) return
    setMode(setup.mode)
    setServerUrl(setup.serverUrl)
    setPort(String(setup.port))
    setHost(setup.host)
    setToken(setup.token)
    setDeviceName(setup.deviceName)
  }, [setup])

  const saveMutation = useMutation({
    mutationFn: () =>
      window.api.saveNetworkSetup({
        mode,
        serverUrl,
        token,
        port: Number(port) || 47825,
        host,
        deviceName
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['network-setup'] })
      pushToast(
        'success',
        res.restartRequired ? t('network.savedRestart') : t('network.saved')
      )
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const testMutation = useMutation({
    mutationFn: () => window.api.testNetworkSetup({ serverUrl, token }),
    onSuccess: (res) => {
      if (res.ok) pushToast('success', t('network.testOk', { version: res.version ?? '' }))
      else pushToast('error', res.error ?? t('network.testFailed'))
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const retryMutation = useMutation({
    mutationFn: () => window.api.retryNetworkConnection(),
    onSuccess: (next) => {
      void queryClient.invalidateQueries({ queryKey: ['network-connection'] })
      if (next?.state === 'online') pushToast('success', t('netSetup.stateOnline'))
    }
  })

  const modeLabel =
    mode === 'server'
      ? t('network.modeServer')
      : mode === 'client'
        ? t('network.modeClient')
        : t('network.modeLocal')

  const connectionLabel = connection
    ? connection.state === 'online'
      ? t('netSetup.stateOnline')
      : connection.state === 'offline'
        ? t('netSetup.stateOffline')
        : connection.state === 'session-expired'
          ? t('netSetup.stateSessionExpired')
          : t('netSetup.stateConnecting')
    : t('network.notSet')

  return (
    <div className="p-space-lg space-y-space-md">
      <PageHeader
        title={t('network.title')}
        subtitle={t('network.subtitle')}
        actions={<Badge tone={mode === 'local' ? 'neutral' : 'info'}>{modeLabel}</Badge>}
      />

      {setupQuery.isLoading ? <Card>{t('app.loading')}</Card> : null}

      {setup ? (
        <>
          <Section title={t('network.currentState')} icon={<Network size={16} />}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-space-sm text-sm">
              <div>
                <div className="text-xs text-text-subtle">{t('network.mode')}</div>
                <div className="font-semibold">{modeLabel}</div>
              </div>
              <div>
                <div className="text-xs text-text-subtle">{t('network.port')}</div>
                <div className="font-semibold tabular-nums">{setup.port}</div>
              </div>
              <div>
                <div className="text-xs text-text-subtle">{t('network.serverUrl')}</div>
                <div className="font-semibold" dir="ltr">
                  {setup.mode === 'client' ? setup.serverUrl || t('network.notSet') : setup.serverAddress ?? t('network.notSet')}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-subtle">{t('netSetup.connectionState')}</div>
                <div className="font-semibold">{connectionLabel}</div>
              </div>
            </div>

            {setup.mode === 'client' ? (
              <div className="mt-space-sm flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  loading={retryMutation.isPending}
                  onClick={() => retryMutation.mutate()}
                >
                  {t('netConn.retry')}
                </Button>
                {connection?.lastError ? (
                  <span className="text-xs text-danger">{connection.lastError}</span>
                ) : null}
              </div>
            ) : null}

            {setup.mode === 'server' ? (
              <div className="mt-space-sm flex flex-col gap-1 text-xs text-text-muted">
                <div className="text-text-subtle">{t('netSetup.addresses')}</div>
                {setup.addresses.length ? (
                  setup.addresses.map((address) => (
                    <span key={address} className="font-mono" dir="ltr">
                      {address}:{setup.port}
                    </span>
                  ))
                ) : (
                  <span className="font-mono" dir="ltr">
                    &lt;ip-address&gt;:{setup.port}
                  </span>
                )}
                <div className="text-text-subtle mt-1">{t('netSetup.token')}</div>
                <span className="font-mono break-all" dir="ltr">
                  {setup.token}
                </span>
              </div>
            ) : null}

            {serverStatusQuery.data?.server ? (
              <div className="mt-space-sm text-xs text-text-muted">
                {t('network.serverStats', {
                  requests: serverStatusQuery.data.server.requests,
                  sessions: serverStatusQuery.data.server.activeSessions,
                  since: ''
                })}
                <span dir="ltr">{serverStatusQuery.data.server.startedAt}</span>
              </div>
            ) : null}
            {serverStatusQuery.data?.server?.lastError ? (
              <div className="mt-space-xs text-xs text-danger">
                {serverStatusQuery.data.server.lastError}
              </div>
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
                dir="ltr"
              />
              <Input
                label={t('network.host')}
                value={host}
                onChange={(e) => setHost(e.target.value)}
                dir="ltr"
              />
              <Input
                label={t('network.serverUrl')}
                helperText={t('netSetup.serverAddressHint')}
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                dir="ltr"
                placeholder="192.168.1.10:47825"
              />
              <Input
                label={t('network.token')}
                helperText={t('network.tokenHint')}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                dir="ltr"
              />
              <Input
                label={t('network.deviceName')}
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </div>

            <div className="mt-space-md flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                loading={saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                <Save size={15} className="ml-1" />
                {t('network.save')}
              </Button>
              <Button
                variant="outline"
                loading={testMutation.isPending}
                onClick={() => testMutation.mutate()}
              >
                {t('network.test')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  void window.api.relaunchApp()
                }}
              >
                <RefreshCw size={15} className="ml-1" />
                {t('netSetup.restart')}
              </Button>
            </div>
          </Section>

          <Section title={t('network.howItWorks')}>
            <ol className="list-decimal pr-5 space-y-1 text-[13px] leading-relaxed text-text-muted">
              <li>{t('network.step1')}</li>
              <li>{t('network.step2')}</li>
              <li>{t('network.step3')}</li>
              <li>{t('network.step4')}</li>
            </ol>
            <p className="mt-space-sm text-[12.5px] leading-relaxed text-text-subtle">
              {t('network.limitations')}
            </p>
          </Section>
        </>
      ) : null}
    </div>
  )
}
