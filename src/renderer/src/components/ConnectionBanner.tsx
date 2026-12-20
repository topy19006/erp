import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ConnectionStatus } from '@main/network/connection'
import { Button } from '@renderer/components/ui/Button'

/**
 * شريط حالة الاتصال بالجهاز الرئيسي (حل 26).
 *
 * على جهاز العميل: لو الجهاز الرئيسي اتقفل أو الشبكة قطعت، الشريط بيقولها
 * بالعربي الواضح («الجهاز الرئيسي مش متاح») مع عدّاد المحاولة وزر «جرب دلوقتي».
 * البرنامج بيعيد المحاولة لوحده، وأول ما الاتصال يرجع الشريط بيختفي والبيانات
 * بتتحدّث تلقائياً. على الجهاز الرئيسي أو المحلي الشريط مش بيظهر خالص.
 */
export function ConnectionBanner() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<ConnectionStatus | null>(null)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    let active = true
    window.api
      .getNetworkConnectionStatus()
      .then((next) => {
        if (active) setStatus(next)
      })
      .catch(() => {
        // وضع محلي/رئيسي: مفيش حالة اتصال.
      })
    const unsubscribe = window.api.onNetworkStatus((next) => {
      setStatus(next)
      if (next?.state === 'online') void queryClient.invalidateQueries()
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [queryClient])

  if (!status || status.state === 'online') return null

  async function retry() {
    setRetrying(true)
    try {
      const next = await window.api.retryNetworkConnection()
      setStatus(next)
    } finally {
      setRetrying(false)
    }
  }

  if (status.state === 'session-expired') {
    return (
      <div
        dir="rtl"
        role="alert"
        className="sticky top-0 z-50 bg-warning-container text-on-warning-container text-[13px] font-semibold px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/40"
      >
        <span>{t('netConn.sessionExpired')}</span>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void queryClient.invalidateQueries({ queryKey: ['session'] })}
        >
          {t('netConn.login')}
        </Button>
      </div>
    )
  }

  if (status.state === 'connecting') {
    return (
      <div
        dir="rtl"
        className="sticky top-0 z-50 bg-surface-subtle text-text-muted text-[12.5px] px-3 py-1.5 border-b border-border"
      >
        {t('netConn.connecting')}
      </div>
    )
  }

  return (
    <div
      dir="rtl"
      role="alert"
      className="sticky top-0 z-50 bg-error text-on-error text-[13px] font-semibold px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-b-2 border-error/60 shadow-sm"
    >
      <span>{t('netConn.offlineTitle')}</span>
      <span className="font-normal opacity-90">{t('netConn.offlineHint')}</span>
      {status.attempt > 0 ? (
        <span className="font-normal opacity-90">{t('netConn.attempt', { count: status.attempt })}</span>
      ) : null}
      <Button size="sm" variant="secondary" loading={retrying} onClick={() => void retry()}>
        {t('netConn.retry')}
      </Button>
    </div>
  )
}
