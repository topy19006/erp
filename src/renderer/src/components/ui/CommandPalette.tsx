import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  BarChart3,
  BookOpen,
  Boxes,
  Columns3,
  CornerDownLeft,
  Factory,
  Keyboard,
  Layers,
  LayoutDashboard,
  Moon,
  Printer,
  Receipt,
  Scissors,
  Search,
  Settings,
  UserCheck,
  Users
} from 'lucide-react'
import { useUiPrefsStore } from '@renderer/stores/uiPrefsStore'
import { Icon } from './Icon'
import { Modal } from './Modal'

export interface CommandItem {
  id: string
  label: string
  category: string
  icon?: ReactNode
  shortcut?: string
  onSelect: () => void
}

export function useGlobalShortcuts({
  onOpenCommandPalette,
  onOpenShortcutsHelp
}: {
  onOpenCommandPalette: () => void
  onOpenShortcutsHelp: () => void
}) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenCommandPalette()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('app:shortcut-new'))
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('app:shortcut-save'))
        return
      }

      if (!isEditable && (e.key === '?' || (e.shiftKey && e.key === '/'))) {
        e.preventDefault()
        onOpenShortcutsHelp()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onOpenCommandPalette, onOpenShortcutsHelp])
}

export function CommandPalette({
  open,
  onOpenChange,
  onOpenShortcuts
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenShortcuts: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { toggleTheme, toggleDensity, toggleSidebar } = useUiPrefsStore()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const commands = useMemo<CommandItem[]>(() => {
    const go = (path: string) => () => {
      navigate(path)
      onOpenChange(false)
    }

    const navCategory = t('command.categoryNav')
    const actCategory = t('command.categoryActions')

    return [
      { id: 'nav-dash', label: t('nav.dashboard'), category: navCategory, icon: <Icon icon={LayoutDashboard} size={15} />, onSelect: go('/') },
      { id: 'nav-cust', label: t('nav.customers'), category: navCategory, icon: <Icon icon={Users} size={15} />, onSelect: go('/customers') },
      { id: 'nav-orders', label: t('nav.orders'), category: navCategory, icon: <Icon icon={Factory} size={15} />, onSelect: go('/orders') },
      { id: 'nav-sewing', label: t('nav.sewing'), category: navCategory, icon: <Icon icon={Scissors} size={15} />, onSelect: go('/sewing') },
      { id: 'nav-silk', label: t('nav.silkScreen'), category: navCategory, icon: <Icon icon={Layers} size={15} />, onSelect: go('/silk-screen') },
      { id: 'nav-dtf', label: t('nav.dtf'), category: navCategory, icon: <Icon icon={Printer} size={15} />, onSelect: go('/dtf') },
      { id: 'nav-inv', label: t('nav.inventory'), category: navCategory, icon: <Icon icon={Boxes} size={15} />, onSelect: go('/inventory') },
      { id: 'nav-acc', label: t('nav.accounting'), category: navCategory, icon: <Icon icon={BookOpen} size={15} />, onSelect: go('/accounting') },
      { id: 'nav-exp', label: t('nav.expenses'), category: navCategory, icon: <Icon icon={Receipt} size={15} />, onSelect: go('/expenses') },
      { id: 'nav-hr', label: t('nav.hr'), category: navCategory, icon: <Icon icon={UserCheck} size={15} />, onSelect: go('/hr') },
      { id: 'nav-rep', label: t('nav.reports'), category: navCategory, icon: <Icon icon={BarChart3} size={15} />, onSelect: go('/reports') },
      { id: 'nav-set', label: t('nav.settings'), category: navCategory, icon: <Icon icon={Settings} size={15} />, onSelect: go('/settings') },
      {
        id: 'act-theme',
        label: t('command.actTheme'),
        category: actCategory,
        icon: <Icon icon={Moon} size={15} />,
        shortcut: 'Ctrl+D',
        onSelect: () => {
          toggleTheme()
          onOpenChange(false)
        }
      },
      {
        id: 'act-density',
        label: t('command.actDensity'),
        category: actCategory,
        icon: <Icon icon={Columns3} size={15} />,
        onSelect: () => {
          toggleDensity()
          onOpenChange(false)
        }
      },
      {
        id: 'act-sidebar',
        label: t('command.actSidebar'),
        category: actCategory,
        shortcut: 'Ctrl+B',
        onSelect: () => {
          toggleSidebar()
          onOpenChange(false)
        }
      },
      {
        id: 'act-help',
        label: t('command.actHelp'),
        category: actCategory,
        icon: <Icon icon={Keyboard} size={15} />,
        shortcut: '?',
        onSelect: () => {
          onOpenChange(false)
          onOpenShortcuts()
        }
      }
    ]
  }, [navigate, onOpenChange, onOpenShortcuts, t, toggleDensity, toggleSidebar, toggleTheme])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commands
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)
    )
  }, [commands, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query, open])

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-glass-backdrop backdrop-blur-md z-modal" />
        <Dialog.Content
          dir="rtl"
          aria-describedby={undefined}
          className="fixed top-[16%] left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-xl glass-panel rounded-2xl border shadow-lg overflow-hidden z-modal animate-modal-enter"
        >
          <Dialog.Title className="sr-only">{t('command.title')}</Dialog.Title>
          <div className="flex items-center gap-space-sm px-space-md border-b border-border">
            <Icon icon={Search} size={16} className="text-text-subtle shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActiveIndex((i) => Math.min(filtered.length - 1, i + 1))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActiveIndex((i) => Math.max(0, i - 1))
                } else if (e.key === 'Enter' && filtered[activeIndex]) {
                  e.preventDefault()
                  filtered[activeIndex].onSelect()
                }
              }}
              placeholder={t('command.placeholder')}
              aria-label={t('command.placeholder')}
              className="h-12 w-full bg-transparent text-sm text-text placeholder:text-text-subtle outline-none"
            />
            <kbd className="px-1.5 py-0.5 rounded bg-surface-subtle border border-border text-xs text-text-subtle">
              Esc
            </kbd>
          </div>

          <div
            role="listbox"
            aria-label={t('command.title')}
            className="max-h-80 overflow-y-auto p-space-sm flex flex-col gap-0.5"
          >
            {filtered.length === 0 ? (
              <div className="py-8 text-center text-xs text-text-subtle">
                {t('command.noResults')}
              </div>
            ) : (
              filtered.map((cmd, idx) => (
                <button
                  key={cmd.id}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={cmd.onSelect}
                  className={`w-full flex items-center justify-between gap-space-sm px-space-md py-2 rounded-lg text-sm transition-colors duration-fast ${
                    idx === activeIndex
                      ? 'bg-primary-container text-on-primary-container font-semibold'
                      : 'text-text hover:bg-surface-subtle'
                  }`}
                >
                  <span className="flex items-center gap-space-sm min-w-0">
                    <span className="text-text-subtle shrink-0">{cmd.icon}</span>
                    <span className="truncate">{cmd.label}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-text-subtle">{cmd.category}</span>
                    {cmd.shortcut ? (
                      <kbd className="px-1.5 py-0.5 rounded bg-surface-subtle border border-border text-xs text-text-muted tabular-nums">
                        {cmd.shortcut}
                      </kbd>
                    ) : (
                      idx === activeIndex && (
                        <Icon icon={CornerDownLeft} size={13} className="text-primary" />
                      )
                    )}
                  </span>
                </button>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function ShortcutsDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const shortcuts = [
    { keys: 'Ctrl + K', desc: t('command.shortcutK') },
    { keys: 'Ctrl + B', desc: t('command.shortcutB') },
    { keys: 'Ctrl + D', desc: t('command.shortcutD') },
    { keys: 'Ctrl + N', desc: t('command.shortcutN') },
    { keys: 'Ctrl + S', desc: t('command.shortcutS') },
    { keys: 'Esc', desc: t('command.shortcutEsc') },
    { keys: '?', desc: t('command.shortcutHelp') }
  ]

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('command.shortcutsModalTitle')}
      description={t('command.shortcutsModalDesc')}
    >
      <div className="divide-y divide-border">
        {shortcuts.map((s) => (
          <div key={s.keys} className="py-2.5 flex items-center justify-between gap-space-md">
            <span className="text-sm text-text">{s.desc}</span>
            <kbd
              dir="ltr"
              className="px-2 py-1 rounded-md bg-surface-subtle border border-border-strong text-xs font-semibold text-text tabular-nums"
            >
              {s.keys}
            </kbd>
          </div>
        ))}
      </div>
    </Modal>
  )
}
