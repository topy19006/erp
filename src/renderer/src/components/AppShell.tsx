import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  BarChart3,
  Bell,
  BookOpen,
  Clock,
  Boxes,
  Columns3,
  DatabaseBackup,
  Download,
  Factory,
  KeyRound,
  Keyboard,
  Layers,
  LayoutDashboard,
  LogOut,
  Minus,
  Monitor,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Printer,
  Receipt,
  Scissors,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Sun,
  UserCheck,
  Users,
  X
} from 'lucide-react'
import type { AppSessionInfo, LicenseStatus } from '@shared/contracts'
import {
  CommandPalette,
  ShortcutsDialog,
  useGlobalShortcuts
} from '@renderer/components/ui/CommandPalette'
import { Badge } from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { Popover, Tooltip } from '@renderer/components/ui/Overlay'
import { formatClock, formatDateTime, localIsoDate } from '@renderer/lib/format'
import { useUiPrefsStore } from '@renderer/stores/uiPrefsStore'

/** Live wall-clock in the device time zone, refreshed every second. */
function LiveClock() {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div
      title={t('shell.localTime')}
      aria-label={t('shell.localTime')}
      className="hidden lg:flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-surface-muted/50 border border-border text-xs text-text-muted tabular-nums"
    >
      <Icon icon={Clock} size={13} className="text-text-subtle shrink-0" />
      <span dir="ltr">{formatClock(now)}</span>
      <span className="text-text-subtle" dir="ltr">
        {localIsoDate(now)}
      </span>
    </div>
  )
}

interface AppShellProps {
  session: AppSessionInfo
  license: LicenseStatus
  onLogout: () => void
  children: ReactNode
}

interface NavItem {
  to: string
  label: string
  icon: ReactNode
  group: string
}

interface NavGroup {
  title: string
  items: NavItem[]
}

