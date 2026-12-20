import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * حفظ تلقائي لمسودة الفورم (حل 2) — الجانب اللي في الشاشة.
 *
 * الفكرة: الشاشة بتبعت اللي المستخدم كتبه بعد ما يبطّل كتابة لحظة، ووقت ما
 * تفتح تاني بتسترجع المسودة. المسودة نفسها بتتخزن في قاعدة البيانات (مش في
 * ذاكرة الشاشة)، فقفل الجهاز أو انقطاع الكهربا مش بيرجّع الفورم من الأول.
 *
 * الاستخدام: بتبعت الأرقام/النصوص اللي عايز تحفظها، وبترجع إشعار الاسترجاع
 * وزرار «مسح المسودة» اللي بيتنده بعد ما الأمر يتعمل بنجاح.
 */

export type DraftSaveState = 'idle' | 'saving' | 'saved' | 'error'

export interface UseFormDraftOptions<T> {
  /** اسم ثابت للفورم — كل مستخدم عنده مسودته لوحده. */
  scope: string
  /** القيم الحالية (أي تغيير فيها بيتحفظ بعد لحظة). */
  values: T
  /** استرجاع مسودة محفوظة (بتتنادي مرة واحدة عند فتح الشاشة). */
  onRestore: (payload: T) => void
  /** مسح حالة الفورم لو المستخدم طلب مسح المسودة. */
  onReset?: () => void
  /** مدة الانتظار بعد آخر تعديل قبل الحفظ. */
  debounceMs?: number
  /** إيقاف الحفظ (مثلًا بعد ما الأمر اتعمل). */
  enabled?: boolean
}

export interface FormDraftController {
  /** وقت آخر حفظ — للعرض في الإشعار. */
  savedAt: string | null
  /** وقت المسودة اللي اتسترجعت — null لو مفيش استرجاع. */
  restoredAt: string | null
  state: DraftSaveState
  /** مسح المسودة من قاعدة البيانات وإرجاع الفورم للحالة الأصلية. */
  clearDraft: () => void
  /** إخفاء إشعار الاسترجاع من غير مسح المسودة. */
  dismissRestoredNotice: () => void
}

const DEFAULT_DEBOUNCE_MS = 900

export function useFormDraft<T>(options: UseFormDraftOptions<T>): FormDraftController {
  const { scope, values, onRestore, onReset, debounceMs = DEFAULT_DEBOUNCE_MS, enabled = true } = options
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [restoredAt, setRestoredAt] = useState<string | null>(null)
  const [state, setState] = useState<DraftSaveState>('idle')

  const readyRef = useRef(false)
  const lastSavedRef = useRef<string>('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const restoreRef = useRef(onRestore)
  restoreRef.current = onRestore
  const resetRef = useRef(onReset)
  resetRef.current = onReset

  // استرجاع المسودة أول ما الشاشة تفتح.
  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const draft = await window.api?.getFormDraft?.(scope)
        if (!cancelled && draft?.payload) {
          restoreRef.current(draft.payload as T)
          setRestoredAt(draft.savedAt)
          lastSavedRef.current = JSON.stringify(draft.payload)
        }
      } catch {
        // مفيش مسودة أو القاعدة مش جاهزة — الفورم بيفضل على حالته الأصلية
      } finally {
        if (!cancelled) readyRef.current = true
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [scope])

  const saveNow = useCallback(async (): Promise<void> => {
    if (!readyRef.current || !enabled) return
    const serialized = JSON.stringify(values)
    if (serialized === lastSavedRef.current) return
    setState('saving')
    try {
      const res = await window.api?.saveFormDraft?.({ scope, payload: values })
      lastSavedRef.current = serialized
      if (res?.savedAt) {
        setSavedAt(res.savedAt)
        setState('saved')
      } else {
        setSavedAt(null)
        setState('idle')
      }
    } catch {
      setState('error')
    }
  }, [enabled, scope, values])

  // الحفظ المتأخر: بنستنى المستخدم يبطّل كتابة قبل ما نكتب في القاعدة.
  useEffect(() => {
    if (!readyRef.current || !enabled) return
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void saveNow()
    }, debounceMs)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [values, enabled, debounceMs, saveNow])

  // لو المستخدم قفل الشاشة أو خرج قبل ما الحفظ المتأخر يخلص.
  useEffect(() => {
    const flush = (): void => {
      void saveNow()
    }
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [saveNow])

  const clearDraft = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    lastSavedRef.current = ''
    setSavedAt(null)
    setRestoredAt(null)
    setState('idle')
    resetRef.current?.()
    void window.api?.deleteFormDraft?.(scope)?.catch(() => undefined)
  }, [scope])

  const dismissRestoredNotice = useCallback(() => setRestoredAt(null), [])

  return { savedAt, restoredAt, state, clearDraft, dismissRestoredNotice }
}
