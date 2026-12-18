import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * Error codes surfaced to the UI.
 *
 * The main process rejects IPC calls with raw technical text (English SQLite/Node
 * messages, zod output, stack fragments). The renderer never shows that text to the
 * user: it classifies it into one of these codes and renders an Arabic message.
 */
export type AppErrorCode =
  | 'network'
  | 'permission'
  | 'notFound'
  | 'duplicate'
  | 'locked'
  | 'range'
  | 'validation'
  | 'unexpected'

export interface AppErrorInfo {
  code: AppErrorCode
  technical: string
  params?: Record<string, string>
}

const PATTERNS: ReadonlyArray<readonly [AppErrorCode, RegExp]> = [
  ['locked', /database is locked|sqlite_busy|busy_timeout|database table is locked/i],
  ['duplicate', /unique constraint|duplicate|already exists|مكرر/i],
  ['notFound', /not found|no such (table|column)|cannot find|غير موجود/i],
  ['permission', /not allowed|permission|forbidden|unauthori[sz]ed|صلاحية|غير مصرح/i],
  ['range', /check constraint|out of range|الحد الأدنى|الحد الأقصى/i],
  ['network', /econn|enotfound|etimedout|fetch failed|network error/i],
  ['validation', /invalid|required|must be|cannot be|zod|expected |خطأ في التحقق/i]
]

function extractTechnical(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message
    if (typeof msg === 'string') return msg
  }
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

export function classifyError(err: unknown): AppErrorInfo {
  const technical = extractTechnical(err)
  for (const [code, pattern] of PATTERNS) {
    if (pattern.test(technical)) return { code, technical }
  }
  return { code: 'unexpected', technical }
}

/** `t`-based Arabic (or English) message for an error; keeps the raw text out of the UI. */
export function useErrorText(): (err: unknown) => string {
  const { t } = useTranslation()
  return useCallback(
    (err: unknown) => {
      const info = classifyError(err)
      return t(`errors.${info.code}`, { defaultValue: t('errors.unexpected') })
    },
    [t]
  )
}

/** Toast an error with a friendly message instead of the raw IPC text. */
export function useErrorToast(): (err: unknown) => void {
  const pushToast = useToastStore((s) => s.push)
  const errorText = useErrorText()
  return useCallback(
    (err: unknown) => {
      const info = classifyError(err)
      if (info.code === 'unexpected' && info.technical) {
        // keep the raw text in the console for support, never on screen
        console.error('[erp] unexpected error:', info.technical)
      }
      pushToast('error', errorText(err))
    },
    [errorText, pushToast]
  )
}
