import { useEffect, useRef } from 'react'

const ACTIVITY_EVENTS: Array<keyof DocumentEventMap> = [
  'mousemove',
  'mousedown',
  'keydown',
  'wheel',
  'touchstart',
  'focus'
]

/**
 * قفل الشاشة بعد خمول: أي حركة ماوس أو كتابة بتصفّر العداد، ولو المستخدم ساب
 * الجهاز مفتوح المدة المحددة في الإعدادات الشاشة بتتقفل وتطلب كلمة السر.
 * القفل بيتم في العملية الرئيسية، فالشاشة هنا بتطلب القفل بس.
 */
export function useIdleLock(options: {
  enabled: boolean
  minutes: number
  onLock: () => void
}): void {
  const { enabled, minutes, onLock } = options
  const onLockRef = useRef(onLock)
  onLockRef.current = onLock

  useEffect(() => {
    if (!enabled || minutes <= 0) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let locked = false

    const schedule = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (locked) return
        locked = true
        void window.api
          .lockSession()
          .then(() => onLockRef.current())
          .catch(() => {
            locked = false
          })
      }, minutes * 60_000)
    }

    const onActivity = (): void => {
      if (locked) return
      schedule()
    }

    schedule()
    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, onActivity, { passive: true })
    }
    return () => {
      if (timer) clearTimeout(timer)
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, onActivity)
      }
    }
  }, [enabled, minutes])
}
