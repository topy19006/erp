import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NetworkSetupResult, NetworkSetupState } from '@main/network/setup'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Card } from '@renderer/components/ui/Layout'
import { BrandLockup } from '@renderer/components/ui/Brand'

/**
 * شاشة أول تشغيل (حل 26): الجهاز ده رئيسي ولا عميل؟
 *
 * الإجابة بتتكتب في network.json على الجهاز ده بس، وبعد إعادة تشغيل واحدة
 * البرنامج بيفتح في الوضع الصح: الرئيسي بيفتح قاعدة البيانات وبيستمع على
 * الشبكة، والعميل بيتصل بيه ومش بيفتح أي قاعدة بيانات محلية.
 */

type Choice = 'server' | 'client' | 'local'

export function FirstRunSetup({
  state,
  onDone
}: {
  state: NetworkSetupState
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [choice, setChoice] = useState<Choice | null>(null)
  const [port, setPort] = useState(String(state.port))
  const [deviceName, setDeviceName] = useState(state.deviceName)
  const [serverUrl, setServerUrl] = useState(state.serverUrl)
  const [token, setToken] = useState(state.token)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [result, setResult] = useState<NetworkSetupResult | null>(null)
  const [copied, setCopied] = useState('')

  async function copy(text: string, tag: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(tag)
      setTimeout(() => setCopied(''), 1500)
    } catch {
      // النسخ مش متاح — المستخدم يقدر يقرأ القيمة ويكتبها بنفسه.
    }
  }

  async function save() {
    setError('')
    setBusy(true)
    try {
      const res = await window.api.saveNetworkSetup({
        mode: choice ?? 'local',
        serverUrl,
        token,
        port: Number(port) || state.port,
        host: '0.0.0.0',
        deviceName
      })
      setResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    setTestMsg(null)
    setBusy(true)
    try {
      const res = await window.api.testNetworkSetup({ serverUrl, token })
      setTestMsg(
        res.ok
          ? { ok: true, text: t('netSetup.testOk') }
          : { ok: false, text: res.error ?? t('netSetup.testFailed') }
      )
    } catch (err) {
      setTestMsg({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  function renderChoiceCard(kind: Choice, title: string, desc: string) {
    return (
      <button
        type="button"
        onClick={() => setChoice(kind)}
        className="text-right rounded-[var(--radius-card)] border border-border bg-surface p-space-md hover:border-primary hover:bg-surface-subtle transition-colors"
      >
        <div className="text-sm font-bold text-text">{title}</div>
        <div className="mt-1 text-[12.5px] leading-relaxed text-text-muted">{desc}</div>
      </button>
    )
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-space-lg" dir="rtl">
      <Card className="w-full max-w-2xl">
        <div className="flex flex-col items-start gap-space-md">
          <BrandLockup height={64} />
          <div>
            <h1 className="text-xl font-bold text-text">{t('netSetup.title')}</h1>
            <p className="mt-1 text-[13px] leading-relaxed text-text-muted">
              {t('netSetup.subtitle')}
            </p>
          </div>

          {result ? (
            <div className="w-full flex flex-col gap-space-sm">
              <div className="text-sm font-bold text-text">{t('netSetup.doneTitle')}</div>
              <p className="text-[13px] leading-relaxed text-text-muted">
                {result.config.mode === 'server'
                  ? t('netSetup.doneServer')
                  : result.config.mode === 'client'
                    ? t('netSetup.doneClient')
                    : t('netSetup.doneLocal')}
              </p>
              {result.config.mode === 'server' ? (
                <div className="rounded-[var(--radius-card)] border border-border bg-surface-subtle p-space-md flex flex-col gap-2">
                  <div className="text-xs text-text-subtle">{t('netSetup.addresses')}</div>
                  {(result.addresses.length ? result.addresses : ['<ip-address>']).map((address) => (
                    <div key={address} className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm" dir="ltr">
                        {address}:{result.config.port}
                      </span>
                      <Button size="sm" variant="outline" onClick={() => void copy(address, address)}>
                        {copied === address ? t('netSetup.copied') : t('netSetup.copy')}
                      </Button>
                    </div>
                  ))}
                  <div className="text-xs text-text-subtle mt-1">{t('netSetup.token')}</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs break-all" dir="ltr">
                      {result.config.token}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void copy(result.config.token, 'token')}
                    >
                      {copied === 'token' ? t('netSetup.copied') : t('netSetup.copy')}
                    </Button>
                  </div>
                </div>
              ) : null}
              <div className="flex justify-end pt-1">
                <Button variant="primary" onClick={onDone}>
                  {t('netSetup.start')}
                </Button>
              </div>
            </div>
          ) : choice === null ? (
            <div className="w-full grid grid-cols-1 md:grid-cols-3 gap-space-sm">
              {renderChoiceCard('server', t('netSetup.serverTitle'), t('netSetup.serverDesc'))}
              {renderChoiceCard('client', t('netSetup.clientTitle'), t('netSetup.clientDesc'))}
              {renderChoiceCard('local', t('netSetup.localTitle'), t('netSetup.localDesc'))}
            </div>
          ) : (
            <div className="w-full flex flex-col gap-space-sm">
              {choice === 'server' ? (
                <>
                  <Input
                    label={t('netSetup.port')}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    dir="ltr"
                  />
                  <Input
                    label={t('netSetup.deviceName')}
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                  />
                </>
              ) : null}
              {choice === 'client' ? (
                <>
                  <Input
                    label={t('netSetup.serverAddress')}
                    helperText={t('netSetup.serverAddressHint')}
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    dir="ltr"
                    placeholder="192.168.1.10:47825"
                  />
                  <Input
                    label={t('netSetup.token')}
                    helperText={t('netSetup.tokenHint')}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    dir="ltr"
                  />
                  {testMsg ? (
                    <div
                      className={`text-[12.5px] font-semibold ${testMsg.ok ? 'text-success' : 'text-danger'}`}
                    >
                      {testMsg.text}
                    </div>
                  ) : null}
                </>
              ) : null}

              {error ? <div className="text-[12.5px] font-semibold text-danger">{error}</div> : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button variant="ghost" onClick={() => setChoice(null)} disabled={busy}>
                  {t('netSetup.back')}
                </Button>
                <div className="flex items-center gap-2">
                  {choice === 'client' ? (
                    <Button variant="outline" onClick={() => void test()} disabled={busy}>
                      {t('netSetup.test')}
                    </Button>
                  ) : null}
                  <Button variant="primary" loading={busy} onClick={() => void save()}>
                    {t('netSetup.save')}
                  </Button>
                </div>
              </div>
              <p className="text-[11.5px] text-text-subtle">{t('netSetup.changeLater')}</p>
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
