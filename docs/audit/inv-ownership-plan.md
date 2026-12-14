# TASK INV-1 — Audit & Migration Plan: Department Stores + Ownership (`own` vs `customer` Custody)

> **Status:** Awaiting user approval before implementation.  
> **Scope:** Evolve existing inventory, reporting, accounting posting, production material lines, and UI without duplicating existing core tables (`items`, `stock_movements`, `order_cost_lines`) and without touching sewing logic beyond shared `order_cost_lines` / `source` support.

---

## 1. Audit of Existing Inventory Module

### 1.1 Database Schema (`src/main/db/schema.ts` & `src/main/db/client.ts`)
- **`items`**:
  - Columns: `id`, `sku` (unique), `name`, `unit`, `current_qty_int` (scaled `x1000`), `min_qty_int` (scaled `x1000`), `avg_cost_int` (scaled `x10000`), `deleted_at`, `created_at`.
  - Missing: `category`, `tracked_by_roll` flag, per-location/per-owner balances.
- **`stock_movements`**:
  - Columns: `id`, `item_id`, `order_id` (nullable FK to `orders`), `movement_type` (`'in' | 'out' | 'adjustment'`), `qty_int`, `unit_cost_int`, `created_at`.
  - Missing: `location_id`, `to_location_id`, `owner_type`, `owner_customer_id`, `roll_id`, `production_order_id`, `delivery_note_no`, `reason`, `department`.
- **`order_cost_lines`**:
  - Columns: `id`, `production_order_id`, `category`, `description`, `estimated_int`, `actual_int`.
  - Missing: `source` (`'own' | 'customer'`), `item_id`, `qty_int`.
- **`accounts` & `journal_lines`** (`src/main/db/schema.ts` & `src/main/db/seed.ts`):
  - Seeded accounts include `1100` (الخزينة النقدية), `1110` (الحسابات البنكية), `1300` (المخزون والخامات), `2100` (ذمم الموردين), `5100` (تكلفة المبيعات والإنتاج).
  - `journal_lines` currently has `(journal_entry_id, account_id, debit_int, credit_int)` with **no** `department` dimension column yet.
  - Posting is done via `postBalancedJournalEntry` in `src/main/modules/accounting/service.ts` (no separate `PostingService` class exists).

### 1.2 Inventory Service (`src/main/modules/inventory/service.ts`)
- **WAC (`computeWeightedAvgCostInt`)**: Uses `decimal.js` (`ROUND_HALF_UP`), `MONEY_SCALE` (`10000`), and `QTY_SCALE` (`1000`). Currently computed globally on `items.current_qty_int` and `items.avg_cost_int` on `'in'` movements.
- **Stock Movements (`recordStockMovement`)**: Single SQLite transaction + `writeAuditLog`. Supports `'in'`, `'out'` (blocks negative stock unconditionally — no setting toggle yet), and `'adjustment'` (sets absolute `current_qty_int` with no per-location/owner breakdown).
- **Department Issue (`department_issue`)**: Does **not** exist yet.
- **Fabric Rolls**: Does **not** exist yet.
- **Role Redaction**: `canViewCostAndProfit(role)` (`admin`, `manager`, `accountant`) hides `avgCostInt` / `unitCostInt` in `listItems`, `saveItem`, `listStockMovements`, and `recordStockMovement`.

### 1.3 Reports (`src/main/modules/reports/service.ts`)
- **`material_consumption`**: Queries `stock_movements` where `movement_type = 'out'`, multiplies by `unit_cost_int`.
- **`inventory_valuation`**: Queries `items` (`current_qty_int * avg_cost_int`), sums total valuation. Currently does not filter by `owner_type = 'own'` because ownership does not exist yet.

### 1.4 UI (`src/renderer/src/features/inventory/InventoryPage.tsx`)
- Two tabs: `items` and `movements`, with `JsBarcode` (`CODE128`) preview, Add Item modal, Record Movement modal (`in`/`out`/`adjustment`), and Soft Delete confirm.
- No location switcher, no owner badges/filters, no item detail drawer, no roll management, no customer custody view, and no custody reconciliation report.

---

## 2. Proposed Schema Evolution & Migration (No Duplicate Tables)

### 2.1 New Supporting Tables
1. **`stock_locations`**:
   - `id`, `code` (`MAIN`, `SEWING`, `SILKSCREEN`, `DTF` — unique), `name_ar` (`الرئيسي`, `الخياطة`, `السلك سكرين`, `DTF`), `department` (`NULL` for `MAIN`, `'sewing' | 'silk_screen' | 'dtf'`), `is_active` (default `1`), `created_at`.
