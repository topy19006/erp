import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import { Button } from './ui/Button'
import { Input } from './ui/FormControls'

/**
 * شاشة قفل بعد خمول. القفل نفسه في العملية الرئيسية، فإعادة تحميل الشاشة
 * مش بتفتح الجلسة؛ فتح القفل بكلمة سر نفس المستخدم.
 */
export function LockScreen({ fullName, onUnlocked }: { fullName: string; onUnlocked: () => void }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleUnlock(): Promise<void> {
    if (!password.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.unlockSession(password)
      setPassword('')
      onUnlocked()
      if (!res.locked && res.forcedLogout) {
        // المحاولات الفاشلة وصلت الحد — الجلسة اتلغت ويرجع لشاشة الدخول.
        window.location.reload()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-6" dir="rtl">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface-subtle p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Lock size={20} className="text-brand" />
          <h1 className="text-lg font-bold">{t('lock.title')}</h1>
        </div>
        <p className="text-sm text-text-muted">{t('lock.subtitle', { name: fullName })}</p>
        <Input
          type="password"
          autoFocus
          value={password}
          placeholder={t('lock.password')}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleUnlock()
          }}
        />
        {error && <p className="text-xs text-rose-600">{error}</p>}
        <Button className="w-full" onClick={() => void handleUnlock()} disabled={busy}>
          {t('lock.unlock')}
        </Button>
      </div>
    </div>
  )
}
