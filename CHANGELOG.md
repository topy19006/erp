# Changelog

## [1.0.0] - Data safety & operations hardening
### Added
- **Second backup location + alerts**: `backup_secondary_folder` copies every backup (manual, daily, shutdown, pre-migration) to a USB/external path and records `secondary_path`/`secondary_ok`; `getBackupHealth` reports a stale, failed, missing-second-copy or unencrypted backup and the settings screen lists those problems.
- **Encrypted backups**: AES-256-GCM (`backupCrypto.ts`) with the key kept outside the backup folder (`<userData>/data/keys/backup.key`); plain and encrypted backups both restore, and the owner can export a copy of the key.
- **Integrity checks**: `integrity_checks` table, a startup quick check when the last one is older than `integrity_check_interval_days`, and a manual check from the health tab.
- **Recycle bin**: `system:recycle-bin` / `system:restore-record` list and restore soft-deleted rows across parties, customers, suppliers, items, orders, production orders, employees, expenses, styles and users.
- **Order archiving**: `production_orders.archived_at` takes old delivered/completed orders out of the daily lists (they stay in reports) with a preview, an audited batch archive and a per-order restore.
- **Excel import with validation**: two-step preview/commit for parties, items (with opening stock as an inventory adjustment) and party opening balances, reporting every bad row with its row number.
- **Screen lock**: `auth:lock`/`auth:unlock` lock the session in the main process after `session_idle_lock_minutes` of inactivity, unlock with the user's password, and fall back to the login screen after 5 failed attempts.
- **Readable crash screen**: an `ErrorBoundary` around the renderer shows the error, logs it through `app:log-renderer-error`, and opens the local log file with `app:open-log-file`.

## [1.0.0] - Phase 6: HR & Payroll
### Added
- **HR & Payroll**: `employees` and `payroll_runs` tables; pure `calculatePayrollLine` (`decimal.js`) supporting monthly, hourly, and piecework (linked to `production_logs` and `app_settings`); main-process salary redaction for unauthorized roles; and `HrPage` (`/hr`).

## [1.0.0] - Phase 5: Invoices & Accounting
### Added
- **Accounting & Invoices**: `accounts`, `journal_entries`, `journal_lines`, and `invoice_payments` tables; balanced journal posting (`postBalancedJournalEntry`); transactional `createAndIssueInvoice`, `recordInvoicePayment`, and immutable `reverseInvoice` (Credit Note / Reversal); RTL A4 PDF invoice export; and `AccountingPage` (`/accounting`).

## [1.0.0] - Phase 4: Silk Screen & DTF Costing
### Added
- **Silk Screen Module**: `silkscreen_order_details` table, `SilkScreenCostingStrategy` (`decimal.js`), and `SilkScreenPage` (`/silk-screen`) plugged into the Shared Production Core.
- **DTF Module**: `dtf_order_details` table, `DtfCostingStrategy` (`decimal.js`), and `DtfPage` (`/dtf`) plugged into the Shared Production Core.

## [1.0.0] - Phase 3: Shared Production Core & Sewing
### Added
- **Shared Production Core**: `production_orders`, `order_cost_lines`, `CostingStrategy<Input, Result>`, and enforced state machine (`new` → `in_progress` → `completed` → `delivered` / `cancelled`) with `audit_log` and main-process cost/profit redaction.
- **Sewing Module (`own` & `cmt`)**: `sewing_order_details` table, `SewingCostingStrategy` (`decimal.js`), `SewingPage` (`/sewing`), and `ProductionOrdersPage` (`/orders`) matching Stitch production orders layout.

## [1.0.0] - Phase 2: Customers, Suppliers & Inventory
### Added
- **Customers & Suppliers**: `suppliers` table + CRUD with soft delete (`deleted_at`) and `audit_log` via `CustomersPage` (`/customers`).
- **Inventory & Stock Movements**: `items` CRUD, transactional `recordStockMovement` (`in`/`out`/`adjustment`) with `decimal.js` weighted-average cost (`computeWeightedAvgCostInt`), negative-stock prevention, `JsBarcode` (`CODE128`) preview, and main-process cost redaction (`avgCostInt: null`, `unitCostInt: null`) for unauthorized roles.

## [1.0.0] - Phase 1: Foundation (Shell, Auth, Settings, Backup, UI Kit)
### Added
- **App Shell (RTL)**: Frameless custom title bar (`min`/`max`/`close` via IPC), right-docked sidebar with all 11 navigation routes + placeholder pages, top bar, and bottom status bar displaying `آخر نسخة احتياطية: ...`.
- **Shared UI Kit**: RTL-correct `Button`, `Input`, `Select`, `DataTable` (TanStack Table with search, sort, pagination, sticky header), `Modal`, `ConfirmDialog`, `Toast`, `KpiCard`, `StatusBadge`, and `EmptyState`.
- **Database & Migrations**: `roles` and `backup_log` tables, `must_change_password` and lockout columns on `users`, startup `runStartupMigrations` taking a `pre_migration` backup before applying pending migrations, seeded default `admin` (forced password change on first login) and 20 `is_example=true` settings.
- **Auth & RBAC**: Local `scrypt` login, main-process session, `requireRole` IPC guard helper, 5-attempt / 5-minute lockout, and admin-only Users management screen.
- **Settings & Online Backup**: Editable `app_settings` with `min`/`max` validation + `audit_log`; `better-sqlite3` online backup (`db.backup`) daily and on app close, custom folder picker, 30-backup retention, `PRAGMA integrity_check` verification, and one-click restore with safety backup first.
- **Reliability**: Single-instance lock (`requestSingleInstanceLock`), crash-safe shutdown, and rotating `electron-log` file.

## [1.0.0] - Phase 7: Dashboard, Reports, Packaging, Licensing
### Added
- **Dashboard**: KPI cards (open orders, monthly sales, low-stock items, customer receivables), ECharts monthly sales bar chart and orders-by-department donut chart, latest orders table, and low-stock alert strip with fast indexed SQL aggregates.
- **Reports Center**: 7 date-range-filtered reports (`profit_by_order`, `profit_by_department`, `material_consumption`, `inventory_valuation`, `receivables`, `productivity`, `piecework`) with ExcelJS and RTL A4 PDF export via hidden `BrowserWindow`.
- **Performance**: Foreign-key and filter indexes across `customers`, `items`, `orders`, `invoices`, `stock_movements`, `production_logs`, and `audit_log`; verified with 50,000 `stock_movements` benchmark.
- **Offline Update Flow**: `applyOfflineUpdate` with `better-sqlite3` backup before migrations and automatic rollback on failure.
- **Offline Machine-Bound Licensing**: Ed25519 signature verification tied to hardware fingerprint with grace period, Arabic activation screen, and separate private `scripts/sign-license.ts` CLI (excluded from packaged builds).
- **Packaging & Security**: `electron-builder` NSIS (Arabic) + portable builds (`AllamTextileERP.exe`), `asarUnpack` for `better-sqlite3`, strict CSP, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `requestSingleInstanceLock()`, Zod IPC validation, and main-process role-based cost/profit redaction.
