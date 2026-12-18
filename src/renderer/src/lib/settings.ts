import { useQuery } from '@tanstack/react-query'
import type { AppSettingDto } from '@shared/contracts'

/** Shared react-query key so any screen invalidation refreshes every consumer. */
export const SETTINGS_QUERY_KEY = ['settings'] as const

export interface SettingsReader {
  all: AppSettingDto[]
  isLoading: boolean
  isError: boolean
  refetch: () => void
  raw: (key: string) => string | undefined
  num: (key: string, fallback: number) => number
  text: (key: string, fallback: string) => string
  isExample: (key: string) => boolean
  exampleKeys: string[]
}

/**
 * Single source of truth for app_settings in the renderer.
 *
 * Before this hook, `listSettings` was only read by the settings screen, so every
 * operational screen hard-coded its own defaults (waste %, hourly rate, ink price...)
 * and changing a setting in the UI had no effect anywhere. Screens that price or cost
 * work must read their defaults through this hook.
 */
export function useSettings(): SettingsReader {
  const query = useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: () => window.api.listSettings(),
    staleTime: 30_000
  })

  const all = query.data ?? []
  const byKey = new Map(all.map((s) => [s.key, s]))

  return {
    all,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: () => {
      void query.refetch()
    },
    raw: (key) => byKey.get(key)?.value,
    num: (key, fallback) => {
      const raw = byKey.get(key)?.value
      if (raw === undefined || raw.trim() === '') return fallback
      const parsed = Number(raw)
      return Number.isFinite(parsed) ? parsed : fallback
    },
    text: (key, fallback) => {
      const raw = byKey.get(key)?.value
      return raw === undefined || raw === '' ? fallback : raw
    },
    isExample: (key) => Boolean(byKey.get(key)?.isExample),
    exampleKeys: all.filter((s) => s.isExample).map((s) => s.key)
  }
}

/** Convenience for a screen that needs a single numeric setting. */
export function useSettingNumber(key: string, fallback: number): number {
  const settings = useSettings()
  return settings.num(key, fallback)
}
