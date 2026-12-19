import { useCallback, useState } from 'react'

const STORAGE_KEY = 'allam-erp-last-used'

type Store = Record<string, unknown>

function readStore(): Store {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Store) : {}
  } catch {
    return {}
  }
}

function writeStore(store: Store): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // ignore storage errors (private mode / quota)
  }
}

export function readLastUsed<T>(scope: string): T | undefined {
  return readStore()[scope] as T | undefined
}

export function writeLastUsed(scope: string, value: unknown): void {
  const store = readStore()
  store[scope] = value
  writeStore(store)
}

export function clearLastUsed(scope: string): void {
  const store = readStore()
  delete store[scope]
  writeStore(store)
}

/** React state that remembers the last value the user picked, across restarts. */
export function useRemembered<T>(
  scope: string,
  initial?: T
): [T | undefined, (value: T) => void] {
  const [value, setValue] = useState<T | undefined>(() => readLastUsed<T>(scope) ?? initial)
  const update = useCallback(
    (next: T) => {
      setValue(next)
      writeLastUsed(scope, next)
    },
    [scope]
  )
  return [value, update]
}

/**
 * Remembers the last selected record id (machine, ink, material...) for a screen.
 *
 * Returns 0 when nothing valid is remembered: an id that no longer exists in the
 * loaded list is dropped instead of being sent to the main process, where a stale
 * ink/machine id silently produced a wrong record.
 */
export function useRememberedId(
  scope: string,
  options: ReadonlyArray<{ id: number }>,
  initial?: number
): [number, (id: number) => void] {
  const [stored, setStored] = useRemembered<number>(scope, initial)
  const exists = (id: number | undefined): id is number =>
    typeof id === 'number' && id > 0 && options.some((o) => o.id === id)
  const value = exists(stored) ? stored : 0
  const update = useCallback(
    (id: number) => {
      setStored(id)
    },
    [setStored]
  )
  return [value, update]
}
