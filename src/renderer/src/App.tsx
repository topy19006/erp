import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { AppSessionInfo, LicenseStatus } from '@shared/contracts'
import { AppShell } from './components/AppShell'
import { ToastContainer } from './components/ui/Toast'
import { LockScreen } from './components/LockScreen'
import { useIdleLock } from './lib/useIdleLock'
import { DashboardPage } from './features/dashboard/DashboardPage'
import { ReportsPage } from './features/reports/ReportsPage'
import { ProfitabilityPage } from './features/profitability/ProfitabilityPage'
import { LicenseActivationPage } from './features/license/LicenseActivationPage'
import { PlansPage } from './features/license/PlansPage'
import { UpdatePage } from './features/updater/UpdatePage'
import { LoginPage, ForceChangePasswordPage } from './features/auth/LoginPage'
import { UsersPage } from './features/users/UsersPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { CustomersPage } from './features/customers/CustomersPage'
import { InventoryPage } from './features/inventory/InventoryPage'
import { ProductionOrdersPage } from './features/production/ProductionOrdersPage'
import { SalesOrdersPage } from './features/sales/SalesOrdersPage'
import { MachineSchedulePage } from './features/scheduling/MachineSchedulePage'
import { SewingPage } from './features/sewing/SewingPage'
import { CostingPage } from './features/costing/CostingPage'
import { WorkCentersPage } from './features/workCenters/WorkCentersPage'
import { RecipeOperationsPage } from './features/costing/RecipeOperationsPage'
import { PriceMatrixPage } from './features/costing/PriceMatrixPage'
import { PriceLevelsPage } from './features/costing/PriceLevelsPage'
import { UnitsPage } from './features/costing/UnitsPage'
import { ProductionFloorPage } from './features/productionFloor/ProductionFloorPage'
import { SilkScreenPage } from './features/silkscreen/SilkScreenPage'
import { DtfPage } from './features/dtf/DtfPage'
import { LcPage } from './features/lc/LcPage'
import { AccountingPage } from './features/accounting/AccountingPage'
import { ExpensesPage } from './features/expenses/ExpensesPage'
import { HrPage } from './features/hr/HrPage'
import { UiGalleryPage } from './features/dev/UiGalleryPage'
import { MaterialForecastPage } from './features/silkscreen/MaterialForecastPage'
import { DailyBriefPage } from './features/reports/DailyBriefPage'
import { NetworkPage } from './features/network/NetworkPage'
import { AuditLogPage } from './features/audit/AuditLogPage'
import { FirstRunSetup } from './features/network/FirstRunSetup'
import { ConnectionBanner } from './components/ConnectionBanner'
import { ErrorBoundary } from './components/ErrorBoundary'

export function App() {
  return (
    <>
      <ConnectionBanner />
      {/* الراوتر بره كل الفروع: شاشة التفعيل والدخول والقفل كلهم جوه الراوتر،
          عشان أي `<Link>` فيهم ما يقعش (كان بيقع على شاشة التفعيل بالظبط). */}
      <HashRouter>
        <AppBody />
      </HashRouter>
    </>
  )
}

