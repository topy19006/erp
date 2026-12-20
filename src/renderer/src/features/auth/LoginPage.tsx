import { useState, type KeyboardEvent } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { AlertTriangle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react'
import { LoginSchema, type AppSessionInfo } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { BrandLockup } from '@renderer/components/ui/Brand'
import { Input } from '@renderer/components/ui/FormControls'
import { Icon } from '@renderer/components/ui/Icon'

type LoginValues = z.infer<typeof LoginSchema>

export function LoginPage({ onSuccess }: { onSuccess: (session: AppSessionInfo) => void }) {
  const { t } = useTranslation()
  const [serverError, setServerError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [capsLockOn, setCapsLockOn] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting }
  } = useForm<LoginValues>({
    resolver: zodResolver(LoginSchema),
    defaultValues: { username: '', password: '' }
  })

  function checkCapsLock(e: KeyboardEvent<HTMLInputElement>) {
    setCapsLockOn(e.getModifierState('CapsLock'))
  }

  async function onSubmit(values: LoginValues) {
    setServerError('')
    try {
      const session = await window.api.login(values.username, values.password)
      onSuccess(session)
    } catch (err) {
      setServerError(err instanceof Error ? err.message : t('auth.unexpectedError'))
    }
  }

  const isLockout = serverError.includes('قفل') || serverError.toLowerCase().includes('lock')

  return (
    <div className="min-h-screen bg-background grid grid-cols-1 lg:grid-cols-12" dir="rtl">
      {/* لوحة الهوية */}
      <div className="hidden lg:flex lg:col-span-5 banking-hero p-space-xl flex-col justify-between relative overflow-hidden">
        <div className="flex flex-col items-start gap-3">
          <BrandLockup tone="white" orientation="vertical" height={124} />
          <div className="text-xs text-white/70">{t('app.subtitle')}</div>
        </div>

        <div className="flex flex-col gap-space-md max-w-md">
          <h2 className="text-2xl font-bold leading-snug">{t('auth.brandHeadline')}</h2>
          <p className="text-sm text-white/70 leading-relaxed">{t('auth.brandDesc')}</p>
          <div className="flex items-center gap-2 text-xs text-white/80 pt-2">
            <Icon icon={ShieldCheck} size={16} className="text-success" />
            <span>{t('app.offlineBadge')}</span>
          </div>
        </div>

        <div className="text-xs text-white/50">{t('auth.editionLabel')}</div>
      </div>

      {/* بطاقة الدخول */}
      <div className="lg:col-span-7 flex items-center justify-center p-space-lg">
        <div className="w-full max-w-md flex flex-col gap-space-lg">
          <div className="flex items-center gap-3 lg:hidden">
            <BrandLockup orientation="horizontal" height={44} />
          </div>

          <div className="bg-surface rounded-2xl shadow-xl border border-border p-8 flex flex-col gap-space-lg">
            <div className="flex flex-col gap-2">
              <span className="w-12 h-1 rounded-full bg-primary" aria-hidden />
              <h1 className="text-3xl font-bold text-text tracking-tight">{t('auth.loginTitle')}</h1>
              <p className="text-sm text-text-muted leading-relaxed">{t('auth.loginSubtitle')}</p>
            </div>

            {serverError && (
              <div
                role="alert"
                className={`p-space-sm rounded-xl border text-sm font-semibold flex items-start gap-2 ${
                  isLockout
                    ? 'bg-warning-container text-on-warning-container border-warning/40'
                    : 'bg-danger-container text-on-danger-container border-danger/30'
                }`}
              >
                <Icon icon={isLockout ? Lock : AlertTriangle} size={16} className="shrink-0 mt-0.5" />
                <span className="leading-relaxed">{serverError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-space-md">
              <Input
                label={t('auth.username')}
                placeholder={t('auth.usernamePlaceholder')}
                autoComplete="username"
                {...register('username')}
                error={errors.username?.message}
                autoFocus
              />

              <div className="flex flex-col gap-1">
                <div className="relative">
                  <Input
                    label={t('auth.password')}
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    onKeyUp={checkCapsLock}
                    onKeyDown={checkCapsLock}
                    {...register('password')}
                    error={errors.password?.message}
                    className="pl-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute left-2.5 top-[27px] text-text-subtle hover:text-text p-1 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={showPassword ? EyeOff : Eye} size={16} />
                  </button>
                </div>
                {capsLockOn && (
                  <div className="flex items-center gap-1.5 text-xs text-warning font-semibold">
                    <Icon icon={AlertTriangle} size={13} />
                    <span>{t('auth.capsLockWarning')}</span>
                  </div>
                )}
              </div>

              <Button type="submit" loading={isSubmitting} className="w-full h-11 text-base">
                {isSubmitting ? t('app.loading') : t('auth.loginBtn')}
              </Button>
            </form>
          </div>

          <div className="flex items-start justify-center gap-2 text-sm font-medium text-text-muted leading-relaxed">
            <Icon icon={ShieldCheck} size={16} className="text-primary shrink-0 mt-0.5" />
            <span>{t('auth.cardHint')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export function ForceChangePasswordPage({
  onChanged
}: {
  onChanged: (session: AppSessionInfo) => void
}) {
  const { t } = useTranslation()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (newPassword !== confirmPassword) {
      setError(t('auth.passwordMismatch'))
      return
    }
    setSaving(true)
    try {
      const updated = await window.api.changePassword(currentPassword, newPassword)
      onChanged(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.unexpectedError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-space-lg" dir="rtl">
      <div className="w-full max-w-md bg-surface rounded-2xl shadow-lg border border-border p-space-xl flex flex-col gap-space-md">
        <div>
          <h1 className="text-lg font-bold text-primary">{t('auth.changePasswordTitle')}</h1>
          <p className="text-xs text-text-muted mt-1">{t('auth.changePasswordDesc')}</p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-space-sm rounded-lg bg-danger-container text-on-danger-container border border-danger/30 text-xs font-semibold"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-space-md">
          <Input
            label={t('auth.currentPassword')}
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
          <Input
            label={t('auth.newPassword')}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <Input
            label={t('auth.confirmPassword')}
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
          <Button type="submit" loading={saving} className="w-full">
            {saving ? t('app.loading') : t('auth.savePasswordBtn')}
          </Button>
        </form>
      </div>
    </div>
  )
}
