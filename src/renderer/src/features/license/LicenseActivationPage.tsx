import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LicenseActivationError, LicenseDiagnostics, LicenseStatus } from '@shared/contracts'
import { AlertTriangle, Check, Copy, MessageCircle, ShieldCheck, Upload } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Icon } from '@renderer/components/ui/Icon'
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
  // تشخيص قراءة الترخيص المدموج: بيظهر بس لو الترخيص مش مفعّل، عشان أي فشل
  // يبقى مفهوم للعميل وللدعم بدل شاشة تفعيل صامتة.
  const [diagnostics, setDiagnostics] = useState<LicenseDiagnostics | null>(null)

  useEffect(() => {
    if (license.allowed) return
    let alive = true
    window.api
      .getLicenseDiagnostics()
      .then((value) => {
        if (alive) setDiagnostics(value)
      })
      .catch(() => {
        // التشخيص رفاهية — فشله ما يمنعش شاشة التفعيل
      })
    return () => {
      alive = false
    }
  }, [license.allowed])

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

  const waBuy = 'https://wa.me/201012379950'
  const waRenew = 'https://wa.me/201551659399'
  const waLabel = license.allowed ? t('license.whatsappRenew') : t('license.whatsappBuy')

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-space-md">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-text">{t('license.title')}</h1>
        <p className="text-sm text-text-subtle">{t('license.subtitle')}</p>
      </div>

      {/* حالة الترخيص */}
      <div
        className={`sys-card p-space-lg flex flex-col gap-space-sm border-2 ${
          license.allowed ? 'border-success/40' : 'border-danger/40'
        }`}
      >
        <div className="flex items-start gap-3">
          <span
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              license.allowed
                ? 'bg-success-container text-on-success-container'
                : 'bg-danger-container text-on-danger-container'
            }`}
          >
            <Icon icon={license.allowed ? ShieldCheck : AlertTriangle} size={20} />
          </span>
          <div className="flex flex-col gap-1 min-w-0">
            <span className="text-xs font-semibold text-text-subtle">{t('license.statusTitle')}</span>
            <span
              className={`text-base font-bold ${license.allowed ? 'text-success' : 'text-danger'}`}
            >
              {t(license.messageKey)}
            </span>
          </div>
        </div>

        {(license.customerName || license.expiresAt) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-space-sm pt-space-sm border-t border-border">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-text-subtle">{t('license.customerLabel')}</span>
              <strong className="text-sm text-text">{license.customerName || '—'}</strong>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-text-subtle">{t('license.expiresLabel')}</span>
              <strong className="text-sm text-text tabular-nums" dir="ltr">
                {license.expiresAt || '—'}
              </strong>
            </div>
          </div>
        )}
      </div>

      {/* الشراء والتجديد */}
      <div className="sys-card p-space-lg flex flex-col gap-space-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-bold text-text">{t('license.whatsappTitle')}</span>
            <span className="text-xs text-text-subtle">{t('license.whatsappNote')}</span>
          </div>
          <a
            href="#/license/plans"
            className="shrink-0 inline-flex items-center h-9 px-3 rounded-lg border border-primary/40 text-primary text-xs font-semibold hover:bg-primary-container/40 transition-colors"
          >
            {t('license.plansLink')}
          </a>
        </div>
        <div className="flex flex-wrap gap-space-sm">
          <a
            href={waBuy}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-primary text-on-primary text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            <Icon icon={MessageCircle} size={16} />
            <span>{waLabel}</span>
            <span dir="ltr" className="tabular-nums opacity-90">+20 101 237 9950</span>
          </a>
          <a
            href={waRenew}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-primary/40 text-primary text-sm font-semibold hover:bg-primary-container/40 transition-colors"
          >
            <Icon icon={MessageCircle} size={16} />
            <span>{waLabel}</span>
            <span dir="ltr" className="tabular-nums">+20 155 165 9399</span>
          </a>
        </div>
      </div>

      {/* تشخيص قراءة الترخيص المدموج — بيبان بس لما الترخيص مش مفعّل */}
      {!license.allowed && diagnostics && (
        <details className="sys-card p-space-lg flex flex-col gap-space-sm">
          <summary className="text-sm font-bold text-text cursor-pointer">
            {t('license.diagnosticsTitle')}
          </summary>
          <div className="flex flex-col gap-1 pt-space-sm text-xs text-text-subtle">
            <span>{t('license.diagnosticsHint')}</span>
            <div className="grid grid-cols-1 gap-1 pt-1">
              <div className="flex gap-2">
                <span className="font-semibold shrink-0">{t('license.diagnosticsPlatform')}</span>
                <code dir="ltr" className="break-all">
                  {diagnostics.platform} · packaged={String(diagnostics.isPackaged)}
                </code>
              </div>
              <div className="flex gap-2">
                <span className="font-semibold shrink-0">{t('license.diagnosticsResources')}</span>
                <code dir="ltr" className="break-all">
                  {diagnostics.resourcesPath ?? '—'}
                </code>
              </div>
              <div className="flex gap-2">
                <span className="font-semibold shrink-0">{t('license.diagnosticsTried')}</span>
                <div className="flex flex-col gap-0.5">
                  {diagnostics.attempts.length === 0 && <code dir="ltr">—</code>}
                  {diagnostics.attempts.map((attempt) => (
                    <code key={attempt.file} dir="ltr" className="break-all">
                      {attempt.outcome}
                      {attempt.status ? ` (${attempt.status})` : ''} · {attempt.file}
                    </code>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </details>
      )}

      {/* بصمة الجهاز */}
      <div className="sys-card p-space-lg flex flex-col gap-space-sm">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-bold text-text">{t('license.fingerprintTitle')}</span>
          <span className="text-xs text-text-subtle">{t('license.fingerprintLabel')}</span>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-space-sm">
          <code
            className="flex-1 bg-surface-subtle px-space-md py-2.5 rounded-lg border border-border font-mono text-sm tabular-nums text-left text-text break-all"
            dir="ltr"
          >
            {license.machineFingerprint}
          </code>
          <Button type="button" variant="secondary" onClick={() => void handleCopy()}>
            <Icon icon={copied ? Check : Copy} size={15} />
            <span>{copied ? t('license.copied') : t('license.copyFingerprint')}</span>
          </Button>
        </div>
      </div>

      {/* التفعيل */}
      <div className="sys-card p-space-lg flex flex-col gap-space-md">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-bold text-text">{t('license.codeTitle')}</span>
          <span className="text-xs text-text-subtle">{t('license.codeHint')}</span>
        </div>

        <div className="flex flex-col sm:flex-row gap-space-sm">
          <Input
            dir="ltr"
            className="font-mono text-sm uppercase flex-1"
            placeholder="ALLAM-XXXX-XXXX-XXXX"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleActivateCode()
            }}
          />
          <Button type="button" disabled={busy} onClick={() => void handleActivateCode()}>
            {busy ? t('license.activating') : t('license.activateCodeBtn')}
          </Button>
        </div>
        {codeError && <p className="text-xs font-semibold text-danger">{codeError}</p>}

        <div className="pt-space-sm border-t border-border flex flex-col gap-space-sm">
          <span className="text-sm font-bold text-text">{t('license.activateTitle')}</span>
          <Button
            variant="secondary"
            type="button"
            onClick={() => void handlePickFile()}
            className="self-start"
          >
            <Icon icon={Upload} size={15} />
            <span>{t('license.selectFile')}</span>
          </Button>
          <Textarea
            label={t('license.pasteLabel')}
            rows={5}
            dir="ltr"
            value={licenseJson}
            onChange={(e) => setLicenseJson(e.target.value)}
            className="font-mono text-xs"
          />
          <Button
            variant="secondary"
            type="button"
            className="self-start"
            disabled={!licenseJson.trim()}
            onClick={() => void handleActivateFile()}
          >
            {t('license.activateBtn')}
          </Button>
        </div>
      </div>
    </div>
  )
}
