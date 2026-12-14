import { useState, type KeyboardEvent } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { AlertTriangle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react'
import { LoginSchema, type AppSessionInfo } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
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
      {/* Brand Showcase Side (Banking Hero Gradient) */}
      <div className="hidden lg:flex lg:col-span-5 banking-hero p-space-xl flex-col justify-between relative overflow-hidden">
        <div className="flex items-center gap-space-sm">
          <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur-md border border-white/20 text-white font-bold flex items-center justify-center">
            A
          </div>
          <div>
            <div className="text-base font-bold">{t('app.brand')}</div>
            <div className="text-xs text-white/70">{t('app.subtitle')}</div>
          </div>
        </div>

        <div className="flex flex-col gap-space-md max-w-md">
          <h2 className="text-2xl font-bold leading-snug">
            {t('auth.brandHeadline')}
          </h2>
          <p className="text-sm text-white/70 leading-relaxed">
            {t('auth.brandDesc')}
          </p>
          <div className="flex items-center gap-2 text-xs text-white/80 pt-2">
            <Icon icon={ShieldCheck} size={16} className="text-success" />
            <span>{t('app.offlineBadge')}</span>
          </div>
        </div>

        <div className="text-xs text-white/50">{t('auth.editionLabel')}</div>
      </div>

      {/* Login Form Side */}
      <div className="lg:col-span-7 flex items-center justify-center p-space-lg">
        <div className="w-full max-w-md bg-surface rounded-2xl shadow-lg border border-border p-space-xl flex flex-col gap-space-md">
          <div className="flex flex-col gap-1">
            <div className="lg:hidden w-10 h-10 rounded-2xl banking-hero flex items-center justify-center font-bold mb-2">
              A
            </div>
            <h1 className="text-xl font-bold text-text">{t('auth.loginTitle')}</h1>
            <p className="text-xs text-text-subtle">{t('auth.loginSubtitle')}</p>
          </div>

          {serverError && (
            <div
              role="alert"
              className={`p-space-sm rounded-lg border text-xs font-semibold flex items-start gap-2 ${
                isLockout
                  ? 'bg-warning-container text-on-warning-container border-warning/40'
                  : 'bg-danger-container text-on-danger-container border-danger/30'
              }`}
            >
              <Icon icon={isLockout ? Lock : AlertTriangle} size={16} className="shrink-0 mt-0.5" />
              <span>{serverError}</span>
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
                  className="absolute left-2.5 top-[27px] text-text-subtle hover:text-text p-1 rounded"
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

            <Button type="submit" loading={isSubmitting} className="w-full">
              {isSubmitting ? t('app.loading') : t('auth.loginBtn')}
            </Button>
          </form>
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
