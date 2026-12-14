import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LicenseStatus } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { Textarea } from '@renderer/components/ui/FormControls'

interface LicenseActivationPageProps {
  license: LicenseStatus
  onActivated: (status: LicenseStatus) => void
}

export function LicenseActivationPage({ license, onActivated }: LicenseActivationPageProps) {
  const { t } = useTranslation()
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

  async function handleActivate() {
    if (!licenseJson.trim()) return
    const res = await window.api.activateLicense(licenseJson)
    onActivated(res)
  }

  return (
    <div className="max-w-2xl mx-auto bg-surface rounded-2xl border border-border shadow-md p-space-xl flex flex-col gap-space-md">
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

      <div className="flex items-center gap-space-sm">
        <Button variant="secondary" type="button" onClick={() => void handlePickFile()}>
          {t('license.selectFile')}
        </Button>
      </div>

      <Textarea
        label={t('license.pasteLabel')}
        rows={6}
        dir="ltr"
        value={licenseJson}
        onChange={(e) => setLicenseJson(e.target.value)}
        className="font-mono text-xs"
      />

      <div>
        <Button type="button" onClick={() => void handleActivate()}>
          {t('license.activateBtn')}
        </Button>
      </div>
    </div>
  )
}
