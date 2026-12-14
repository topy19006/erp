import { create } from 'zustand'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'
export type DensityMode = 'comfortable' | 'compact'

interface UiPrefsState {
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  density: DensityMode
  sidebarCollapsed: boolean
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  setDensity: (density: DensityMode) => void
  toggleDensity: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  toggleSidebar: () => void
}

const STORAGE_KEY = 'allam-erp-ui-prefs'

function resolveSystemTheme(): ResolvedTheme {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  return theme === 'system' ? resolveSystemTheme() : theme
}

function readInitialPrefs(): { theme: ThemeMode; density: DensityMode; sidebarCollapsed: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UiPrefsState>
      const theme: ThemeMode =
        parsed.theme === 'dark' || parsed.theme === 'light' || parsed.theme === 'system'
          ? parsed.theme
          : 'light'
      return {
        theme,
        density: parsed.density === 'compact' ? 'compact' : 'comfortable',
        sidebarCollapsed: Boolean(parsed.sidebarCollapsed)
      }
    }
  } catch {
    // ignore storage errors
  }
  return { theme: 'light', density: 'comfortable', sidebarCollapsed: false }
}

function applyDomAttrs(resolved: ResolvedTheme, density: DensityMode) {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', resolved)
    document.documentElement.setAttribute('data-density', density)
  }
}

function persistPrefs(theme: ThemeMode, density: DensityMode, sidebarCollapsed: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, density, sidebarCollapsed }))
  } catch {
    // ignore storage errors
  }
}

const initial = readInitialPrefs()
const initialResolved = resolveTheme(initial.theme)
applyDomAttrs(initialResolved, initial.density)

export const useUiPrefsStore = create<UiPrefsState>((set, get) => ({
  theme: initial.theme,
  resolvedTheme: initialResolved,
  density: initial.density,
  sidebarCollapsed: initial.sidebarCollapsed,
  setTheme: (theme) => {
    const { density, sidebarCollapsed } = get()
    const resolvedTheme = resolveTheme(theme)
    applyDomAttrs(resolvedTheme, density)
    persistPrefs(theme, density, sidebarCollapsed)
    set({ theme, resolvedTheme })
  },
  toggleTheme: () => {
    const order: ThemeMode[] = ['light', 'dark', 'system']
    const next = order[(order.indexOf(get().theme) + 1) % order.length] ?? 'light'
    get().setTheme(next)
  },
  setDensity: (density) => {
    const { resolvedTheme, theme, sidebarCollapsed } = get()
    applyDomAttrs(resolvedTheme, density)
    persistPrefs(theme, density, sidebarCollapsed)
    set({ density })
  },
  toggleDensity: () => {
    const next = get().density === 'comfortable' ? 'compact' : 'comfortable'
    get().setDensity(next)
  },
  setSidebarCollapsed: (sidebarCollapsed) => {
    const { theme, density } = get()
    persistPrefs(theme, density, sidebarCollapsed)
    set({ sidebarCollapsed })
  },
  toggleSidebar: () => {
    get().setSidebarCollapsed(!get().sidebarCollapsed)
  }
}))

if (typeof window !== 'undefined' && window.matchMedia) {
  const mql = window.matchMedia('(prefers-color-scheme: dark)')
  mql.addEventListener('change', () => {
    const state = useUiPrefsStore.getState()
    if (state.theme === 'system') {
      const resolvedTheme = resolveSystemTheme()
      applyDomAttrs(resolvedTheme, state.density)
      useUiPrefsStore.setState({ resolvedTheme })
    }
  })
}
