import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { BarChart3, Bell, BookOpen, Boxes, Calculator, CalendarRange, ClipboardList, Columns3, DatabaseBackup, Download, Factory, Gauge, History, KeyRound, Keyboard, LayoutDashboard, LayoutGrid, LogOut, Minus, Monitor, Moon, Printer, Receipt, Scissors, Search, Settings, ShieldCheck, ShoppingCart, Square, Sun, TrendingUp, UserCheck, Users, X } from 'lucide-react'
import type { AppSessionInfo, LicenseStatus } from '@shared/contracts'
import {
  CommandPalette,
  ShortcutsDialog,
  useGlobalShortcuts
} from '@renderer/components/ui/CommandPalette'
import { Badge } from '@renderer/components/ui/Feedback'
import { BrandLockup, BrandMark } from '@renderer/components/ui/Brand'
import { Icon } from '@renderer/components/ui/Icon'
import { Popover, Tooltip } from '@renderer/components/ui/Overlay'
import { formatDateTime } from '@renderer/lib/format'
import { hydrateThemeFromSettings, useUiPrefsStore } from '@renderer/stores/uiPrefsStore'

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
  count?: number
}

export function AppShell({ session, license, onLogout, children }: AppShellProps) {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, density, toggleTheme, toggleDensity } = useUiPrefsStore()
  const [cmdOpen, setCmdOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const alertsQuery = useQuery({
    queryKey: ['smart-alerts'],
    queryFn: () => window.api.getSmartAlerts(),
    refetchInterval: 60_000
  })
  const alerts = alertsQuery.data ?? []

  /** Counters shown next to the top tabs — read-only aggregates of existing queries. */
  const countsQuery = useQuery({
    queryKey: ['nav-counts'],
    queryFn: async () => {
      const [dashboard, invoices, employees, items] = await Promise.all([
        window.api.getDashboard(1),
        window.api.listInvoices(),
        window.api.listEmployees(),
        window.api.listItems()
      ])
      return {
        orders: dashboard.kpis.openOrdersCount,
        invoices: invoices.filter((inv) => inv.status === 'issued' && inv.remainingInt > 0).length,
        employees: employees.filter((emp) => emp.status !== 'terminated').length,
        items: items.length
      }
    },
    refetchInterval: 120_000,
    staleTime: 60_000
  })
  const counts = countsQuery.data

  useGlobalShortcuts({
    onOpenCommandPalette: () => setCmdOpen(true),
    onOpenShortcutsHelp: () => setShortcutsOpen(true)
  })

  useEffect(() => {
    void hydrateThemeFromSettings()
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        toggleTheme()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleTheme])

  const primaryTabs = useMemo<NavItem[]>(
    () => [
      {
        to: '/',
        label: t('nav.dashboard'),
        icon: <Icon icon={LayoutDashboard} size={16} />,
        group: 'primary'
      },
      {
        to: '/orders',
        label: t('nav.orders'),
        icon: <Icon icon={Factory} size={16} />,
        count: counts?.orders,
        group: 'primary'
      },
      {
        to: '/inventory',
        label: t('nav.inventory'),
        icon: <Icon icon={Boxes} size={16} />,
        count: counts?.items,
        group: 'primary'
      },
      {
        to: '/accounting',
        label: t('nav.invoices'),
        icon: <Icon icon={Receipt} size={16} />,
        count: counts?.invoices,
        group: 'primary'
      },
      {
        to: '/hr',
        label: t('nav.hr'),
        icon: <Icon icon={UserCheck} size={16} />,
        count: counts?.employees,
        group: 'primary'
      },
      {
        to: '/customers',
        label: t('nav.customers'),
        icon: <Icon icon={Users} size={16} />,
        group: 'primary'
      }
    ],
    [t, counts]
  )

  /** كل شاشات النظام، مرتبة في مجموعات واضحة تُفتح من زر «الأقسام» في الشريط العلوي. */
  const navSections = useMemo(() => {
    const item = (to: string, label: string, icon: ReactNode): NavItem => ({
      to,
      label,
      icon,
      group: 'sections'
    })
    return [
      {
        id: 'production',
        label: t('shell.sectionProduction'),
        items: [
          item('/orders', t('nav.orders'), <Icon icon={Factory} size={17} />),
          item('/sales-orders', t('nav.salesOrders'), <Icon icon={ShoppingCart} size={17} />),
          item('/machine-schedule', t('nav.machineSchedule'), <Icon icon={CalendarRange} size={17} />),
          item('/silk-screen', t('nav.silkScreen'), <Icon icon={BookOpen} size={17} />),
          item('/dtf', t('nav.dtf'), <Icon icon={Printer} size={17} />),
          item('/lc', t('nav.lc'), <Icon icon={Scissors} size={17} />),
          item('/sewing', t('nav.sewing'), <Icon icon={Scissors} size={17} />),
          item('/costing', t('nav.costing'), <Icon icon={Calculator} size={17} />),
          item('/work-centers', t('nav.workCenters'), <Icon icon={Gauge} size={17} />),
          item('/recipe-operations', t('nav.recipeOperations'), <Icon icon={Calculator} size={17} />),
          item('/price-matrix', t('nav.priceMatrix'), <Icon icon={Calculator} size={17} />),
          item('/price-levels', t('nav.priceLevels'), <Icon icon={Calculator} size={17} />),
          item('/units', t('nav.units'), <Icon icon={Calculator} size={17} />),
          item('/workshop-floor', t('nav.workshopFloor'), <Icon icon={ClipboardList} size={17} />),
          item('/silk-forecast', t('nav.silkForecast'), <Icon icon={Boxes} size={17} />)
        ]
      },
      {
        id: 'finance',
        label: t('shell.sectionFinance'),
        items: [
          item('/accounting', t('nav.accounting'), <Icon icon={Receipt} size={17} />),
          item('/expenses', t('nav.expenses'), <Icon icon={Receipt} size={17} />),
          item('/reports', t('nav.reports'), <Icon icon={BarChart3} size={17} />),
          item('/daily-brief', t('nav.dailyBrief'), <Icon icon={ClipboardList} size={17} />),
          item('/profitability', t('nav.profitability'), <Icon icon={TrendingUp} size={17} />)
        ]
      },
      {
        id: 'master',
        label: t('shell.sectionMaster'),
        items: [
          item('/customers', t('nav.customers'), <Icon icon={Users} size={17} />),
          item('/inventory', t('nav.inventory'), <Icon icon={Boxes} size={17} />)
        ]
      },
      {
        id: 'system',
        label: t('shell.sectionSystem'),
        items: [
          item('/settings', t('nav.settings'), <Icon icon={Settings} size={17} />),
          ...(session.role === 'admin'
            ? [item('/network', t('nav.network'), <Icon icon={Monitor} size={17} />)]
            : []),
          ...(session.role === 'admin'
            ? [item('/users', t('nav.users'), <Icon icon={ShieldCheck} size={17} />)]
            : []),
          ...(session.role === 'admin' || session.role === 'manager'
            ? [item('/audit-log', t('nav.auditLog'), <Icon icon={History} size={17} />)]
            : []),
          item('/update', t('nav.update'), <Icon icon={Download} size={17} />),
          item('/license', t('nav.license'), <Icon icon={KeyRound} size={17} />)
        ]
      }
    ]
  }, [session.role, t])

  const lastBackupText = session.lastBackupAt
    ? formatDateTime(session.lastBackupAt)
    : t('app.noBackupYet')

  const userInitial = (
    session.fullName.trim().charAt(0) ||
    session.username.trim().charAt(0) ||
    'U'
  ).toUpperCase()

  const sectionsActive = !primaryTabs.some((item) => item.to === location.pathname)

  function navPillClass(isActive: boolean) {
    return `relative inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-[13px] whitespace-nowrap transition-colors duration-fast ${
      isActive
        ? 'sys-nav-active font-semibold'
        : 'text-text-muted hover:text-text hover:bg-surface-muted/60 border border-transparent font-medium'
    }`
  }

  return (
    <div className="min-h-screen bg-background text-text" dir="rtl">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:right-2 focus:z-toast focus:px-3 focus:py-2 focus:rounded-full focus:bg-primary focus:text-on-primary focus:text-xs focus:font-semibold"
      >
        {t('shell.skipToContent')}
      </a>

      {/* Floating top tab bar — brand · tabs with counters · search · alerts · account */}
      <header className="no-print sticky top-0 z-header px-4 pt-3 pb-2 bg-background/85 backdrop-blur-md">
        <div className="mx-auto w-full max-w-[1680px]">
          <div className="sys-card rounded-full h-[var(--tabbar-h)] px-2.5 flex items-center gap-2">
            {/* Brand */}
            <div className="flex items-center gap-2 pr-1.5 shrink-0">
              <BrandLockup height={32} className="hidden sm:block" />
              <BrandMark size={26} className="sm:hidden" />
            </div>

            <span className="hidden xl:block w-px h-6 bg-border shrink-0" aria-hidden="true" />

            {/* Primary tabs */}
            <nav
              className="hidden lg:flex items-center gap-0.5 shrink-0"
              aria-label={t('shell.mainNavigation')}
            >
              {primaryTabs.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.to === '/'}>
                  {({ isActive }) => (
                    <span className={navPillClass(isActive)}>
                      {item.label}
                      {typeof item.count === 'number' && (
                        <span className="sys-nav-count text-[12px] tabular-nums text-text-subtle">
                          {item.count}
                        </span>
                      )}
                    </span>
                  )}
                </NavLink>
              ))}
            </nav>

            {/* الأقسام — كل الشاشات في مجموعات واضحة */}
            <Popover
              align="end"
              trigger={
                <button
                  type="button"
                  title={t('shell.sections')}
                  aria-label={t('shell.sections')}
                  className={navPillClass(sectionsActive)}
                >
                  <Icon icon={LayoutGrid} size={16} />
                  <span className="hidden md:inline">{t('shell.sections')}</span>
                </button>
              }
            >
              <div className="w-[22rem] max-h-[80vh] overflow-y-auto flex flex-col gap-1.5 p-1">
                {navSections.map((section) => (
                  <div key={section.id} className="flex flex-col">
                    <div className="px-3 pt-1.5 pb-1 text-[11px] font-bold tracking-wide text-text-subtle">
                      {section.label}
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {section.items.map((item) => (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          onClick={() => undefined}
                          className={({ isActive }) =>
                            `flex items-center gap-3 h-9 px-3 rounded-xl text-[14px] transition-colors duration-fast ${
                              isActive
                                ? 'bg-surface-muted text-text font-semibold'
                                : 'text-text-muted hover:bg-surface-subtle hover:text-text'
                            }`
                          }
                        >
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                        </NavLink>
                      ))}
                    </div>
                    {section.id !== 'system' && (
                      <span className="h-px bg-border mx-2 mt-2" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>
            </Popover>

            <div className="flex-1" />

            {/* Search */}
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label={t('shell.searchPlaceholder')}
              className="hidden xl:flex h-9 w-64 shrink-0 items-center justify-between gap-2 px-3 rounded-full bg-surface-muted/60 hover:bg-surface-muted border border-border text-[13px] text-text-subtle transition-colors duration-fast"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Icon icon={Search} size={14} className="shrink-0" />
                <span className="truncate">{t('shell.searchPlaceholder')}</span>
              </span>
              <kbd
                dir="ltr"
                className="px-1.5 py-0.5 rounded-md bg-surface border border-border text-[11px] shrink-0"
              >
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label={t('shell.searchPlaceholder')}
              className="xl:hidden w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-text-muted hover:bg-surface-muted/60 transition-colors duration-fast"
            >
              <Icon icon={Search} size={16} />
            </button>

            {/* Alerts */}
            <Popover
              align="end"
              trigger={
                <button
                  type="button"
                  title={t('shell.notifications')}
                  aria-label={t('shell.notifications')}
                  className="relative w-9 h-9 rounded-full flex items-center justify-center text-text-muted hover:text-text hover:bg-surface-muted/60 transition-colors duration-fast"
                >
                  <Icon icon={Bell} size={16} />
                  {alerts.length > 0 && (
                    <span className="absolute top-1.5 left-1.5 w-2 h-2 rounded-full bg-danger" />
                  )}
                </button>
              }
            >
              <div className="w-72 flex flex-col gap-2">
                <div className="flex items-center justify-between border-b border-border pb-1.5">
                  <span className="text-xs font-bold text-text">{t('shell.notifications')}</span>
                  {alerts.length > 0 && <Badge tone="danger">{alerts.length}</Badge>}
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
                            : alert.type === 'cheque_due'
                              ? t('shell.alertChequeDue')
                              : alert.type === 'collection_due'
                                ? t('shell.alertCollectionDue')
                                : alert.type === 'maintenance_due'
                                  ? t('shell.alertMaintenanceDue')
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

            {/* Density */}
            <Tooltip
              content={
                density === 'comfortable'
                  ? t('shell.densityCompact')
                  : t('shell.densityComfortable')
              }
            >
              <button
                type="button"
                onClick={toggleDensity}
                aria-label={
                  density === 'comfortable'
                    ? t('shell.densityCompact')
                    : t('shell.densityComfortable')
                }
                className="hidden lg:flex w-9 h-9 rounded-full items-center justify-center text-text-muted hover:text-text hover:bg-surface-muted/60 transition-colors duration-fast"
              >
                <Icon icon={Columns3} size={15} />
              </button>
            </Tooltip>

            {/* Theme */}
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
              className="w-9 h-9 rounded-full flex items-center justify-center text-text-muted hover:text-text hover:bg-surface-muted/60 transition-colors duration-fast"
            >
              {theme === 'light' ? (
                <Icon icon={Moon} size={15} />
              ) : theme === 'dark' ? (
                <Icon icon={Sun} size={15} />
              ) : (
                <Icon icon={Monitor} size={15} />
              )}
            </button>

            {/* Account */}
            <Popover
              align="end"
              trigger={
                <button
                  type="button"
                  className="flex items-center gap-2 h-9 pl-2.5 pr-1 rounded-full hover:bg-surface-muted/60 transition-colors duration-fast"
                >
                  <span className="w-7 h-7 rounded-full bg-[#0f172a] text-white text-[12px] font-bold flex items-center justify-center shrink-0">
                    {userInitial}
                  </span>
                  <span className="hidden xl:flex flex-col items-start leading-tight max-w-32">
                    <span className="text-[12px] font-semibold truncate max-w-32">
                      {session.fullName}
                    </span>
                    <span className="text-[11px] text-text-subtle">
                      {t(`roles.${session.role}`)}
                    </span>
                  </span>
                </button>
              }
            >
              <div className="w-60 flex flex-col gap-1">
                <div className="pb-2 border-b border-border flex flex-col gap-0.5">
                  <span className="text-[13px] font-semibold text-text">{session.fullName}</span>
                  <span className="text-[12px] text-text-subtle">{t(`roles.${session.role}`)}</span>
                  {license.customerName && (
                    <span className="text-[12px] text-text-subtle truncate">
                      {license.customerName}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  className="flex items-center gap-2 h-9 px-2 rounded-lg text-[13px] text-text-muted hover:bg-surface-subtle hover:text-text"
                >
                  <Icon icon={Keyboard} size={15} />
                  {t('shell.shortcutsTitle')}
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="flex items-center gap-2 h-9 px-2 rounded-lg text-[13px] font-semibold text-danger hover:bg-danger-container"
                >
                  <Icon icon={LogOut} size={15} mirrorInRtl />
                  {t('common.logout')}
                </button>
              </div>
            </Popover>

            <span className="w-px h-6 bg-border shrink-0" aria-hidden="true" />

            {/* Window controls */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => window.windowControls.minimize()}
                title={t('app.minimize')}
                aria-label={t('app.minimize')}
                className="w-8 h-8 rounded-full flex items-center justify-center text-text-muted hover:bg-surface-muted/70 hover:text-text transition-colors duration-fast"
              >
                <Icon icon={Minus} size={14} />
              </button>
              <button
                type="button"
                onClick={() => window.windowControls.maximize()}
                title={t('app.maximize')}
                aria-label={t('app.maximize')}
                className="w-8 h-8 rounded-full flex items-center justify-center text-text-muted hover:bg-surface-muted/70 hover:text-text transition-colors duration-fast"
              >
                <Icon icon={Square} size={12} />
              </button>
              <button
                type="button"
                onClick={() => window.windowControls.close()}
                title={t('app.close')}
                aria-label={t('app.close')}
                className="w-8 h-8 rounded-full flex items-center justify-center text-text-muted hover:bg-danger hover:text-on-danger transition-colors duration-fast"
              >
                <Icon icon={X} size={14} />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1680px] px-4 pb-12 pt-1 outline-none min-w-0 overflow-x-hidden"
      >
        {license.status === 'grace_period' && (
          <div className="no-print mt-2 mb-1 rounded-2xl bg-warning-container text-on-warning-container border border-warning/30 px-4 py-2 text-xs font-bold">
            {t('license.graceBanner', { days: license.graceDaysRemaining ?? 1 })}
          </div>
        )}
        <div key={location.pathname} className="pt-3 animate-route-enter">
          {children}
        </div>
      </main>

      {/* Slim status bar */}
      <footer className="no-print fixed bottom-0 inset-x-0 h-7 bg-surface border-t border-border flex items-center justify-between px-4 text-[11px] tabular-nums">
        <div className="flex items-center gap-2 text-text-muted">
          <span className="inline-flex items-center gap-1.5 text-text font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-success" />
            <span>{t('app.dbConnected')}</span>
            {/* اسم المحرك لاتيني: لازم dir=ltr عشان الأقواس ما تتقلبش */}
            <span dir="ltr" className="text-text-subtle">
              {t('app.dbEngine')}
            </span>
          </span>
          <span className="text-border-strong">|</span>
          <span>v{session.appVersion}</span>
        </div>
        <div className="flex items-center gap-1.5 text-text-subtle truncate">
          <Icon
            icon={DatabaseBackup}
            size={12}
            className={session.lastBackupAt ? 'text-success' : 'text-warning'}
          />
          <span>{t('app.lastBackup')}</span>
          {/* التاريخ والوقت لاتيني: dir=ltr عشان الترتيب ما يتقلبش جوه النص العربي */}
          {session.lastBackupAt && (
            <span dir="ltr" className="tabular-nums">
              {lastBackupText}
            </span>
          )}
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
