import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LicenseActivationError, LicenseStatus } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { Input, Textarea } from '@renderer/components/ui/FormControls'

interface LicenseActivationPageProps {
  license: LicenseStatus
  onActivated: (status: LicenseStatus) => void
}

const ACTIVATION_ERROR_KEYS: Record<LicenseActivationError, string> = {
  invalid_code: 'license.errors.invalidCode',
  device_limit: 'license.errors.deviceLimit',
  fingerprint_mismatch: 'license.errors.fingerprintMismatch',
  suspended: 'license.errors.suspended',
  revoked: 'license.errors.revoked',
  expired: 'license.errors.expired',
  rate_limited: 'license.errors.rateLimited',
  network: 'license.errors.network',
  server_error: 'license.errors.serverError',
  not_configured: 'license.errors.notConfigured',
  malformed_response: 'license.errors.malformedResponse'
}

export function LicenseActivationPage({ license, onActivated }: LicenseActivationPageProps) {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [licenseJson, setLicenseJson] = useState('')
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    await navigator.clipboard.writeText(license.machineFingerprint)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  async function handlePickFile() {
    const res = await window.api.selectLicenseFile()
    if (res) onActivated(res)
  }

  async function handleActivateCode() {
    const value = code.trim()
    if (!value || busy) return
    setBusy(true)
    setCodeError(null)
    try {
      const result = await window.api.activateLicenseCode(value)
      if (result.ok && result.status) {
        setCode('')
        onActivated(result.status)
      } else {
        setCodeError(
          t(ACTIVATION_ERROR_KEYS[result.error ?? 'server_error'] ?? 'license.errors.serverError')
        )
      }
    } catch {
      setCodeError(t('license.errors.serverError'))
    } finally {
      setBusy(false)
    }
  }

  async function handleActivateFile() {
    if (!licenseJson.trim()) return
    const res = await window.api.activateLicense(licenseJson)
    onActivated(res)
  }

  return (
    <div className="max-w-2xl mx-auto sys-card shadow-md p-space-xl flex flex-col gap-space-md">
      <div>
        <h1 className="text-xl font-bold text-primary">{t('license.title')}</h1>
        <p className="text-sm text-text-muted">{t('license.subtitle')}</p>
      </div>

      <div
        className={
          license.allowed
            ? 'p-space-md rounded-lg bg-success-container text-on-success-container border border-success/30 text-xs font-semibold'
            : 'p-space-md rounded-lg bg-danger-container text-on-danger-container border border-danger/30 text-xs font-semibold'
        }
      >
        {t(license.messageKey)}
        {license.customerName && (
          <div className="mt-1 text-xs font-normal">
            {t('license.customerLabel')}: <strong>{license.customerName}</strong> |{' '}
            {t('license.expiresLabel')}: <strong className="tabular-nums">{license.expiresAt}</strong>
          </div>
        )}
      </div>

      <div className="p-space-md rounded-lg bg-surface-subtle border border-border flex flex-col gap-space-xs">
        <span className="text-xs font-semibold text-text-muted">{t('license.fingerprintLabel')}</span>
        <div className="flex items-center gap-space-sm">
          <code className="flex-1 bg-surface px-space-md py-2 rounded border border-border font-mono text-sm tabular-nums text-left text-text" dir="ltr">
            {license.machineFingerprint}
          </code>
          <Button type="button" onClick={() => void handleCopy()}>
            {copied ? t('license.copied') : t('license.copyFingerprint')}
          </Button>
        </div>
      </div>

      <div className="p-space-md rounded-lg border border-primary/30 bg-primary/5 flex flex-col gap-space-sm">
        <div>
          <h2 className="text-sm font-bold text-primary">{t('license.codeTitle')}</h2>
          <p className="text-xs text-text-muted mt-1">{t('license.codeHint')}</p>
        </div>
        <Input
          dir="ltr"
          className="font-mono text-sm uppercase"
          placeholder="ALLAM-XXXX-XXXX-XXXX"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleActivateCode()
          }}
        />
        {codeError && <p className="text-xs font-semibold text-danger">{codeError}</p>}
        <div>
          <Button type="button" disabled={busy} onClick={() => void handleActivateCode()}>
            {busy ? t('license.activating') : t('license.activateCodeBtn')}
          </Button>
        </div>
      </div>

      <details className="p-space-md rounded-lg bg-surface-subtle border border-border">
        <summary className="text-xs font-semibold text-text-muted cursor-pointer">
          {t('license.offlineOptions')}
        </summary>
        <div className="flex flex-col gap-space-sm mt-space-sm">
          <div className="flex items-center gap-space-sm">
            <Button variant="secondary" type="button" onClick={() => void handlePickFile()}>
              {t('license.selectFile')}
            </Button>
          </div>
          <Textarea
            label={t('license.pasteLabel')}
            rows={5}
            dir="ltr"
            value={licenseJson}
            onChange={(e) => setLicenseJson(e.target.value)}
            className="font-mono text-xs"
          />
          <div>
            <Button variant="secondary" type="button" onClick={() => void handleActivateFile()}>
              {t('license.activateBtn')}
            </Button>
          </div>
        </div>
      </details>
    </div>
  )
}
