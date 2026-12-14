import { useRef } from 'react'
import { create } from 'zustand'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { Icon } from './Icon'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

interface ToastItem {
  id: number
  type: ToastType
  message: string
}

interface ToastState {
  items: ToastItem[]
  push: (type: ToastType, message: string) => void
  remove: (id: number) => void
}

const timers = new Map<number, ReturnType<typeof setTimeout>>()

function scheduleDismiss(id: number, remove: (id: number) => void, delay = 4000) {
  const existing = timers.get(id)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    timers.delete(id)
    remove(id)
  }, delay)
  timers.set(id, timer)
}

function pauseDismiss(id: number) {
  const existing = timers.get(id)
  if (existing) {
    clearTimeout(existing)
    timers.delete(id)
  }
}

export const useToastStore = create<ToastState>((set, get) => ({
  items: [],
  push: (type, message) => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    set((s) => ({ items: [...s.items, { id, type, message }] }))
    scheduleDismiss(id, get().remove, 4000)
  },
  remove: (id) => {
    pauseDismiss(id)
    set((s) => ({ items: s.items.filter((x) => x.id !== id) }))
  }
}))

const TOAST_STYLES: Record<ToastType, string> = {
  success: 'bg-surface-raised border-success/40 text-text',
  error: 'bg-surface-raised border-danger/40 text-text',
  warning: 'bg-surface-raised border-warning/40 text-text',
  info: 'bg-surface-raised border-info/40 text-text'
}

const TOAST_ICONS: Record<ToastType, JSX.Element> = {
  success: <Icon icon={CheckCircle2} size={18} className="text-success shrink-0" />,
  error: <Icon icon={XCircle} size={18} className="text-danger shrink-0" />,
  warning: <Icon icon={AlertTriangle} size={18} className="text-warning shrink-0" />,
  info: <Icon icon={Info} size={18} className="text-info shrink-0" />
}

export function ToastContainer() {
  const { items, remove } = useToastStore()
  const hoveredId = useRef<number | null>(null)
  if (items.length === 0) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-10 left-4 z-toast flex flex-col gap-space-xs max-w-sm"
      dir="rtl"
    >
      {items.map((item) => (
        <div
          key={item.id}
          onMouseEnter={() => {
            hoveredId.current = item.id
            pauseDismiss(item.id)
          }}
          onMouseLeave={() => {
            if (hoveredId.current === item.id) {
              hoveredId.current = null
              scheduleDismiss(item.id, remove, 2000)
            }
          }}
          className={`flex items-center gap-space-sm px-space-md py-space-sm rounded-2xl glass-panel border shadow-lg text-xs font-semibold transition-all duration-fast ${TOAST_STYLES[item.type]}`}
        >
          {TOAST_ICONS[item.type]}
          <span className="flex-1">{item.message}</span>
          <button
            type="button"
            onClick={() => remove(item.id)}
            aria-label="Dismiss"
            className="text-text-subtle hover:text-text p-0.5 rounded transition-colors duration-fast"
          >
            <Icon icon={X} size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