export function AppShell({ session, license, onLogout, children }: AppShellProps) {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, density, sidebarCollapsed, toggleTheme, toggleDensity, toggleSidebar } =
    useUiPrefsStore()
  const [cmdOpen, setCmdOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const alertsQuery = useQuery({
    queryKey: ['smart-alerts'],
    queryFn: () => window.api.getSmartAlerts(),
    refetchInterval: 60_000
  })
  const alerts = alertsQuery.data ?? []

  useGlobalShortcuts({
    onOpenCommandPalette: () => setCmdOpen(true),
    onOpenShortcutsHelp: () => setShortcutsOpen(true)
  })

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        toggleSidebar()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        toggleTheme()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleSidebar, toggleTheme])

  const navGroups = useMemo<NavGroup[]>(
    () => [
      {
        title: t('navGroups.production'),
        items: [
          {
            to: '/',
            label: t('nav.dashboard'),
            icon: <Icon icon={LayoutDashboard} size={17} />,
            group: t('navGroups.production')
          },
          {
            to: '/customers',
            label: t('nav.customers'),
            icon: <Icon icon={Users} size={17} />,
            group: t('navGroups.production')
          },
          {
            to: '/orders',
            label: t('nav.orders'),
            icon: <Icon icon={Factory} size={17} />,
            group: t('navGroups.production')
          },
          {
            to: '/sewing',
            label: t('nav.sewing'),
            icon: <Icon icon={Scissors} size={17} />,
            group: t('navGroups.production')
          },
          {
            to: '/silk-screen',
            label: t('nav.silkScreen'),
            icon: <Icon icon={Layers} size={17} />,
            group: t('navGroups.production')
          },
          {
            to: '/dtf',
            label: t('nav.dtf'),
            icon: <Icon icon={Printer} size={17} />,
            group: t('navGroups.production')
          },
          {
            to: '/lc',
            label: t('nav.lc'),
            icon: <Icon icon={Scissors} size={17} />,
            group: t('navGroups.production')
          }
        ]
      },
      {
        title: t('navGroups.inventoryFinance'),
        items: [
          {
            to: '/inventory',
            label: t('nav.inventory'),
            icon: <Icon icon={Boxes} size={17} />,
            group: t('navGroups.inventoryFinance')
          },
          {
            to: '/accounting',
            label: t('nav.accounting'),
            icon: <Icon icon={BookOpen} size={17} />,
            group: t('navGroups.inventoryFinance')
          },
          {
            to: '/expenses',
            label: t('nav.expenses'),
            icon: <Icon icon={Receipt} size={17} />,
            group: t('navGroups.inventoryFinance')
          },
          {
            to: '/reports',
            label: t('nav.reports'),
            icon: <Icon icon={BarChart3} size={17} />,
            group: t('navGroups.inventoryFinance')
          }
        ]
      },
      {
        title: t('navGroups.hr'),
        items: [
          {
            to: '/hr',
            label: t('nav.hr'),
            icon: <Icon icon={UserCheck} size={17} />,
            group: t('navGroups.hr')
          }
        ]
      },
      {
        title: t('navGroups.system'),
        items: [
          {
            to: '/settings',
            label: t('nav.settings'),
            icon: <Icon icon={Settings} size={17} />,
            group: t('navGroups.system')
          },
          ...(session.role === 'admin'
            ? [
                {
                  to: '/users',
                  label: t('nav.users'),
                  icon: <Icon icon={ShieldCheck} size={17} />,
                  group: t('navGroups.system')
                }
              ]
            : []),
          {
            to: '/update',
            label: t('nav.update'),
            icon: <Icon icon={Download} size={17} />,
            group: t('navGroups.system')
          },
          {
            to: '/license',
            label: t('nav.license'),
            icon: <Icon icon={KeyRound} size={17} />,
            group: t('navGroups.system')
          }
        ]
      }
    ],
    [session.role, t]
  )

  const currentNav = useMemo(() => {
    const all = navGroups.flatMap((g) => g.items)
    return (
      all.find((item) => item.to === location.pathname) ?? {
        label: location.pathname === '/ui-gallery' ? 'UI Gallery' : t('nav.dashboard'),
        group: t('navGroups.system')
      }
    )
  }, [location.pathname, navGroups, t])

  const lastBackupText = session.lastBackupAt
    ? formatDateTime(session.lastBackupAt)
    : t('app.noBackupYet')

  const userInitial = (
    session.fullName.trim().charAt(0) ||
    session.username.trim().charAt(0) ||
    'U'
  ).toUpperCase()

  return (
    <div className="min-h-screen bg-background ambient-mesh text-text overflow-x-hidden" dir="rtl">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:right-2 focus:z-toast focus:px-3 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-on-primary focus:text-xs focus:font-semibold"
      >
        {t('shell.skipToContent')}
      </a>

      {/* Slim Frosted Top Bar (44px — Simplified Spotlight & Controls) */}
      <header className="no-print fixed top-0 inset-x-0 h-11 z-header glass-panel border-b border-border/60 text-text flex items-center justify-between px-space-md gap-space-sm">
        {/* Brand + Current Page */}
        <div className="flex items-center gap-space-sm min-w-0">
          <button
            type="button"
            onClick={toggleSidebar}
            title={t('shell.toggleSidebar')}
            aria-label={t('shell.toggleSidebar')}
            aria-expanded={!sidebarCollapsed}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast"
          >
            <Icon icon={sidebarCollapsed ? PanelRightOpen : PanelRightClose} size={16} />
          </button>
          <div className="w-6 h-6 rounded-lg banking-hero font-bold text-xs flex items-center justify-center shrink-0">
            A
          </div>
          <nav
            aria-label={t('shell.breadcrumb')}
            className="flex items-center gap-1.5 text-xs min-w-0"
          >
            <span className="font-bold text-text truncate">{currentNav.label}</span>
          </nav>
        </div>

        {/* Global Search (Prominent Spotlight Pill Trigger) */}
        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          aria-label={t('shell.searchPlaceholder')}
          className="h-7 w-64 lg:w-80 max-w-full px-space-md rounded-full bg-surface-muted/60 hover:bg-surface-muted border border-border/70 flex items-center justify-between gap-2 text-xs text-text-muted transition-all duration-fast"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Icon icon={Search} size={13} className="text-text-subtle shrink-0" />
            <span className="truncate">{t('shell.searchPlaceholder')}</span>
          </span>
          <kbd dir="ltr" className="px-1.5 py-0.5 rounded-full bg-surface text-xs text-text-subtle border border-border shrink-0">
            Ctrl+K
          </kbd>
        </button>

        {/* Utilities + Window Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <LiveClock />
          <div
            title={t('app.lastBackup', { time: lastBackupText })}
            className="hidden xl:flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-surface-muted/50 border border-border text-xs text-text-muted tabular-nums"
          >
            <Icon
              icon={DatabaseBackup}
              size={13}
              className={session.lastBackupAt ? 'text-success' : 'text-warning'}
            />
            <span>{session.lastBackupAt ? lastBackupText : t('app.noBackupYet')}</span>
          </div>

          <Popover
            align="end"
            trigger={
              <button
                type="button"
                title={t('shell.notifications')}
                aria-label={t('shell.notifications')}
                className="relative w-7 h-7 rounded-lg flex items-center justify-center hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast"
              >
                <Icon icon={Bell} size={15} />
                {alerts.length > 0 && (
                  <span className="absolute -top-0.5 -left-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-danger text-on-danger text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {alerts.length > 9 ? '9+' : alerts.length}
                  </span>
                )}
              </button>
            }
          >
            <div className="w-72 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-border pb-1.5">
                <span className="text-xs font-bold text-text">{t('shell.notifications')}</span>
                {alerts.length > 0 && (
                  <Badge tone="danger">{alerts.length}</Badge>
                )}
              </div>
              {alerts.length === 0 ? (
                <p className="text-xs text-text-subtle py-2">{t('shell.noNotifications')}</p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-border flex flex-col">
                  {alerts.map((alert) => {
                    const typeLabel =
                      alert.type === 'overdue_order'
                        ? t('shell.alertOverdueOrder')
                        : alert.type === 'low_stock'
                          ? t('shell.alertLowStock')
                          : t('shell.alertUnpaidInvoice')
                    return (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => navigate(alert.route)}
                        className="w-full text-right py-2 px-1.5 rounded-lg hover:bg-surface-subtle transition-colors flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex flex-col gap-0.5">
                          <span className="text-xs font-semibold text-text truncate">
                            {alert.title}
                          </span>
                          <span className="text-xs text-text-subtle truncate tabular-nums">
                            {alert.subtitle}
                          </span>
                        </div>
                        <Badge tone={alert.severity}>{typeLabel}</Badge>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </Popover>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title={t('shell.shortcutsTitle')}
            aria-label={t('shell.shortcutsTitle')}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast"
          >
            <Icon icon={Keyboard} size={15} />
          </button>

          <button
            type="button"
            onClick={toggleDensity}
            title={
              density === 'comfortable'
                ? t('shell.densityCompact')
                : t('shell.densityComfortable')
            }
            aria-label={
              density === 'comfortable'
                ? t('shell.densityCompact')
                : t('shell.densityComfortable')
            }
            className="h-7 px-2 rounded-lg flex items-center gap-1 hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast text-xs"
          >
            <Icon icon={Columns3} size={13} />
            <span className="hidden lg:inline">
              {density === 'comfortable'
                ? t('shell.densityComfortableLabel')
                : t('shell.densityCompactLabel')}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            title={
              theme === 'light'
                ? t('shell.themeDark')
                : theme === 'dark'
                  ? t('shell.themeSystem')
                  : t('shell.themeLight')
            }
            aria-label={
              theme === 'light'
                ? t('shell.themeDark')
                : theme === 'dark'
                  ? t('shell.themeSystem')
                  : t('shell.themeLight')
            }
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast"
          >
            {theme === 'light' ? (
              <Icon icon={Moon} size={14} />
            ) : theme === 'dark' ? (
              <Icon icon={Sun} size={14} />
            ) : (
              <Icon icon={Monitor} size={14} />
            )}
          </button>

          <div className="w-px h-4 bg-border-strong mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => window.windowControls.minimize()}
            title={t('app.minimize')}
            aria-label={t('app.minimize')}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast"
          >
            <Icon icon={Minus} size={14} />
          </button>
          <button
            type="button"
            onClick={() => window.windowControls.maximize()}
            title={t('app.maximize')}
            aria-label={t('app.maximize')}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-surface-muted/70 text-text-muted hover:text-text transition-colors duration-fast"
          >
            <Icon icon={Square} size={12} />
          </button>
          <button
            type="button"
            onClick={() => window.windowControls.close()}
            title={t('app.close')}
            aria-label={t('app.close')}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-danger text-text-muted hover:text-on-danger transition-colors duration-fast"
          >
            <Icon icon={X} size={14} />
          </button>
        </div>
      </header>

      {/* Collapsible Floating Frosted Right Sidebar (RTL) */}
      <aside
        className={`no-print fixed right-2.5 top-[52px] bottom-8 rounded-2xl glass-panel border border-border shadow-sm z-sidebar flex flex-col justify-between overflow-y-auto transition-all duration-normal ease-spring ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="flex flex-col">
          {/* Prominent User Profile Header (iOS / Banking Style) */}
          <div className="p-space-sm border-b border-border/70 flex items-center gap-space-sm">
            <div
              className={`w-9 h-9 rounded-full banking-hero flex items-center justify-center text-sm font-bold shrink-0 ${
                sidebarCollapsed ? 'mx-auto' : ''
              }`}
            >
              {userInitial}
            </div>
            {!sidebarCollapsed && (
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-xs font-bold text-text truncate">{session.fullName}</span>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <Badge tone="info">{t(`roles.${session.role}`)}</Badge>
                </div>
              </div>
            )}
          </div>

          <div className="p-space-sm flex flex-col gap-space-md">
            <nav
              className="flex flex-col gap-space-md"
              aria-label={t('shell.mainNavigation')}
            >
              {navGroups.map((group) => (
                <div key={group.title} className="flex flex-col gap-0.5">
                  {!sidebarCollapsed && (
                    <div className="px-space-sm pb-1 text-xs text-text-subtle font-semibold">
                      {group.title}
                    </div>
                  )}
                  {group.items.map((item) => {
                    const link = (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.to === '/'}
                        className={({ isActive }) =>
                          `relative flex items-center gap-space-sm px-space-sm h-9 rounded-xl transition-all duration-fast ease-spring active:scale-[0.98] ${
                            sidebarCollapsed ? 'justify-center' : ''
                          } ${
                            isActive
                              ? 'bg-primary text-on-primary font-semibold shadow-sm'
                              : 'text-text-muted hover:bg-surface-muted/60 hover:text-text font-medium'
                          }`
                        }
                      >
                        <span className="shrink-0">{item.icon}</span>
                        {!sidebarCollapsed && (
                          <span className="text-sm truncate">{item.label}</span>
                        )}
                      </NavLink>
                    )
                    return sidebarCollapsed ? (
                      <Tooltip key={item.to} content={item.label}>
                        {link}
                      </Tooltip>
                    ) : (
                      link
                    )
                  })}
                </div>
              ))}
            </nav>
          </div>
        </div>

        {/* Footer: Customer + Logout Pill */}
        <div className="p-space-sm border-t border-border/70 flex flex-col gap-space-xs">
          {!sidebarCollapsed && license.customerName && (
            <div className="flex items-center justify-between text-xs text-text-subtle px-space-xs pb-1 gap-2">
              <span className="shrink-0">{t('license.customerLabel')}:</span>
              <span className="font-semibold text-text truncate">{license.customerName}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onLogout}
            title={t('common.logout')}
            aria-label={t('common.logout')}
            className={`h-8 px-space-sm rounded-full flex items-center gap-space-sm text-danger hover:bg-danger-container transition-colors duration-fast text-xs font-semibold ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
          >
            <Icon icon={LogOut} size={15} mirrorInRtl />
            {!sidebarCollapsed && <span>{t('common.logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content (min-w-0 + overflow-x-hidden prevents page-level horizontal scroll at 1366x768) */}
      <div
        className={`print-reset-pad min-w-0 transition-all duration-normal ease-spring ${
          sidebarCollapsed ? 'pr-[84px]' : 'pr-[260px]'
        }`}
      >
        <main
          id="main-content"
          tabIndex={-1}
          className="relative pt-12 pb-8 min-h-screen w-full max-w-full overflow-x-hidden px-space-lg outline-none"
        >
          {license.status === 'grace_period' && (
            <div className="no-print mt-space-md mb-space-sm rounded-2xl bg-warning-container text-on-warning-container border border-warning/30 px-space-md py-space-sm text-xs font-bold">
              {t('license.graceBanner', { days: license.graceDaysRemaining ?? 1 })}
            </div>
          )}
          <div key={location.pathname} className="py-space-md animate-route-enter">
            {children}
          </div>
        </main>
      </div>

      {/* Slim Frosted Status Bar (24px) */}
      <footer className="no-print fixed bottom-0 inset-x-0 h-6 glass-panel z-header flex items-center justify-between px-space-md border-t border-border text-xs tabular-nums">
        <div className="flex items-center gap-space-sm text-text-muted">
          <span className="inline-flex items-center gap-1.5 text-text font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-success" />
            <span>{t('app.dbConnected')}</span>
          </span>
          <span className="text-border-strong">|</span>
          <span>v{session.appVersion}</span>
        </div>
        <div className="text-text-subtle truncate">
          {t('app.lastBackup', { time: lastBackupText })}
        </div>
      </footer>

      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  )
}