2. **`stock_balances`** (Balance Key = `(item_id, location_id, owner_type, COALESCE(owner_customer_id, 0))`):
   - `id`, `item_id` (FK `items`), `location_id` (FK `stock_locations`), `owner_type` (`'own' | 'customer'`), `owner_customer_id` (nullable FK `customers`), `qty_int` (default `0`), `updated_at`.
   - Enforced uniqueness via `CREATE UNIQUE INDEX idx_stock_balances_key ON stock_balances(item_id, location_id, owner_type, COALESCE(owner_customer_id, 0))` (crucial in SQLite because `NULL != NULL` in standard `UNIQUE` constraints).
3. **`fabric_rolls`**:
   - `id`, `roll_no` (unique), `item_id` (FK `items`), `location_id` (FK `stock_locations`), `owner_type` (`'own' | 'customer'`), `owner_customer_id` (nullable FK `customers`), `initial_qty_int`, `qty_int`, `weight_kg_int` (nullable), `color_lot` (text), `status` (`'in_stock' | 'partially_used' | 'finished'`), `received_at`, `created_at`.

### 2.2 Evolve Existing Tables (`ALTER TABLE` idempotently in `client.ts`)
- **`items`**: Add `category TEXT NOT NULL DEFAULT 'general'`, `tracked_by_roll INTEGER NOT NULL DEFAULT 0`.
- **`stock_movements`**: Add `location_id INTEGER`, `to_location_id INTEGER`, `owner_type TEXT NOT NULL DEFAULT 'own'`, `owner_customer_id INTEGER`, `roll_id INTEGER`, `production_order_id INTEGER`, `delivery_note_no TEXT NOT NULL DEFAULT ''`, `reason TEXT NOT NULL DEFAULT ''`, `department TEXT`.
- **`order_cost_lines`**: Add `source TEXT NOT NULL DEFAULT 'own'`, `item_id INTEGER`, `qty_int INTEGER NOT NULL DEFAULT 0`.
- **`journal_lines`**: Add `department TEXT` (optional dimension for inventory/WIP lines).

### 2.3 Seeded Settings & Accounts
- **Settings** (`app_settings`):
  - `allow_negative_stock`: `'false'` (own only; customer custody **never** goes negative).
  - `allow_direct_issue_from_main`: `'false'` (when `'true'`, `issue_to_order` from `MAIN` performs an automatic `transfer` to the department store first).
  - `custody_reconciliation_tolerance_pct`: `'2'` (tolerance % for custody reconciliation).
  - `operator_department`: `'sewing'` (or per-user/default department scope for `operator` role).
- **Accounts**: Reuse existing `1300` (المخزون), `2100` (ذمم الموردين), `5100` (تكلفة المبيعات والإنتاج); add `1310` (إنتاج تحت التشغيل WIP) and `5150` (خسائر هالك وتالف المخزون) via `INSERT OR IGNORE`.

### 2.4 Idempotent Startup Data Migration
1. Seed `MAIN`, `SEWING`, `SILKSCREEN`, `DTF` in `stock_locations`.
2. Backfill `stock_balances` for every active `items` row where `NOT EXISTS (SELECT 1 FROM stock_balances sb WHERE sb.item_id = items.id)` with `(item_id, MAIN_ID, 'own', NULL, current_qty_int)`.
3. Backfill `stock_movements.location_id = MAIN_ID` and `owner_type = 'own'` where `location_id IS NULL`. All historical movement rows remain intact.
4. Keep `items.current_qty_int` synchronized as the total **factory-owned (`own`)** quantity across all locations (so company-wide WAC and legacy low-stock checks remain consistent and never include customer custody).

---

## 3. Core Rules & Posting Design

1. **Company-wide WAC (`owner='own'` only)**:
   - On `purchase_receipt` (or `return_from_order` with cost if needed), `items.avg_cost_int` is updated using total `own` qty across all locations.
   - `transfer` between locations moves `qty_int` from `from_location` to `to_location` for the same `owner_type`/`owner_customer_id`, carries `items.avg_cost_int`, and creates **no P&L journal entry**.
2. **Customer Custody (`owner='customer'`)**:
   - Quantity only (`unit_cost_int = 0`). No WAC update, no journal entries, excluded from `items.current_qty_int` and excluded from `inventory_valuation`, balance sheet, and COGS.
3. **Strict Isolation & Negative Stock**:
   - `own` and `customer` balances in the same location never merge or net against each other.
   - `customer` custody can **never** go negative; `own` stock blocks negative unless `allow_negative_stock = 'true'`.