function AppBody() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  // أول تشغيل (حل 26): مفيش network.json — بنسأل الجهاز ده رئيسي ولا عميل
  // قبل أي حاجة تانية، وقبل ما نلمس قاعدة البيانات أو الترخيص.
  const setupQuery = useQuery({
    queryKey: ['network-setup'],
    queryFn: () => window.api.getNetworkSetupState(),
    retry: false
  })
  const setupRequired = setupQuery.data?.setupRequired === true

  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: () => window.api.getSession(),
    enabled: !setupRequired
  })

  const licenseQuery = useQuery({
    queryKey: ['license'],
    queryFn: () => window.api.getLicenseStatus(),
    enabled: !setupRequired
  })

  // إعدادات البرنامج بتتقرأ بعد الدخول بس (الأمر محمي بالأدوار).
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => window.api.listSettings(),
    enabled: Boolean(sessionQuery.data)
  })
  const idleLockMinutes = Number(
    settingsQuery.data?.find((s) => s.key === 'session_idle_lock_minutes')?.value ?? 15
  )

  useIdleLock({
    enabled: Boolean(sessionQuery.data) && !sessionQuery.data?.locked && !sessionQuery.data?.mustChangePassword,
    minutes: idleLockMinutes,
    onLock: () => {
      const current = queryClient.getQueryData<AppSessionInfo | null>(['session'])
      if (current) queryClient.setQueryData(['session'], { ...current, locked: true })
    }
  })

  function handleSessionUpdate(next: AppSessionInfo | null) {
    queryClient.setQueryData(['session'], next)
  }

  async function handleLogout() {
    await window.api.logout()
    queryClient.setQueryData(['session'], null)
  }

  function handleActivated(status: LicenseStatus) {
    // الحالة بتتحدث فورًا في الكاش، وبنعمل invalidate كمان عشان البانر والشارة
    // يتبنّوا من جديد من غير ما العميل يعمل reload بعد ما يفعّل.
    queryClient.setQueryData(['license'], status)
    void queryClient.invalidateQueries({ queryKey: ['license'] })
  }

  if (setupRequired && setupQuery.data) {
    return (
      <>
        <FirstRunSetup
          state={setupQuery.data}
          onDone={() => {
            void window.api.relaunchApp()
          }}
        />
        <ToastContainer />
      </>
    )
  }

  if (sessionQuery.isLoading || licenseQuery.isLoading || !licenseQuery.data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface text-text">
        {t('app.loading')}
      </div>
    )
  }

  const license = licenseQuery.data
  if (!license.allowed) {
    return (
      <div className="min-h-screen bg-surface p-space-xl" dir="rtl">
        <ErrorBoundary>
          <LicenseActivationPage license={license} onActivated={handleActivated} />
        </ErrorBoundary>
        <ToastContainer />
      </div>
    )
  }

  const session = sessionQuery.data
  if (!session) {
    return (
      <>
        <LoginPage onSuccess={handleSessionUpdate} />
        <ToastContainer />
      </>
    )
  }

  if (session.mustChangePassword) {
    return (
      <>
        <ForceChangePasswordPage onChanged={handleSessionUpdate} />
        <ToastContainer />
      </>
    )
  }

  if (session.locked) {
    return (
      <>
        <LockScreen
          fullName={session.fullName}
          onUnlocked={() => {
            const current = queryClient.getQueryData<AppSessionInfo | null>(['session'])
            queryClient.setQueryData(['session'], current ? { ...current, locked: false } : null)
          }}
        />
        <ToastContainer />
      </>
    )
  }

  return (
    <>
      {license.readOnly && (
        <div
          dir="rtl"
          role="alert"
          className="sticky top-0 z-50 bg-error text-on-error text-[13px] font-semibold px-3 py-2 border-b-2 border-error/60 shadow-sm"
        >
          {t('license.readOnlyBanner')}
        </div>
      )}
      {license.status === 'trial' && (
        <div
          dir="rtl"
          className="bg-warning-container text-on-warning-container text-[12px] px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/30"
        >
          <span>{t('license.trialBanner', { days: license.trialDaysRemaining ?? 0 })}</span>
          <span dir="ltr" className="opacity-80">
            {t('license.trialHint', { fp: license.machineFingerprint })}
          </span>
        </div>
      )}
      <AppShell session={session} license={license} onLogout={() => void handleLogout()}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/orders" element={<ProductionOrdersPage />} />
          <Route path="/sales-orders" element={<SalesOrdersPage />} />
          <Route path="/machine-schedule" element={<MachineSchedulePage />} />
          <Route path="/silk-screen" element={<SilkScreenPage />} />
          <Route path="/dtf" element={<DtfPage />} />
          <Route path="/lc" element={<LcPage />} />
          <Route path="/sewing" element={<SewingPage />} />
          <Route path="/costing" element={<CostingPage />} />
          <Route path="/work-centers" element={<WorkCentersPage />} />
          <Route path="/recipe-operations" element={<RecipeOperationsPage />} />
          <Route path="/price-matrix" element={<PriceMatrixPage />} />
          <Route path="/price-levels" element={<PriceLevelsPage />} />
          <Route path="/units" element={<UnitsPage />} />
          <Route path="/workshop-floor" element={<ProductionFloorPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/accounting" element={<AccountingPage />} />
          <Route path="/expenses" element={<ExpensesPage />} />
          <Route path="/hr" element={<HrPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/daily-brief" element={<DailyBriefPage />} />
          <Route path="/silk-forecast" element={<MaterialForecastPage />} />
          <Route path="/network" element={<NetworkPage />} />
          <Route path="/profitability" element={<ProfitabilityPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route
            path="/users"
            element={session.role === 'admin' ? <UsersPage /> : <Navigate to="/" replace />}
          />
          <Route
            path="/audit-log"
            element={
              session.role === 'admin' || session.role === 'manager' ? (
                <AuditLogPage />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="/update" element={<UpdatePage role={session.role} />} />
          <Route
            path="/license"
            element={<LicenseActivationPage license={license} onActivated={handleActivated} />}
          />
          <Route path="/license/plans" element={<PlansPage />} />
          {import.meta.env.DEV && <Route path="/ui-gallery" element={<UiGalleryPage />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
      <ToastContainer />
    </>
  )
}