4. **8 Transactional Movement Types** (each runs in `sqlite.transaction` + `writeAuditLog`):
   - `purchase_receipt`, `customer_receipt`, `transfer`, `issue_to_order`, `return_from_order`, `customer_return`, `waste`, `adjustment` (per location + per owner).
5. **Fabric Rolls (`tracked_by_roll = 1`)**:
   - `issue_to_order`, `return_from_order`, `transfer`, `customer_receipt`, `customer_return`, `waste` update `fabric_rolls.qty_int` and `status` (`in_stock` → `partially_used` → `finished`) in lockstep with `stock_balances` so `SUM(fabric_rolls.qty_int) == stock_balances.qty_int` per `(item, location, owner)`.
6. **Mixed Orders (`order_cost_lines.source = 'own' | 'customer'`)**:
   - Costing & profitability helpers sum only `source = 'own'` lines for material cost.
7. **Accounting Posting** (via `postBalancedJournalEntry`):
   - `purchase_receipt` (`own`): Dr `1300` / Cr `2100` (or `1100`).
   - `issue_to_order` (`own`): Dr `1310` (WIP, with `department`) / Cr `1300`.
   - `return_from_order` (`own`): Dr `1300` / Cr `1310` (with `department`).
   - `waste` (`own`): Dr `5150` / Cr `1300`.
   - `adjustment` (`own`): Dr/Cr `1300` vs `5150`.
   - `transfer` & all `customer` movements: **0 journal entries**.
8. **Role Visibility (Main Process)**:
   - `admin`, `manager`, `accountant`, `storekeeper` see all locations; `operator` sees only their configured department store.
   - `storekeeper` and `operator` receive `null` for `avgCostInt`, `unitCostInt`, and `valueInt`.

---

## 4. Screens & Reports (RTL, Shared UI Kit, `ar.ts`)

- **A. "المخزن" Main Screen (`InventoryPage.tsx`)**:
  - Location tabs (`Tabs`): `الكل | الرئيسي | الخياطة | السلك سكرين | DTF` (filtered by role).
  - Filters: location, owner (`الكل / ملك المصنع / أمانة عملاء / عميل محدد`), category, low stock, search.
  - Owner badge (`🏭 ملك المصنع` / `👤 أمانة عميل + اسم العميل`), role-gated `avgCostInt` & `valueInt` (own only).
  - Footer subtotals by unit; value totals explicitly state they **exclude customer custody**.
- **B. Item Detail Drawer (`Drawer`)**: Balance breakdown by `location × owner`, fabric rolls list, movement history.
- **C. Movement Dialogs**: Purchase receipt, customer receipt, transfer, issue to order, return, customer return, waste (reason required), stock count (per location/owner).
- **D. Customer Custody Tab/View**: Held stock per customer by location & roll with aging (`daysHeld`).
- **E. Reports (Excel/PDF)**:
  - Stock by location, stock by owner, valuation (`own` only), and **Custody Reconciliation per Customer** (`received = used + returned + waste + remaining` with `custody_reconciliation_tolerance_pct` flagging).

---

## 5. Planned Test Suite (`tests/inv-ownership.test.ts` — 15+ Hand-Calculated Tests)

1. Company-wide WAC across `purchase_receipt` into `MAIN` and `SEWING`
2. `transfer` between `MAIN` and `SEWING` preserves WAC and creates 0 journal entries
3. `own` and `customer` balances in the same location remain strictly separate
4. Issuing `own` never consumes `customer` stock (throws insufficient balance)
5. Issuing `customer` never consumes `own` stock
6. Customer stock has `0` cost, no WAC change, and is **excluded** from `inventory_valuation`
7. Negative stock blocked for `own` by default, allowed when `allow_negative_stock = 'true'`
8. Negative stock **always** blocked for `customer` even when `allow_negative_stock = 'true'`
9. `allow_direct_issue_from_main = 'false'` blocks direct order issue from `MAIN`; `'true'` auto-transfers to dept store then issues
10. Fabric roll tracking: `SUM(fabric_rolls.qty_int) === stock_balances.qty_int` across receipt, partial issue, transfer, and return
11. Roll status transitions (`in_stock` → `partially_used` → `finished` → `partially_used` on return)
12. Mixed order costing: `own` fabric + `customer` fabric + `own` thread counts **only** `own` lines in material cost
13. Custody reconciliation math (`received = used + returned + waste + remaining`) & tolerance flagging
14. Startup migration preserves existing `items.current_qty_int` as `(MAIN, own)` and keeps old `stock_movements` intact
15. Role-based visibility: `operator` sees only their department store; `storekeeper`/`operator` have cost/value redacted to `null`
16. `"الكل"` summary totals: quantity subtotals by unit, value totals exclude customer custody
