import { DEFAULT_COMPANY_LOGO_DATA_URL } from './brandingLogo'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { toMoneyInt, toQtyInt } from '@shared/money'
import * as schema from './schema'
import { linkCostCatalog } from './costCatalogMigration'

export type AppDb = BetterSQLite3Database<typeof schema>

export interface DbContext {
  sqlite: Database.Database
  db: AppDb
}

export function openDatabase(dbPath: string): DbContext {
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('synchronous = NORMAL')
  sqlite.pragma('temp_store = MEMORY')

  const db = drizzle(sqlite, { schema })
  return { sqlite, db }
}

/**
 * Ensures all tables and performance indexes exist.
 */
export function ensureSchemaAndIndexes(sqlite: Database.Database): void {
  /**
   * إصلاح قواعد قديمة — لازم يشتغل **قبل** أي CREATE INDEX:
   * أعمدة اتضافت جوه ترحيلات قديمة (زي 031) بعد ما ناس كتير كانت رحّلتها خلاص،
   * فما بتوصلش لهم، و`CREATE INDEX ... (archived_at)` بيرمي «no such column»
   * والإقلاع كله بيفشل. محمية بفحص وجود الجدول، فقاعدة نضيفة بتتخطاها.
   */
  const bootTableExists = (table: string): boolean =>
    Boolean(
      sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table)
    )
  const bootAddColumnIfMissing = (table: string, col: string, defSql: string): void => {
    if (!bootTableExists(table)) return
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (!cols.some((c) => c.name === col)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql}`)
    }
  }
  bootAddColumnIfMissing('production_orders', 'archived_at', 'TEXT')
  bootAddColumnIfMissing('production_orders', 'closed_at', 'TEXT')
  bootAddColumnIfMissing('production_orders', 'variance_int', 'INTEGER NOT NULL DEFAULT 0')
  bootAddColumnIfMissing('production_orders', 'variance_pct_int', 'INTEGER NOT NULL DEFAULT 0')

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT '',
      min TEXT,
      max TEXT,
      is_example INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS roles (
      name TEXT PRIMARY KEY,
      label_ar TEXT NOT NULL,
      can_view_cost INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL REFERENCES roles(name),
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_path TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      integrity_ok INTEGER NOT NULL DEFAULT 1,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      encrypted INTEGER NOT NULL DEFAULT 0,
      secondary_path TEXT,
      secondary_ok INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_backup_log_created_at ON backup_log(created_at);

    CREATE TABLE IF NOT EXISTS integrity_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      checked_at TEXT NOT NULL,
      mode TEXT NOT NULL,
      ok INTEGER NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_integrity_checks_checked_at ON integrity_checks(checked_at);

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      balance_int INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_customers_deleted_at ON customers(deleted_at);

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      balance_int INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_suppliers_deleted_at ON suppliers(deleted_at);

    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL,
      current_qty_int INTEGER NOT NULL DEFAULT 0,
      min_qty_int INTEGER NOT NULL DEFAULT 0,
      avg_cost_int INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_low_stock ON items(deleted_at, current_qty_int, min_qty_int);

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      department TEXT NOT NULL,
      status TEXT NOT NULL,
      total_amount_int INTEGER NOT NULL DEFAULT 0,
      total_cost_int INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_department ON orders(department);
    CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER REFERENCES orders(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL,
      total_amount_int INTEGER NOT NULL DEFAULT 0,
      paid_amount_int INTEGER NOT NULL DEFAULT 0,
      issued_at TEXT NOT NULL,
      due_date TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_invoices_order_id ON invoices(order_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_customer_id ON invoices(customer_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_status_issued ON invoices(status, issued_at);

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id),
      order_id INTEGER REFERENCES orders(id),
      movement_type TEXT NOT NULL,
      qty_int INTEGER NOT NULL,
      unit_cost_int INTEGER NOT NULL,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stock_movements_item_id ON stock_movements(item_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_order_id ON stock_movements(order_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_type_date ON stock_movements(movement_type, created_at);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON stock_movements(created_at);

    CREATE TABLE IF NOT EXISTS production_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      worker_name TEXT NOT NULL,
      department TEXT NOT NULL,
      pieces_completed INTEGER NOT NULL DEFAULT 0,
      hours_worked_int INTEGER NOT NULL DEFAULT 0,
      piece_rate_int INTEGER NOT NULL DEFAULT 0,
      work_date TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_production_logs_order_id ON production_logs(order_id);
    CREATE INDEX IF NOT EXISTS idx_production_logs_work_date ON production_logs(work_date);
    CREATE INDEX IF NOT EXISTS idx_production_logs_dept_date ON production_logs(department, work_date);

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      old_json TEXT,
      new_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_log_user_id ON audit_log(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at);

    CREATE TABLE IF NOT EXISTS production_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      department TEXT NOT NULL,
      status TEXT NOT NULL,
      start_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      qty INTEGER NOT NULL,
      estimated_cost_int INTEGER NOT NULL DEFAULT 0,
      actual_cost_int INTEGER NOT NULL DEFAULT 0,
      selling_price_int INTEGER NOT NULL DEFAULT 0,
      profit_int INTEGER NOT NULL DEFAULT 0,
      profit_margin_pct_int INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      archived_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_production_orders_archived ON production_orders(archived_at, status);
    CREATE INDEX IF NOT EXISTS idx_prod_orders_customer ON production_orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_prod_orders_dept_status ON production_orders(department, status);
    CREATE INDEX IF NOT EXISTS idx_prod_orders_created_at ON production_orders(created_at);

    CREATE TABLE IF NOT EXISTS order_cost_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      estimated_int INTEGER NOT NULL DEFAULT 0,
      actual_int INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_order_cost_lines_order ON order_cost_lines(production_order_id);

    CREATE TABLE IF NOT EXISTS sewing_order_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL UNIQUE REFERENCES production_orders(id),
      mode TEXT NOT NULL,
      garment_model TEXT NOT NULL,
      fabric_meters_per_piece_int INTEGER NOT NULL DEFAULT 0,
      fabric_cost_per_meter_int INTEGER NOT NULL DEFAULT 0,
      waste_pct_int INTEGER NOT NULL DEFAULT 0,
      accessories_per_piece_int INTEGER NOT NULL DEFAULT 0,
      sewing_labor_per_piece_int INTEGER NOT NULL DEFAULT 0,
      overhead_per_piece_int INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS silkscreen_order_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL UNIQUE REFERENCES production_orders(id),
      design_name TEXT NOT NULL,
      color_count INTEGER NOT NULL,
      frame_size_factor_int INTEGER NOT NULL DEFAULT 1000,
      ink_price_per_kg_int INTEGER NOT NULL DEFAULT 0,
      ink_grams_per_piece_int INTEGER NOT NULL DEFAULT 0,
      screen_setup_price_int INTEGER NOT NULL DEFAULT 0,
      chem_cost_per_piece_int INTEGER NOT NULL DEFAULT 0,
      waste_pct_int INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dtf_order_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL UNIQUE REFERENCES production_orders(id),
      job_name TEXT NOT NULL,
      roll_width_cm INTEGER NOT NULL,
      linear_meters_int INTEGER NOT NULL,
      film_price_per_meter_int INTEGER NOT NULL DEFAULT 0,
      powder_cost_per_meter_int INTEGER NOT NULL DEFAULT 0,
      ink_cost_per_meter_int INTEGER NOT NULL DEFAULT 0,
      waste_pct_int INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      balance_int INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_number TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      posted INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_journal_ref ON journal_entries(reference_type, reference_id);

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journal_entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      debit_int INTEGER NOT NULL DEFAULT 0,
      credit_int INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(journal_entry_id);
    CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);

    CREATE TABLE IF NOT EXISTS invoice_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount_int INTEGER NOT NULL,
      method TEXT NOT NULL,
      paid_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_invoice_payments_inv ON invoice_payments(invoice_id);

    CREATE TABLE IF NOT EXISTS invoice_tax_details (
      invoice_id INTEGER PRIMARY KEY REFERENCES invoices(id),
      subtotal_amount_int INTEGER NOT NULL,
      vat_amount_int INTEGER NOT NULL DEFAULT 0,
      vat_rate_pct_int INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS invoice_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      line_no INTEGER NOT NULL,
      item_id INTEGER REFERENCES items(id),
      description TEXT NOT NULL,
      item_code TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      qty_x1000 INTEGER NOT NULL DEFAULT 0,
      unit_price_int INTEGER NOT NULL DEFAULT 0,
      discount_int INTEGER NOT NULL DEFAULT 0,
      net_int INTEGER NOT NULL DEFAULT 0,
      vat_rate_pct_int INTEGER NOT NULL DEFAULT 0,
      vat_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice ON invoice_lines(invoice_id);

    CREATE TABLE IF NOT EXISTS eta_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      department TEXT NOT NULL,
      pay_type TEXT NOT NULL,
      base_salary_or_rate_int INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_employees_deleted ON employees(deleted_at);

    CREATE TABLE IF NOT EXISTS payroll_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      base_amount_int INTEGER NOT NULL DEFAULT 0,
      piecework_amount_int INTEGER NOT NULL DEFAULT 0,
      overtime_amount_int INTEGER NOT NULL DEFAULT 0,
      deductions_int INTEGER NOT NULL DEFAULT 0,
      net_pay_int INTEGER NOT NULL DEFAULT 0,
      employee_insurance_int INTEGER NOT NULL DEFAULT 0,
      employer_insurance_int INTEGER NOT NULL DEFAULT 0,
      income_tax_int INTEGER NOT NULL DEFAULT 0,
      insurance_base_int INTEGER NOT NULL DEFAULT 0,
      taxable_annual_int INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payroll_month ON payroll_runs(month);
    CREATE INDEX IF NOT EXISTS idx_payroll_employee ON payroll_runs(employee_id);

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      amount_int INTEGER NOT NULL DEFAULT 0,
      expense_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date, deleted_at);

    CREATE TABLE IF NOT EXISTS expense_payments (
      expense_id INTEGER PRIMARY KEY REFERENCES expenses(id),
      method TEXT NOT NULL DEFAULT 'cash'
    );

    CREATE TABLE IF NOT EXISTS hr_attendance_advances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      month TEXT NOT NULL,
      absent_days INTEGER NOT NULL DEFAULT 0,
      advance_amount_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(employee_id, month)
    );
    CREATE INDEX IF NOT EXISTS idx_hr_adj_month ON hr_attendance_advances(month);

    CREATE TABLE IF NOT EXISTS hr_payroll_debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      origin_month TEXT NOT NULL,
      amount_int INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      settled_in_month TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hr_payroll_debts_emp ON hr_payroll_debts(employee_id, status);

    CREATE TABLE IF NOT EXISTS hr_daily_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      work_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'present',
      check_in TEXT NOT NULL DEFAULT '',
      check_out TEXT NOT NULL DEFAULT '',
      late_minutes INTEGER NOT NULL DEFAULT 0,
      overtime_hours REAL NOT NULL DEFAULT 0,
      deduction_amount_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(employee_id, work_date)
    );
    CREATE INDEX IF NOT EXISTS idx_hr_daily_date ON hr_daily_attendance(work_date);
    CREATE INDEX IF NOT EXISTS idx_hr_daily_emp_date ON hr_daily_attendance(employee_id, work_date);

    CREATE TABLE IF NOT EXISTS stock_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      department TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    -- طبقات تكلفة FIFO: كل توريد بيفتح طبقة بسعره، والصرف بياخد من الأقدم للأحدث.
    CREATE TABLE IF NOT EXISTS inv_cost_layers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id),
      source_type TEXT NOT NULL DEFAULT 'purchase_receipt',
      source_movement_id INTEGER,
      qty_in_int INTEGER NOT NULL,
      qty_remaining_int INTEGER NOT NULL,
      unit_cost_int INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_inv_cost_layers_item
      ON inv_cost_layers(item_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_inv_cost_layers_open
      ON inv_cost_layers(item_id, qty_remaining_int);

    CREATE TABLE IF NOT EXISTS stock_balances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      qty_int INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_balances_key
      ON stock_balances(item_id, location_id, owner_type, COALESCE(owner_customer_id, 0));
    CREATE INDEX IF NOT EXISTS idx_stock_balances_item_loc ON stock_balances(item_id, location_id);

    -- stock_balances is the single source of truth for on-hand quantity.
    -- items.current_qty_int is a derived cache kept in sync here, so no code path
    -- can write a balance without the item total following it.
    CREATE TRIGGER IF NOT EXISTS trg_stock_balances_ai
    AFTER INSERT ON stock_balances
    BEGIN
      UPDATE items SET current_qty_int = (
        SELECT COALESCE(SUM(qty_int), 0) FROM stock_balances
        WHERE item_id = NEW.item_id AND owner_type = 'own'
      ) WHERE id = NEW.item_id;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_stock_balances_au
    AFTER UPDATE OF qty_int, item_id, owner_type ON stock_balances
    BEGIN
      UPDATE items SET current_qty_int = (
        SELECT COALESCE(SUM(qty_int), 0) FROM stock_balances
        WHERE item_id = OLD.item_id AND owner_type = 'own'
      ) WHERE id = OLD.item_id;
      UPDATE items SET current_qty_int = (
        SELECT COALESCE(SUM(qty_int), 0) FROM stock_balances
        WHERE item_id = NEW.item_id AND owner_type = 'own'
      ) WHERE id = NEW.item_id AND NEW.item_id <> OLD.item_id;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_stock_balances_ad
    AFTER DELETE ON stock_balances
    BEGIN
      UPDATE items SET current_qty_int = (
        SELECT COALESCE(SUM(qty_int), 0) FROM stock_balances
        WHERE item_id = OLD.item_id AND owner_type = 'own'
      ) WHERE id = OLD.item_id;
    END;
    CREATE INDEX IF NOT EXISTS idx_stock_balances_owner_cust ON stock_balances(owner_type, owner_customer_id);

    CREATE TABLE IF NOT EXISTS fabric_rolls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      roll_no TEXT NOT NULL UNIQUE,
      item_id INTEGER NOT NULL REFERENCES items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      initial_qty_int INTEGER NOT NULL,
      qty_int INTEGER NOT NULL,
      weight_kg_int INTEGER,
      color_lot TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'in_stock',
      received_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fabric_rolls_item_loc ON fabric_rolls(item_id, location_id);
    CREATE INDEX IF NOT EXISTS idx_fabric_rolls_owner ON fabric_rolls(owner_type, owner_customer_id);
  `)

  const ensureColumn = (table: string, col: string, defSql: string) => {
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (!cols.some((c) => c.name === col)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql}`)
    }
  }

  ensureColumn('items', 'category', `TEXT NOT NULL DEFAULT 'general'`)
  ensureColumn('items', 'tracked_by_roll', `INTEGER NOT NULL DEFAULT 0`)

  // شروط الدفع المرحلية وشرط فحص الجودة على أمر الإنتاج (بتتطبع على عرض السعر وكارت التشغيل)
  ensureColumn('production_orders', 'deposit_pct_int', `INTEGER NOT NULL DEFAULT 300000`)
  ensureColumn('production_orders', 'mid_pct_int', `INTEGER NOT NULL DEFAULT 400000`)
  ensureColumn('production_orders', 'final_pct_int', `INTEGER NOT NULL DEFAULT 300000`)
  ensureColumn('production_orders', 'quality_clause', `TEXT NOT NULL DEFAULT ''`)

  ensureColumn('stock_movements', 'production_order_id', `INTEGER`)
  // تكلفة الحركة الإجمالية: مع FIFO الصرف ممكن ياخد من أكتر من طبقة بسعر مختلف،
  // فسعر الوحدة المقرّب لوحده مش كفاية لتسجيل القيمة بالظبط.
  ensureColumn('stock_movements', 'total_cost_int', `INTEGER NOT NULL DEFAULT 0`)
  // الفواتير بترتبط بأمر إنتاج حقيقي: order_id القديم بيفضل للجدول القديم orders
  ensureColumn('invoices', 'production_order_id', `INTEGER REFERENCES production_orders(id)`)
  ensureColumn('stock_movements', 'location_id', `INTEGER`)
  ensureColumn('stock_movements', 'to_location_id', `INTEGER`)
  ensureColumn('stock_movements', 'owner_type', `TEXT NOT NULL DEFAULT 'own'`)
  ensureColumn('stock_movements', 'owner_customer_id', `INTEGER`)
  ensureColumn('stock_movements', 'roll_id', `INTEGER`)
  ensureColumn('stock_movements', 'delivery_note_no', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('stock_movements', 'reason', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('stock_movements', 'department', `TEXT`)
  // مين عمل الحركة: بيتسجل عند كل صرف/استلام/تسوية ويتعرض في سجل الحركات
  ensureColumn('stock_movements', 'created_by_user_id', `INTEGER REFERENCES users(id)`)
  // الحركات القديمة اللي اتسجلت قبل العمود: اسمها موجود في audit_log
  // (action = STOCK_MOVEMENT و record_id = رقم الحركة) — بنرجّعه منها بدل ما يفضل فاضي.
  sqlite
    .prepare(
      `UPDATE stock_movements
          SET created_by_user_id = (
            SELECT al.user_id FROM audit_log al
             WHERE al.table_name = 'stock_movements'
               AND al.action = 'STOCK_MOVEMENT'
               AND al.record_id = CAST(stock_movements.id AS TEXT)
               AND al.user_id IS NOT NULL
             ORDER BY al.id DESC LIMIT 1
          )
        WHERE created_by_user_id IS NULL
          AND EXISTS (
            SELECT 1 FROM audit_log al
             WHERE al.table_name = 'stock_movements'
               AND al.action = 'STOCK_MOVEMENT'
               AND al.record_id = CAST(stock_movements.id AS TEXT)
               AND al.user_id IS NOT NULL
          )`
    )
    .run()

  ensureColumn('order_cost_lines', 'source', `TEXT NOT NULL DEFAULT 'own'`)
  ensureColumn('order_cost_lines', 'item_id', `INTEGER`)
  ensureColumn('order_cost_lines', 'qty_int', `INTEGER NOT NULL DEFAULT 0`)

  ensureColumn('journal_lines', 'department', `TEXT`)

  // Seed default stock locations idempotently
  const nowIso = new Date().toISOString()
  const seedLoc = sqlite.prepare(
    `INSERT OR IGNORE INTO stock_locations (code, name_ar, department, is_active, created_at)
     VALUES (?, ?, ?, 1, ?)`
  )
  seedLoc.run('MAIN', 'المخزن الرئيسي', null, nowIso)
  seedLoc.run('SEWING', 'مخزن الخياطة', 'sewing', nowIso)
  seedLoc.run('SILKSCREEN', 'مخزن السلك سكرين', 'silk_screen', nowIso)
  seedLoc.run('DTF', 'مخزن DTF', 'dtf', nowIso)
  seedLoc.run('LC', 'مخزن قسم القص والنقش', 'lc', nowIso)

  const mainLoc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN' LIMIT 1`)
    .get() as { id: number } | undefined

  if (mainLoc) {
    // Migrate existing item balances into (MAIN, own) idempotently
    sqlite
      .prepare(
        `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
         SELECT i.id, ?, 'own', NULL, i.current_qty_int, ?
         FROM items i
         WHERE i.deleted_at IS NULL
           AND i.current_qty_int != 0
           AND NOT EXISTS (
             SELECT 1 FROM stock_balances sb WHERE sb.item_id = i.id
           )`
      )
      .run(mainLoc.id, nowIso)

    // Backfill legacy stock_movements without location_id -> MAIN, own
    sqlite
      .prepare(
        `UPDATE stock_movements
         SET location_id = ?, owner_type = COALESCE(NULLIF(owner_type, ''), 'own')
         WHERE location_id IS NULL`
      )
      .run(mainLoc.id)
  }

  // Reconcile the derived item balance with its balances once at startup, so a database
  // that drifted under the old dual-write paths converges on the single source of truth.
  sqlite.exec(`
    UPDATE items
       SET current_qty_int = (
         SELECT COALESCE(SUM(sb.qty_int), 0) FROM stock_balances sb
         WHERE sb.item_id = items.id AND sb.owner_type = 'own'
       )
     WHERE EXISTS (SELECT 1 FROM stock_balances sb2 WHERE sb2.item_id = items.id)
  `)

  // Seed inventory ownership settings idempotently
  const seedSetting = sqlite.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
     VALUES (?, ?, ?, ?, ?, 0)`
  )
  seedSetting.run('ui_theme', 'light', '', null, null)
  seedSetting.run('allow_negative_stock', 'false', '', null, null)
  seedSetting.run('allow_direct_issue_from_main', 'false', '', null, null)
  seedSetting.run('custody_reconciliation_tolerance_pct', '2', '%', '0', '20')
  seedSetting.run('operator_department', 'sewing', '', null, null)

  // معاملات الوحدات (حل 17): نفس القيم اللي كانت في الكود، قابلة للتعديل من الشاشة.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS unit_conversions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      material_unit TEXT NOT NULL,
      recipe_unit TEXT NOT NULL,
      factor_x1000000 INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE (material_unit, recipe_unit)
    );
  `)
  const seedUnit = sqlite.prepare(
    `INSERT OR IGNORE INTO unit_conversions (material_unit, recipe_unit, factor_x1000000, note, updated_at)
     VALUES (?, ?, ?, '', ?)`
  )
  const unitNow = new Date().toISOString()
  for (const [materialUnit, recipeUnit, factor] of [
    ['kg', 'g', 1000],
    ['kg', 'kg', 1000000],
    ['g', 'g', 1000000],
    ['g', 'kg', 1000000000],
    ['l', 'ml', 1000],
    ['l', 'l', 1000000],
    ['ml', 'ml', 1000000],
    ['ml', 'l', 1000000000],
    ['m', 'cm', 10000],
    ['m', 'm', 1000000],
    ['m2', 'cm2', 100],
    ['m2', 'm2', 1000000],
    ['piece', 'piece', 1000000],
    ['sheet', 'sheet', 1000000],
    ['sheet', 'piece', 1000000],
    ['hour', 'hour', 1000000]
  ] as Array<[string, string, number]>) {
    seedUnit.run(materialUnit, recipeUnit, factor, unitNow)
  }

  // SEW-1 tables & settings
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS styles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      sizes_json TEXT NOT NULL DEFAULT '["S","M","L","XL"]',
      colors_json TEXT NOT NULL DEFAULT '["أبيض","أسود"]',
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS style_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      style_id INTEGER NOT NULL REFERENCES styles(id),
      version_no TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(style_id, version_no)
    );

    CREATE TABLE IF NOT EXISTS style_bom_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      style_version_id INTEGER NOT NULL REFERENCES style_versions(id),
      group_name TEXT NOT NULL,
      item_id INTEGER NOT NULL REFERENCES items(id),
      qty_per_piece_int INTEGER NOT NULL,
      size_variations_json TEXT NOT NULL DEFAULT '{}',
      waste_pct_x100 INTEGER NOT NULL DEFAULT 0,
      source_default TEXT NOT NULL DEFAULT 'own',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sewing_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      sam_minutes_x100 INTEGER NOT NULL DEFAULT 100,
      skill_level TEXT NOT NULL DEFAULT 'skilled',
      piece_rate_int INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS style_routing_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      style_version_id INTEGER NOT NULL REFERENCES style_versions(id),
      operation_id INTEGER NOT NULL REFERENCES sewing_operations(id),
      step_order INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS order_sequences (
      seq_key TEXT PRIMARY KEY,
      last_no INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sewing_order_matrix (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      size TEXT NOT NULL,
      color TEXT NOT NULL,
      qty INTEGER NOT NULL DEFAULT 0,
      UNIQUE(production_order_id, size, color)
    );

    CREATE TABLE IF NOT EXISTS sewing_order_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      group_name TEXT NOT NULL DEFAULT 'body',
      required_qty_int INTEGER NOT NULL DEFAULT 0,
      waste_pct_x100 INTEGER NOT NULL DEFAULT 0,
      total_with_waste_int INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'own',
      issued_qty_int INTEGER NOT NULL DEFAULT 0
    );
  `)

  // ===== أرض الورشة (الحلول 19–24): سجل الحالات، الموافقات، صرف المواد، تذاكر الوقت =====
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS production_status_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      from_status TEXT NOT NULL,
      to_status TEXT NOT NULL,
      actor_user_id INTEGER REFERENCES users(id),
      actor_role TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prod_status_events_order ON production_status_events(production_order_id);

    CREATE TABLE IF NOT EXISTS production_order_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      approval_type TEXT NOT NULL,
      approver_name TEXT NOT NULL,
      approver_user_id INTEGER REFERENCES users(id),
      approved_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      revoked_at TEXT,
      revoked_by_user_id INTEGER REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_prod_approvals_order ON production_order_approvals(production_order_id);

    CREATE TABLE IF NOT EXISTS labor_efficiency_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department TEXT NOT NULL,
      stage TEXT NOT NULL,
      standard_minutes_per_piece_x1000 INTEGER NOT NULL DEFAULT 0,
      standard_minutes_per_order_x1000 INTEGER NOT NULL DEFAULT 0,
      updated_by_user_id INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL,
      UNIQUE (department, stage)
    );
    CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      field_name TEXT NOT NULL DEFAULT '',
      old_value_int INTEGER,
      new_value_int INTEGER,
      reason TEXT NOT NULL DEFAULT '',
      changed_by_user_id INTEGER REFERENCES users(id),
      changed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_price_history_entity ON price_history(entity_type, entity_id, changed_at);
    CREATE TABLE IF NOT EXISTS silk_quotation_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quotation_id INTEGER NOT NULL REFERENCES silk_quotations(id),
      version_no INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 0,
      unit_price_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      UNIQUE (quotation_id, version_no)
    );

    CREATE TABLE IF NOT EXISTS silk_quality_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      kind TEXT NOT NULL DEFAULT 'rework',
      issue_date TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 0,
      cost_int INTEGER NOT NULL DEFAULT 0,
      charged_to TEXT NOT NULL DEFAULT 'shop',
      note TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_silk_quality_order ON silk_quality_issues(production_order_id);
    CREATE INDEX IF NOT EXISTS idx_silk_quality_date ON silk_quality_issues(issue_date);

    CREATE TABLE IF NOT EXISTS production_material_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      issue_number TEXT NOT NULL UNIQUE,
      issue_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      notes TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      posted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_prod_material_issues_order ON production_material_issues(production_order_id);

    CREATE TABLE IF NOT EXISTS production_material_issue_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL REFERENCES production_material_issues(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      qty_int INTEGER NOT NULL,
      estimated_cost_int INTEGER NOT NULL DEFAULT 0,
      actual_cost_int INTEGER NOT NULL DEFAULT 0,
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      location_code TEXT NOT NULL DEFAULT 'MAIN',
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_prod_material_issue_lines_issue ON production_material_issue_lines(issue_id);

    CREATE TABLE IF NOT EXISTS production_time_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      employee_id INTEGER REFERENCES employees(id),
      worker_name TEXT NOT NULL,
      department TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT '',
      work_date TEXT NOT NULL,
      minutes_int INTEGER NOT NULL DEFAULT 0,
      qty_int INTEGER NOT NULL DEFAULT 0,
      hourly_cost_int INTEGER NOT NULL DEFAULT 0,
      piece_rate_int INTEGER NOT NULL DEFAULT 0,
      labor_cost_int INTEGER NOT NULL DEFAULT 0,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prod_time_tickets_order ON production_time_tickets(production_order_id);
    CREATE INDEX IF NOT EXISTS idx_prod_time_tickets_date ON production_time_tickets(work_date);
  `)

  ensureColumn('production_orders', 'variance_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('production_orders', 'variance_pct_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('production_orders', 'closed_at', `TEXT`)
  ensureColumn('production_orders', 'closed_by_user_id', `INTEGER`)

  ensureColumn('sewing_order_details', 'style_id', `INTEGER`)
  ensureColumn('sewing_order_details', 'style_version_id', `INTEGER`)
  ensureColumn('sewing_order_details', 'estimated_snapshot_json', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('sewing_order_details', 'has_actual_data', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('sewing_order_details', 'cancel_reason', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('sewing_order_details', 'notes', `TEXT NOT NULL DEFAULT ''`)

  seedSetting.run('sewing_waste_method', 'additive', '', null, null)
  seedSetting.run('sewing_labor_method', 'sam', '', null, null)
  seedSetting.run('sewing_sam_rate_basic', '1.2', 'ج.م/د', '0.1', '50')
  seedSetting.run('sewing_sam_rate_skilled', '1.8', 'ج.م/د', '0.1', '50')
  seedSetting.run('sewing_sam_rate_master', '2.5', 'ج.م/د', '0.1', '50')
  seedSetting.run('sewing_overhead_method', 'per_piece', '', null, null)
  seedSetting.run('sewing_overhead_value', '8', 'ج.م/%', '0', '500')
  seedSetting.run('sewing_vat_pct', '14', '%', '0', '30')
  seedSetting.run('sewing_over_bom_threshold_pct', '5', '%', '0', '100')

  // SEW-2 tables & settings (sewing_* only)
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS sewing_cutting_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      cut_date TEXT NOT NULL,
      item_id INTEGER NOT NULL REFERENCES items(id),
      roll_id INTEGER REFERENCES fabric_rolls(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      meters_consumed_int INTEGER NOT NULL DEFAULT 0,
      end_bits_waste_int INTEGER NOT NULL DEFAULT 0,
      total_cut_qty INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sewing_cutting_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cutting_log_id INTEGER NOT NULL REFERENCES sewing_cutting_logs(id),
      size TEXT NOT NULL,
      color TEXT NOT NULL,
      cut_qty INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sewing_defect_reasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS sewing_operation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      work_date TEXT NOT NULL,
      stage TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      operation_id INTEGER REFERENCES sewing_operations(id),
      bundle_code TEXT NOT NULL DEFAULT '',
      qty_good INTEGER NOT NULL DEFAULT 0,
      qty_defect INTEGER NOT NULL DEFAULT 0,
      qty_rework INTEGER NOT NULL DEFAULT 0,
      rework_target_stage TEXT,
      defect_reason_id INTEGER REFERENCES sewing_defect_reasons(id),
      minutes_worked INTEGER NOT NULL DEFAULT 0,
      piece_rate_int INTEGER NOT NULL DEFAULT 0,
      wage_int INTEGER NOT NULL DEFAULT 0,
      payroll_locked INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sew_op_logs_order_stage ON sewing_operation_logs(production_order_id, stage);
    CREATE INDEX IF NOT EXISTS idx_sew_op_logs_emp_date ON sewing_operation_logs(employee_id, work_date);

    CREATE TABLE IF NOT EXISTS employee_stage_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      stage TEXT NOT NULL,
      piece_rate_int INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(employee_id, stage)
    );

    CREATE TABLE IF NOT EXISTS sewing_packing_cartons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      carton_no TEXT NOT NULL,
      size TEXT NOT NULL,
      color TEXT NOT NULL,
      qty INTEGER NOT NULL DEFAULT 0,
      net_weight_kg_int INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sewing_delivery_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      delivery_number TEXT NOT NULL UNIQUE,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      delivered_date TEXT NOT NULL,
      delivered_qty INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `)

  const seedDefect = sqlite.prepare(
    `INSERT OR IGNORE INTO sewing_defect_reasons (code, name_ar, is_active) VALUES (?, ?, 1)`
  )
  seedDefect.run('DEF-01', 'عيب خياطة / غرزة')
  seedDefect.run('DEF-02', 'قطع أو ثقب بالقماش')
  seedDefect.run('DEF-03', 'بقعة أو اتساخ')
  seedDefect.run('DEF-04', 'اختلاف مقاس')
  seedDefect.run('DEF-05', 'عيب تشطيب / كي')

  seedSetting.run('sewing_over_cut_tolerance_pct', '5', '%', '0', '50')
  seedSetting.run('sewing_defect_threshold_pct', '3', '%', '0', '50')
  seedSetting.run('sewing_shift_hours', '8', 'ساعة', '1', '24')

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS silk_ink_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      item_id INTEGER REFERENCES items(id),
      fallback_price_per_kg_int INTEGER NOT NULL DEFAULT 0,
      additive_pct_x100 INTEGER NOT NULL DEFAULT 0,
      default_defect_pct_x100 INTEGER NOT NULL DEFAULT 300,
      is_special_ink INTEGER NOT NULL DEFAULT 0,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS silk_ink_deposits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ink_type_id INTEGER NOT NULL REFERENCES silk_ink_types(id),
      mesh_count INTEGER NOT NULL,
      fabric_type TEXT NOT NULL,
      grams_per_cm2_x10000 INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'default',
      calibrated_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS silk_press_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      press_type TEXT NOT NULL,
      name TEXT NOT NULL,
      color_count INTEGER NOT NULL,
      pieces_per_hour INTEGER NOT NULL,
      setup_minutes_per_screen INTEGER NOT NULL DEFAULT 15,
      machine_cost_per_hour_int INTEGER NOT NULL DEFAULT 0,
      crew_size INTEGER NOT NULL DEFAULT 2,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS work_centers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      monthly_direct_labor_int INTEGER NOT NULL DEFAULT 0,
      monthly_depreciation_int INTEGER NOT NULL DEFAULT 0,
      monthly_maintenance_int INTEGER NOT NULL DEFAULT 0,
      monthly_consumables_int INTEGER NOT NULL DEFAULT 0,
      monthly_space_int INTEGER NOT NULL DEFAULT 0,
      billable_hours_per_month INTEGER NOT NULL DEFAULT 0,
      cost_period TEXT NOT NULL DEFAULT 'monthly',
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS work_center_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      work_center_id INTEGER NOT NULL REFERENCES work_centers(id),
      hourly_rate_int INTEGER NOT NULL,
      total_monthly_cost_int INTEGER NOT NULL,
      billable_hours INTEGER NOT NULL,
      inputs_json TEXT NOT NULL DEFAULT '{}',
      computed_at TEXT NOT NULL,
      computed_by_user_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS silk_screens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      mesh_count INTEGER NOT NULL,
      frame_size TEXT NOT NULL,
      linked_design TEXT NOT NULL DEFAULT '',
      use_count INTEGER NOT NULL DEFAULT 0,
      max_uses INTEGER NOT NULL DEFAULT 50,
      status TEXT NOT NULL DEFAULT 'active',
      location TEXT NOT NULL DEFAULT 'SILKSCREEN',
      frame_cost_int INTEGER NOT NULL DEFAULT 0,
      mesh_cost_int INTEGER NOT NULL DEFAULT 0,
      emulsion_cost_int INTEGER NOT NULL DEFAULT 0,
      film_cost_int INTEGER NOT NULL DEFAULT 0,
      chemical_cost_int INTEGER NOT NULL DEFAULT 0,
      prep_minutes INTEGER NOT NULL DEFAULT 30,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS silk_color_recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS silk_color_recipe_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES silk_color_recipes(id),
      ink_type_id INTEGER NOT NULL REFERENCES silk_ink_types(id),
      ratio_pct_x100 INTEGER NOT NULL
    );
  `)

  // Silk Screen Part A app_settings (all editable, marked is_example=1)
  seedSetting.run('silk_defect_rate_pct', '3', '%', '0', '50')
  seedSetting.run('silk_ink_loss_pct', '5', '%', '0', '50')
  seedSetting.run('silk_fixed_ink_per_screen_g', '25', 'جم', '0', '500')
  seedSetting.run('silk_reclaim_cost_per_screen_egp', '15', 'ج.م', '0', '500')
  seedSetting.run('silk_finishing_minutes_per_piece', '0.5', 'دقيقة', '0', '30')
  seedSetting.run('silk_rush_surcharge_pct', '15', '%', '0', '100')
  seedSetting.run('silk_special_ink_surcharge_pct', '10', '%', '0', '100')
  seedSetting.run('silk_customer_blank_tolerance_pct', '2', '%', '0', '50')
  seedSetting.run('silk_cost_curve_breakpoints', '50,100,250,500,1000', 'قطعة', '1', '100000')
  seedSetting.run('silk_screen_amortization_mode', 'per_job', 'وضع', '0', '0')
  seedSetting.run('silk_screen_planned_reuses', '10', 'مرة', '1', '500')
  seedSetting.run('silk_rounding_policy', 'job_total_first', 'سياسة', '0', '0')
  seedSetting.run('silk_labor_rate_per_hour_egp', '45', 'ج.م/ساعة', '1', '1000')

  // Seed example Silk Screen master data (only if empty)
  const inkCount = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM silk_ink_types`).get() as { cnt: number }
  ).cnt
  if (inkCount === 0) {
    sqlite
      .prepare(
        `INSERT INTO silk_ink_types (code, name, item_id, fallback_price_per_kg_int, additive_pct_x100, default_defect_pct_x100, is_special_ink, is_example)
         VALUES
         ('INK-PLAST', 'بلاستيزول', NULL, 3200000, 500, 300, 0, 1),
         ('INK-WATER', 'حبر مائي', NULL, 2800000, 300, 300, 0, 1),
         ('INK-PUFF', 'باف بارز', NULL, 4800000, 500, 400, 1, 1),
         ('INK-FOIL', 'لاصق فويل', NULL, 5200000, 0, 400, 1, 1)`
      )
      .run()

    const seedDeposit = sqlite.prepare(
      `INSERT INTO silk_ink_deposits (ink_type_id, mesh_count, fabric_type, grams_per_cm2_x10000, source, calibrated_at, notes, is_example)
       VALUES (?, ?, ?, ?, 'example_seed', ?, 'معايرة مبدئية قابلة للتعديل', 1)`
    )
    for (const [inkId, mesh, fabric, gX10000] of [
      [1, 43, 'cotton', 55],
      [1, 55, 'cotton', 45],
      [1, 77, 'cotton', 32],
      [1, 90, 'cotton', 24],
      [2, 55, 'cotton', 38],
      [2, 77, 'cotton', 28],
      [3, 43, 'cotton', 70],
      [4, 43, 'cotton', 60]
    ] as const) {
      seedDeposit.run(inkId, mesh, fabric, gX10000, nowIso.slice(0, 10))
    }
  }

  const pressCount = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM silk_press_rates`).get() as { cnt: number }
  ).cnt
  if (pressCount === 0) {
    const seedPress = sqlite.prepare(
      `INSERT INTO silk_press_rates (code, press_type, name, color_count, pieces_per_hour, setup_minutes_per_screen, machine_cost_per_hour_int, crew_size, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    seedPress.run('PRS-MAN-1', 'manual_carousel', 'أوكتوبوس يدوي - 1 لون', 1, 180, 12, 350000, 2)
    seedPress.run('PRS-MAN-2', 'manual_carousel', 'أوكتوبوس يدوي - 2 لون', 2, 140, 15, 350000, 2)
    seedPress.run('PRS-MAN-4', 'manual_carousel', 'أوكتوبوس يدوي - 4 ألوان', 4, 100, 15, 450000, 2)
    seedPress.run('PRS-MAN-6', 'manual_carousel', 'أوكتوبوس يدوي - 6 ألوان', 6, 75, 18, 500000, 3)
    seedPress.run('PRS-AUT-4', 'automatic', 'أوتوماتيك - 4 ألوان', 4, 380, 20, 1800000, 2)
    seedPress.run('PRS-AUT-6', 'automatic', 'أوتوماتيك - 6 ألوان', 6, 320, 20, 2000000, 2)
  }

  // Silk Screen Part B: extend silkscreen_order_details safely + new tables
  const ssCols = new Set(
    (
      sqlite.prepare(`PRAGMA table_info(silkscreen_order_details)`).all() as Array<{
        name: string
      }>
    ).map((c) => c.name)
  )
  const addSsCol = (col: string, def: string) => {
    if (!ssCols.has(col)) {
      sqlite.exec(`ALTER TABLE silkscreen_order_details ADD COLUMN ${col} ${def}`)
    }
  }
  addSsCol('source_type', `TEXT NOT NULL DEFAULT 'external'`)
  addSsCol('sewing_order_id', `INTEGER`)
  addSsCol('product_name', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('positions_text', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('press_type', `TEXT NOT NULL DEFAULT 'manual_carousel'`)
  addSsCol('fabric_type', `TEXT NOT NULL DEFAULT 'cotton'`)
  addSsCol('priority', `TEXT NOT NULL DEFAULT 'normal'`)
  addSsCol('design_image_path', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('design_version', `TEXT NOT NULL DEFAULT 'v1'`)
  addSsCol('customer_approved', `INTEGER NOT NULL DEFAULT 0`)
  addSsCol('approval_locked', `INTEGER NOT NULL DEFAULT 0`)
  addSsCol('estimated_snapshot_json', `TEXT NOT NULL DEFAULT '{}'`)
  addSsCol('has_actual_data', `INTEGER NOT NULL DEFAULT 0`)
  addSsCol('cancel_reason', `TEXT NOT NULL DEFAULT ''`)

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS silk_order_matrix (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      size TEXT NOT NULL,
      garment_color TEXT NOT NULL,
      qty INTEGER NOT NULL,
      blanks_source TEXT NOT NULL DEFAULT 'customer',
      blank_item_id INTEGER REFERENCES items(id),
      issued_qty INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS silk_order_colors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      sort_order INTEGER NOT NULL,
      color_name TEXT NOT NULL,
      is_underbase INTEGER NOT NULL DEFAULT 0,
      ink_type_id INTEGER REFERENCES silk_ink_types(id),
      recipe_id INTEGER REFERENCES silk_color_recipes(id),
      mesh_count INTEGER NOT NULL DEFAULT 55,
      area_cm2 INTEGER NOT NULL DEFAULT 300,
      coverage_pct INTEGER NOT NULL DEFAULT 50,
      screen_id INTEGER REFERENCES silk_screens(id),
      screen_mode TEXT NOT NULL DEFAULT 'new',
      planned_ink_g INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS silk_order_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      note_text TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS silk_stage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      work_date TEXT NOT NULL,
      shift_name TEXT NOT NULL DEFAULT 'صباحي',
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      good_qty INTEGER NOT NULL DEFAULT 0,
      defect_qty INTEGER NOT NULL DEFAULT 0,
      setup_minutes INTEGER NOT NULL DEFAULT 0,
      print_minutes INTEGER NOT NULL DEFAULT 0,
      cure_minutes INTEGER NOT NULL DEFAULT 0,
      finishing_minutes INTEGER NOT NULL DEFAULT 0,
      order_color_id INTEGER REFERENCES silk_order_colors(id),
      ink_out_g INTEGER NOT NULL DEFAULT 0,
      ink_returned_g INTEGER NOT NULL DEFAULT 0,
      spoiled_own_qty INTEGER NOT NULL DEFAULT 0,
      spoiled_customer_qty INTEGER NOT NULL DEFAULT 0,
      defect_reason TEXT NOT NULL DEFAULT '',
      piece_rate_int INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS silk_delivery_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      delivery_number TEXT NOT NULL UNIQUE,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      delivered_date TEXT NOT NULL,
      delivered_qty INTEGER NOT NULL DEFAULT 0,
      receiver_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_silk_delivery_order ON silk_delivery_notes(production_order_id);

    CREATE TABLE IF NOT EXISTS silk_machine_stops (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER REFERENCES production_orders(id),
      machine_name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT 'other',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      minutes INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_silk_stops_started ON silk_machine_stops(started_at);

    CREATE TABLE IF NOT EXISTS silk_ink_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      recipe_id INTEGER REFERENCES silk_color_recipes(id),
      ink_type_id INTEGER REFERENCES silk_ink_types(id),
      mix_date TEXT NOT NULL,
      batch_weight_g INTEGER NOT NULL,
      leftover_g INTEGER NOT NULL DEFAULT 0,
      leftover_action TEXT NOT NULL DEFAULT 'none',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS silk_calibration_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ink_type_id INTEGER NOT NULL REFERENCES silk_ink_types(id),
      mesh_count INTEGER NOT NULL,
      fabric_type TEXT NOT NULL,
      suggested_deposit_g_x10000 INTEGER NOT NULL,
      suggested_defect_pct_x100 INTEGER NOT NULL,
      suggested_pieces_per_hour INTEGER NOT NULL,
      sample_size INTEGER NOT NULL,
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT NOT NULL
    );

    -- سجل صيانة ماكينات السلك سكرين (حل 23): الساقية والمكبس والفانوس.
    CREATE TABLE IF NOT EXISTS silk_machine_maintenance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_type TEXT NOT NULL DEFAULT 'press',
      machine_name TEXT NOT NULL DEFAULT '',
      maint_type TEXT NOT NULL DEFAULT 'clean',
      maint_date TEXT NOT NULL,
      cost_int INTEGER NOT NULL DEFAULT 0,
      pieces_since_last_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

  `)

  seedSetting.run('silk_shift_hours', '8', 'ساعة', '1', '24')
  seedSetting.run('silk_variance_green_pct', '5', '%', '0', '50')
  seedSetting.run('silk_variance_orange_pct', '15', '%', '0', '100')
  seedSetting.run('silk_over_issue_threshold_pct', '10', '%', '0', '100')

  // إعدادات التنبيهات الجديدة (حل 18 + 23 + 30). القيم مبدئية ومعلّمة كـ«مثال»
  // عشان تتراجع من شاشة الإعدادات؛ وصيانة السلك صفر = مفيش تنبيه لحد ما يتحدد.
  const seedExampleSetting = sqlite.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
     VALUES (?, ?, ?, ?, ?, 1)`
  )
  seedExampleSetting.run('acc_cheque_due_lead_days', '7', 'يوم', '0', '90')
  seedExampleSetting.run('collection_due_lead_days', '7', 'يوم', '0', '90')
  seedExampleSetting.run('silk_maint_interval_pieces', '0', 'قطعة', '0', '1000000')
  seedExampleSetting.run('whatsapp_country_code', '20', '', null, null)

  // Silk Screen Part C: print sheet columns, positions table & settings
  addSsCol('curing_temp_c', `INTEGER NOT NULL DEFAULT 160`)
  addSsCol('curing_time_sec', `INTEGER NOT NULL DEFAULT 90`)
  addSsCol('squeegee_notes', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('customer_approved_at', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('artwork_file_path', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('print_count', `INTEGER NOT NULL DEFAULT 0`)

  const matCols = new Set(
    (sqlite.prepare(`PRAGMA table_info(silk_order_matrix)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  )
  if (!matCols.has('garment_hex')) {
    sqlite.exec(`ALTER TABLE silk_order_matrix ADD COLUMN garment_hex TEXT NOT NULL DEFAULT '#111827'`)
  }
  if (!matCols.has('roll_box_ref')) {
    sqlite.exec(`ALTER TABLE silk_order_matrix ADD COLUMN roll_box_ref TEXT NOT NULL DEFAULT ''`)
  }

  const colCols = new Set(
    (sqlite.prepare(`PRAGMA table_info(silk_order_colors)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  )
  if (!colCols.has('position_id')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN position_id INTEGER`)
  }
  if (!colCols.has('hex_code')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN hex_code TEXT NOT NULL DEFAULT '#000000'`)
  }
  if (!colCols.has('pantone_code')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN pantone_code TEXT NOT NULL DEFAULT ''`)
  }
  if (!colCols.has('flash_after')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN flash_after INTEGER NOT NULL DEFAULT 0`)
  }
  if (!colCols.has('notes')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN notes TEXT NOT NULL DEFAULT ''`)
  }
  // لون الخامة اللي اللون المطبوع بيتطبع عليه (ممكن يكون أكتر من لون خامة في نفس الأمر)
  if (!colCols.has('garment_color')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN garment_color TEXT NOT NULL DEFAULT ''`)
  }
  if (!colCols.has('garment_hex')) {
    sqlite.exec(`ALTER TABLE silk_order_colors ADD COLUMN garment_hex TEXT NOT NULL DEFAULT '#111827'`)
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS silk_order_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      position_type TEXT NOT NULL DEFAULT 'front',
      width_cm INTEGER NOT NULL DEFAULT 25,
      height_cm INTEGER NOT NULL DEFAULT 30,
      offset_from_collar_cm INTEGER NOT NULL DEFAULT 8,
      offset_from_center_cm INTEGER NOT NULL DEFAULT 0,
      reference_point TEXT NOT NULL DEFAULT 'collar',
      per_size_overrides_json TEXT NOT NULL DEFAULT '{}',
      rotation_deg INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    -- فهارس السلك سكرين (حل 13): القوايم والتجميعات بتقرأ بالأمر، وبلا فهرس
    -- كانت كل شاشة بتعدي على الجدول كله.
    CREATE INDEX IF NOT EXISTS idx_silk_matrix_order ON silk_order_matrix(production_order_id);
    CREATE INDEX IF NOT EXISTS idx_silk_colors_order ON silk_order_colors(production_order_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_silk_positions_order ON silk_order_positions(production_order_id);
    CREATE INDEX IF NOT EXISTS idx_silk_notes_order ON silk_order_notes(production_order_id);
    CREATE INDEX IF NOT EXISTS idx_silk_stage_logs_order ON silk_stage_logs(production_order_id, work_date);
    CREATE INDEX IF NOT EXISTS idx_silk_stage_logs_emp_date ON silk_stage_logs(employee_id, work_date);
    CREATE INDEX IF NOT EXISTS idx_silk_stage_logs_work_date ON silk_stage_logs(work_date);
    CREATE INDEX IF NOT EXISTS idx_silk_screens_status ON silk_screens(status);
    CREATE INDEX IF NOT EXISTS idx_silk_maint_machine ON silk_machine_maintenance(machine_type, maint_date);
  `)

  seedSetting.run('silk_require_print_sheet_fields', 'true', 'منطقي', '0', '1')
  seedSetting.run('silk_print_show_customer_name', 'true', 'منطقي', '0', '1')
  seedSetting.run('silk_print_default_copies', '1', 'نسخة', '1', '20')
  seedSetting.run('silk_default_curing_temp_c', '160', 'م°', '80', '250')
  seedSetting.run('silk_default_curing_time_sec', '90', 'ثانية', '10', '600')
  seedSetting.run('silk_default_squeegee_notes', 'ضغط متوسط - زاوية 75 درجة', 'نص', '0', '0')

  // مسودات الفورم (حل 2): المسودة بتعيش بعد قفل الشاشة أو انقطاع الكهربا،
  // وكل مستخدم عنده مسوداته لوحده على نفس الجهاز.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS form_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      scope TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, scope)
    );
    CREATE INDEX IF NOT EXISTS idx_form_drafts_updated_at ON form_drafts(updated_at);
  `)
  seedSetting.run('draft_retention_days', '14', 'يوم', '1', '365')

  // أسباب عيوب السلك سكرين (حل 16): قائمة ثابتة بكود واسم زي جدول الخياطة،
  // بدل نص حر كل عامل بيكتبه بطريقته.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS silk_defect_reasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );
  `)
  const seedSilkDefect = sqlite.prepare(
    `INSERT OR IGNORE INTO silk_defect_reasons (code, name_ar, is_active) VALUES (?, ?, 1)`
  )
  seedSilkDefect.run('SDF-01', 'ترحيل الحبر بين الألوان')
  seedSilkDefect.run('SDF-02', 'انسداد في الشاشة / شبكة مسدودة')
  seedSilkDefect.run('SDF-03', 'اختلاف درجة اللون عن المعتمد')
  seedSilkDefect.run('SDF-04', 'عدم تطابق الطبقات (ريجستريشن)')
  seedSilkDefect.run('SDF-05', 'طبعة ناقصة / حبر قليل')
  seedSilkDefect.run('SDF-06', 'حبر زايد / تلطيخ')
  seedSilkDefect.run('SDF-07', 'تصلب ناقص أو زيادة حرارة (كيورنج)')
  seedSilkDefect.run('SDF-08', 'الحبر بيطلع في الغسيل / ثبات ضعيف')
  seedSilkDefect.run('SDF-09', 'خدش أو ثقب في الشبلونة أثر على الطبعة')
  seedSilkDefect.run('SDF-10', 'اتساخ القطعة (حبر أو زيت)')
  seedSilkDefect.run('SDF-11', 'تمدّد أو انكماش القماش أثر على المقاس')
  seedSilkDefect.run('SDF-12', 'عيب في القطعة نفسها (خامة)')

  const stageCols = new Set(
    (sqlite.prepare(`PRAGMA table_info(silk_stage_logs)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  )
  if (!stageCols.has('defect_reason_id')) {
    sqlite.exec(
      `ALTER TABLE silk_stage_logs ADD COLUMN defect_reason_id INTEGER REFERENCES silk_defect_reasons(id)`
    )
  }

  // نسخة التصميم جوه مجلد البرنامج وبصمتها (حل 5): الأمر ما يفضلش بلا تصميم
  // لو الفلاشة اتشالت أو الملف الأصلي اتحرك.
  addSsCol('design_image_hash', `TEXT NOT NULL DEFAULT ''`)
  addSsCol('design_image_bytes', `INTEGER NOT NULL DEFAULT 0`)
  addSsCol('design_image_stored_at', `TEXT NOT NULL DEFAULT ''`)

  // DTF Part A tables & seeds
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS dtf_printers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      printable_width_cm INTEGER NOT NULL DEFAULT 60,
      speed_draft_m2_hr_x100 INTEGER NOT NULL DEFAULT 1800,
      speed_normal_m2_hr_x100 INTEGER NOT NULL DEFAULT 1200,
      speed_high_m2_hr_x100 INTEGER NOT NULL DEFAULT 800,
      white_ink_mode INTEGER NOT NULL DEFAULT 1,
      electricity_kw_x100 INTEGER NOT NULL DEFAULT 250,
      electricity_tariff_int INTEGER NOT NULL DEFAULT 25000,
      purchase_cost_int INTEGER NOT NULL DEFAULT 0,
      life_hours INTEGER NOT NULL DEFAULT 10000,
      head_cost_int INTEGER NOT NULL DEFAULT 0,
      head_life_m2 INTEGER NOT NULL DEFAULT 2000,
      monthly_maint_int INTEGER NOT NULL DEFAULT 0,
      monthly_hours INTEGER NOT NULL DEFAULT 160,
      waste_ink_ml_per_job INTEGER NOT NULL DEFAULT 5,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dtf_consumables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      item_id INTEGER REFERENCES items(id),
      width_cm INTEGER NOT NULL DEFAULT 60,
      roll_length_m INTEGER NOT NULL DEFAULT 100,
      unit_volume_ml_or_g INTEGER NOT NULL DEFAULT 1000,
      fallback_unit_cost_int INTEGER NOT NULL DEFAULT 0,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dtf_consumption_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quality_mode TEXT NOT NULL UNIQUE,
      cmyk_ml_per_m2_x100 INTEGER NOT NULL,
      white_ml_per_m2_x100 INTEGER NOT NULL,
      powder_g_per_m2_x100 INTEGER NOT NULL,
      default_white_coverage_pct INTEGER NOT NULL DEFAULT 80,
      ink_loss_pct_x100 INTEGER NOT NULL DEFAULT 500,
      powder_loss_pct_x100 INTEGER NOT NULL DEFAULT 800,
      source TEXT NOT NULL DEFAULT 'default',
      calibrated_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dtf_press_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      garment_type TEXT NOT NULL,
      oven_cost_per_hour_int INTEGER NOT NULL DEFAULT 0,
      press_temp_c INTEGER NOT NULL DEFAULT 160,
      press_seconds INTEGER NOT NULL DEFAULT 15,
      press_cost_per_hour_int INTEGER NOT NULL DEFAULT 0,
      pieces_per_hour INTEGER NOT NULL DEFAULT 60,
      is_example INTEGER NOT NULL DEFAULT 0
    );
  `)

  seedSetting.run('dtf_side_margin_cm', '1', 'سم', '0', '10')
  seedSetting.run('dtf_top_bottom_margin_cm', '1.5', 'سم', '0', '10')
  seedSetting.run('dtf_design_gap_cm', '0.5', 'سم', '0', '5')
  seedSetting.run('dtf_max_sheet_length_m', '5', 'متر', '0.5', '100')
  seedSetting.run('dtf_allow_multi_order_sheet', 'true', 'منطقي', '0', '1')
  seedSetting.run('dtf_defect_rate_pct', '3', '%', '0', '50')
  seedSetting.run('dtf_handling_min_per_sheet', '5', 'دقيقة', '0', '60')
  seedSetting.run('dtf_handling_min_per_piece', '0.25', 'دقيقة', '0', '15')
  seedSetting.run('dtf_labor_rate_per_hour_egp', '50', 'ج.م/ساعة', '1', '1000')
  seedSetting.run('dtf_rush_surcharge_pct', '15', '%', '0', '100')
  seedSetting.run('dtf_special_film_surcharge_pct', '20', '%', '0', '100')
  seedSetting.run('dtf_customer_blank_tolerance_pct', '2', '%', '0', '50')
  seedSetting.run('dtf_cost_curve_breakpoints_m', '1,5,10,25,50', 'متر', '1', '500')
  seedSetting.run('dtf_powder_basis', 'printed_area', 'أساس', '0', '0')
  seedSetting.run('dtf_rounding_policy', 'job_total_first', 'سياسة', '0', '0')

  const dtfPrinterCnt = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM dtf_printers`).get() as { cnt: number }
  ).cnt
  if (dtfPrinterCnt === 0) {
    sqlite
      .prepare(
        `INSERT INTO dtf_printers
         (code, name, printable_width_cm, speed_draft_m2_hr_x100, speed_normal_m2_hr_x100,
          speed_high_m2_hr_x100, white_ink_mode, electricity_kw_x100, electricity_tariff_int,
          purchase_cost_int, life_hours, head_cost_int, head_life_m2, monthly_maint_int,
          monthly_hours, waste_ink_ml_per_job, is_example)
         VALUES ('DTF-P1', 'طابعة DTF 60 سم (2 هيد)', 60, 1800, 1200, 800, 1, 250, 25000, 1800000000, 10000, 250000000, 2000, 15000000, 160, 5, 1)`
      )
      .run()
  }

  const dtfConsCnt = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM dtf_consumables`).get() as { cnt: number }
  ).cnt
  if (dtfConsCnt === 0) {
    const insC = sqlite.prepare(
      `INSERT INTO dtf_consumables
       (code, kind, name, item_id, width_cm, roll_length_m, unit_volume_ml_or_g, fallback_unit_cost_int, is_example)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 1)`
    )
    insC.run('DTF-FLM-60', 'film', 'رول فيلم DTF 60 سم × 100 م', 60, 100, 100, 450000) // 45 EGP/m
    insC.run('DTF-PWD-1K', 'powder', 'بودرة بوليمر بيضاء (1 كجم)', 0, 0, 1000, 3500000) // 350 EGP/kg -> 0.35 EGP/g
    insC.run('DTF-INK-CMYK', 'cmyk_ink', 'طقم أحبار CMYK (1000 مل)', 0, 0, 1000, 6500000) // 0.65 EGP/ml
    insC.run('DTF-INK-WHT', 'white_ink', 'حبر أبيض DTF (1000 مل)', 0, 0, 1000, 8000000) // 0.80 EGP/ml
  }

  const dtfRateCnt = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM dtf_consumption_rates`).get() as { cnt: number }
  ).cnt
  if (dtfRateCnt === 0) {
    const insR = sqlite.prepare(
      `INSERT INTO dtf_consumption_rates
       (quality_mode, cmyk_ml_per_m2_x100, white_ml_per_m2_x100, powder_g_per_m2_x100,
        default_white_coverage_pct, ink_loss_pct_x100, powder_loss_pct_x100, source, calibrated_at, notes, is_example)
       VALUES (?, ?, ?, ?, 80, 500, 800, 'example_seed', ?, 'معايرة مبدئية قابلة للتعديل', 1)`
    )
    const dStr = nowIso.slice(0, 10)
    insR.run('draft', 650, 950, 1400, dStr) // 6.5 ml CMYK, 9.5 ml W, 14 g powder/m2
    insR.run('normal', 900, 1300, 1800, dStr) // 9.0 ml CMYK, 13.0 ml W, 18 g powder/m2
    insR.run('high', 1250, 1750, 2200, dStr) // 12.5 ml CMYK, 17.5 ml W, 22 g powder/m2
  }

  const dtfPressCnt = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM dtf_press_profiles`).get() as { cnt: number }
  ).cnt
  if (dtfPressCnt === 0) {
    sqlite
      .prepare(
        `INSERT INTO dtf_press_profiles
         (code, garment_type, oven_cost_per_hour_int, press_temp_c, press_seconds, press_cost_per_hour_int, pieces_per_hour, is_example)
         VALUES ('DTF-PRS-TSH', 'تيشيرت قطن', 350000, 160, 15, 250000, 60, 1)`
      )
      .run()
  }

  // DTF Part B: extend dtf_order_details safely + new tables
  const dtfCols = new Set(
    (sqlite.prepare(`PRAGMA table_info(dtf_order_details)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  )
  const addDtfCol = (col: string, def: string) => {
    if (!dtfCols.has(col)) {
      sqlite.exec(`ALTER TABLE dtf_order_details ADD COLUMN ${col} ${def}`)
    }
  }
  addDtfCol('service_type', `TEXT NOT NULL DEFAULT 'film_only'`)
  addDtfCol('source_type', `TEXT NOT NULL DEFAULT 'external'`)
  addDtfCol('sewing_order_id', `INTEGER`)
  addDtfCol('printer_id', `INTEGER`)
  addDtfCol('quality_mode', `TEXT NOT NULL DEFAULT 'normal'`)
  addDtfCol('white_ink_mode', `INTEGER NOT NULL DEFAULT 1`)
  addDtfCol('priority', `TEXT NOT NULL DEFAULT 'normal'`)
  addDtfCol('shift_name', `TEXT NOT NULL DEFAULT 'صباحي'`)
  addDtfCol('supervisor_name', `TEXT NOT NULL DEFAULT ''`)
  addDtfCol('estimated_snapshot_json', `TEXT NOT NULL DEFAULT '{}'`)
  addDtfCol('has_actual_data', `INTEGER NOT NULL DEFAULT 0`)
  addDtfCol('cancel_reason', `TEXT NOT NULL DEFAULT ''`)
  addDtfCol('press_temp_c', `INTEGER NOT NULL DEFAULT 160`)
  addDtfCol('press_seconds', `INTEGER NOT NULL DEFAULT 15`)
  addDtfCol('press_pressure', `TEXT NOT NULL DEFAULT 'ضغط متوسط'`)
  addDtfCol('print_count', `INTEGER NOT NULL DEFAULT 0`)

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS dtf_order_designs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      design_name TEXT NOT NULL,
      image_path TEXT NOT NULL DEFAULT '',
      width_cm INTEGER NOT NULL,
      height_cm INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      allow_rotation INTEGER NOT NULL DEFAULT 1,
      customer_approved INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS dtf_order_garments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      garment_type TEXT NOT NULL DEFAULT 'تيشيرت',
      fabric_type TEXT NOT NULL DEFAULT 'cotton',
      size TEXT NOT NULL,
      garment_color TEXT NOT NULL,
      garment_hex TEXT NOT NULL DEFAULT '#111827',
      qty INTEGER NOT NULL,
      blanks_source TEXT NOT NULL DEFAULT 'customer',
      blank_item_id INTEGER REFERENCES items(id),
      issued_qty INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dtf_sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_number TEXT NOT NULL UNIQUE,
      roll_item_id INTEGER REFERENCES items(id),
      roll_id INTEGER REFERENCES fabric_rolls(id),
      printer_id INTEGER REFERENCES dtf_printers(id),
      quality_mode TEXT NOT NULL DEFAULT 'normal',
      roll_width_cm INTEGER NOT NULL DEFAULT 60,
      planned_length_m_int INTEGER NOT NULL DEFAULT 0,
      used_length_m_int INTEGER NOT NULL DEFAULT 0,
      spoiled_length_m_int INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'planned',
      layout_svg TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dtf_sheet_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_id INTEGER NOT NULL REFERENCES dtf_sheets(id),
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      design_area_m2_x10000 INTEGER NOT NULL DEFAULT 0,
      share_fraction_x10000 INTEGER NOT NULL DEFAULT 10000
    );

    CREATE TABLE IF NOT EXISTS dtf_sheet_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_id INTEGER NOT NULL REFERENCES dtf_sheets(id),
      work_date TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      start_time TEXT NOT NULL DEFAULT '',
      end_time TEXT NOT NULL DEFAULT '',
      meters_printed_int INTEGER NOT NULL DEFAULT 0,
      meters_spoiled_int INTEGER NOT NULL DEFAULT 0,
      spoil_reason TEXT NOT NULL DEFAULT '',
      cmyk_ink_ml INTEGER NOT NULL DEFAULT 0,
      white_ink_ml INTEGER NOT NULL DEFAULT 0,
      powder_out_g INTEGER NOT NULL DEFAULT 0,
      powder_returned_g INTEGER NOT NULL DEFAULT 0,
      curing_minutes INTEGER NOT NULL DEFAULT 0,
      pressed_good_qty INTEGER NOT NULL DEFAULT 0,
      pressed_defect_qty INTEGER NOT NULL DEFAULT 0,
      spoiled_own_garments INTEGER NOT NULL DEFAULT 0,
      spoiled_cust_garments INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dtf_maintenance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      printer_id INTEGER NOT NULL REFERENCES dtf_printers(id),
      maint_type TEXT NOT NULL,
      maint_date TEXT NOT NULL,
      cost_int INTEGER NOT NULL DEFAULT 0,
      meters_since_last_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dtf_calibration_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quality_mode TEXT NOT NULL,
      suggested_cmyk_ml_m2_x100 INTEGER NOT NULL,
      suggested_white_ml_m2_x100 INTEGER NOT NULL,
      suggested_powder_g_m2_x100 INTEGER NOT NULL,
      suggested_speed_m2_hr_x100 INTEGER NOT NULL,
      suggested_defect_pct_x100 INTEGER NOT NULL,
      sample_size INTEGER NOT NULL,
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT NOT NULL
    );
  `)

  seedSetting.run('dtf_require_print_sheet_fields', 'true', 'منطقي', '0', '1')
  seedSetting.run('dtf_variance_green_pct', '5', '%', '0', '50')
  seedSetting.run('dtf_variance_orange_pct', '15', '%', '0', '100')
  seedSetting.run('dtf_over_issue_threshold_pct', '10', '%', '0', '100')
  seedSetting.run('dtf_maint_interval_meters', '500', 'متر', '10', '10000')
  seedSetting.run('dtf_default_press_temp_c', '160', 'م°', '80', '250')
  seedSetting.run('dtf_default_press_seconds', '15', 'ثانية', '3', '120')
  seedSetting.run('dtf_default_press_pressure', 'ضغط متوسط', 'نص', '0', '0')

  // DTF Part C: pricing tiers, overrides, quotations & settings
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS dtf_pricing_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tier_kind TEXT NOT NULL,
      name TEXT NOT NULL,
      roll_width_cm INTEGER NOT NULL DEFAULT 60,
      min_qty_or_cm2 INTEGER NOT NULL DEFAULT 1,
      max_qty_or_cm2 INTEGER NOT NULL DEFAULT 999999,
      unit_price_int INTEGER NOT NULL,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dtf_customer_pricing_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      discount_pct_x100 INTEGER NOT NULL DEFAULT 0,
      custom_price_per_meter_int INTEGER
    );

    CREATE TABLE IF NOT EXISTS dtf_quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      quote_date TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      subtotal_int INTEGER NOT NULL DEFAULT 0,
      vat_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      converted_order_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dtf_quotation_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quotation_id INTEGER NOT NULL REFERENCES dtf_quotations(id),
      description TEXT NOT NULL,
      service_type TEXT NOT NULL DEFAULT 'film_only',
      qty INTEGER NOT NULL,
      unit_price_int INTEGER NOT NULL,
      line_total_int INTEGER NOT NULL,
      frozen_cost_snapshot_json TEXT NOT NULL,
      input_payload_json TEXT NOT NULL DEFAULT '{}'
    );
  `)

  seedSetting.run('dtf_min_order_charge_egp', '150', 'ج.م', '0', '5000')
  seedSetting.run('dtf_setup_artwork_fee_egp', '50', 'ج.م', '0', '2000')
  seedSetting.run('dtf_target_margin_pct', '35', '%', '0', '90')
  seedSetting.run('dtf_min_margin_pct', '15', '%', '0', '90')

  const tierCnt = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM dtf_pricing_tiers`).get() as { cnt: number }
  ).cnt
  if (tierCnt === 0) {
    const insT = sqlite.prepare(
      `INSERT INTO dtf_pricing_tiers (tier_kind, name, roll_width_cm, min_qty_or_cm2, max_qty_or_cm2, unit_price_int, is_example)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    )
    insT.run('by_meter', 'متر 60 سم (1-4 م)', 60, 1, 4, 2200000) // 220 EGP/m
    insT.run('by_meter', 'متر 60 سم (5-19 م)', 60, 5, 19, 1850000) // 185 EGP/m
    insT.run('by_meter', 'متر 60 سم (20+ م)', 60, 20, 999999, 1500000) // 150 EGP/m
    insT.run('by_transfer_band', 'شعار صغير (حتى 150 سم²)', 60, 1, 150, 180000) // 18 EGP
    insT.run('by_transfer_band', 'طبعة متوسطة (151-600 سم²)', 60, 151, 600, 350000) // 35 EGP
    insT.run('by_transfer_band', 'طبعة كبيرة (601+ سم²)', 60, 601, 999999, 600000) // 60 EGP
    insT.run('by_pressed_piece', 'كبس قطعة (1-49)', 60, 1, 49, 450000) // 45 EGP
    insT.run('by_pressed_piece', 'كبس قطعة (50+)', 60, 50, 999999, 350000) // 35 EGP
  }

  // TASK LC Part A tables & seeds
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS lc_machines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      machine_type TEXT NOT NULL,
      name TEXT NOT NULL,
      work_width_mm INTEGER NOT NULL DEFAULT 1300,
      work_height_mm INTEGER NOT NULL DEFAULT 900,
      laser_power_w INTEGER NOT NULL DEFAULT 100,
      tube_life_hours INTEGER NOT NULL DEFAULT 4000,
      tube_cost_int INTEGER NOT NULL DEFAULT 0,
      lens_interval_hours INTEGER NOT NULL DEFAULT 500,
      lens_cost_int INTEGER NOT NULL DEFAULT 0,
      blade_cost_int INTEGER NOT NULL DEFAULT 0,
      blade_life_meters INTEGER NOT NULL DEFAULT 1000,
      electricity_kw_x100 INTEGER NOT NULL DEFAULT 200,
      electricity_tariff_int INTEGER NOT NULL DEFAULT 25000,
      purchase_cost_int INTEGER NOT NULL DEFAULT 0,
      life_hours INTEGER NOT NULL DEFAULT 10000,
      air_assist_per_hour_int INTEGER NOT NULL DEFAULT 0,
      monthly_maint_int INTEGER NOT NULL DEFAULT 0,
      monthly_hours INTEGER NOT NULL DEFAULT 160,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lc_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      item_id INTEGER REFERENCES items(id),
      format_type TEXT NOT NULL DEFAULT 'sheet',
      thickness_mm_x10 INTEGER NOT NULL DEFAULT 30,
      width_mm INTEGER NOT NULL DEFAULT 1200,
      length_mm INTEGER NOT NULL DEFAULT 800,
      color_finish TEXT NOT NULL DEFAULT '',
      fallback_unit_cost_int INTEGER NOT NULL DEFAULT 0,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lc_compatibility_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      material_category TEXT NOT NULL,
      machine_type TEXT NOT NULL,
      status TEXT NOT NULL,
      safety_note TEXT NOT NULL DEFAULT '',
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lc_process_params (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id INTEGER NOT NULL REFERENCES lc_machines(id),
      material_id INTEGER NOT NULL REFERENCES lc_materials(id),
      operation TEXT NOT NULL,
      speed_mm_s INTEGER NOT NULL DEFAULT 20,
      power_pct INTEGER NOT NULL DEFAULT 65,
      passes INTEGER NOT NULL DEFAULT 1,
      line_interval_mm_x100 INTEGER NOT NULL DEFAULT 10,
      blade_force INTEGER NOT NULL DEFAULT 0,
      kerf_mm_x100 INTEGER NOT NULL DEFAULT 20,
      pierce_time_sec_x10 INTEGER NOT NULL DEFAULT 5,
      source TEXT NOT NULL DEFAULT 'default',
      calibrated_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lc_remnants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      material_id INTEGER NOT NULL REFERENCES lc_materials(id),
      width_mm INTEGER NOT NULL,
      length_mm INTEGER NOT NULL,
      is_irregular INTEGER NOT NULL DEFAULT 0,
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      location TEXT NOT NULL DEFAULT 'LC',
      is_usable INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lc_finishing_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      step_code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      basis TEXT NOT NULL DEFAULT 'per_piece',
      minutes_per_unit_x100 INTEGER NOT NULL DEFAULT 50,
      consumable_cost_per_unit_int INTEGER NOT NULL DEFAULT 0,
      is_example INTEGER NOT NULL DEFAULT 0
    );
  `)

  seedSetting.run('lc_defect_rate_pct', '2', '%', '0', '50')
  seedSetting.run('lc_setup_minutes', '15', 'دقيقة', '0', '180')
  seedSetting.run('lc_labor_rate_per_hour_egp', '50', 'ج.م/ساعة', '1', '1000')
  seedSetting.run('lc_plotter_travel_factor', '0.15', 'نسبة', '0', '2')
  seedSetting.run('lc_remnant_credit_pct', '60', '%', '0', '100')
  seedSetting.run('lc_min_remnant_cm2', '200', 'سم²', '10', '10000')
  seedSetting.run('lc_try_offcuts_first', 'true', 'منطقي', '0', '1')
  seedSetting.run('lc_allow_multi_order_sheet', 'true', 'منطقي', '0', '1')
  seedSetting.run('lc_rush_surcharge_pct', '15', '%', '0', '100')
  seedSetting.run('lc_thick_material_surcharge_pct', '10', '%', '0', '100')
  seedSetting.run('lc_customer_blank_tolerance_pct', '2', '%', '0', '50')
  seedSetting.run('lc_cost_curve_breakpoints', '1,10,50,100,500', 'قطعة', '1', '100000')
  seedSetting.run('lc_rounding_policy', 'job_total_first', 'سياسة', '0', '0')

  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM lc_machines`).get() as { cnt: number }).cnt === 0) {
    const insM = sqlite.prepare(
      `INSERT INTO lc_machines
       (code, machine_type, name, work_width_mm, work_height_mm, laser_power_w, tube_life_hours,
        tube_cost_int, lens_interval_hours, lens_cost_int, blade_cost_int, blade_life_meters,
        electricity_kw_x100, electricity_tariff_int, purchase_cost_int, life_hours,
        air_assist_per_hour_int, monthly_maint_int, monthly_hours, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    insM.run('LC-LAS-100', 'co2_laser', 'ليزر CO2 130×90 سم (100W)', 1300, 900, 100, 4000, 90000000, 500, 15000000, 0, 1000, 220, 25000, 1200000000, 10000, 150000, 8000000, 160)
    insM.run('LC-PLT-60', 'cutter_plotter', 'كتر بلوتر 60 سم', 600, 50000, 0, 1, 0, 1, 0, 1500000, 1000, 30, 25000, 250000000, 8000, 0, 2000000, 160)
  }

  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM lc_materials`).get() as { cnt: number }).cnt === 0) {
    const insMat = sqlite.prepare(
      `INSERT INTO lc_materials
       (sku, name, category, item_id, format_type, thickness_mm_x10, width_mm, length_mm, color_finish, fallback_unit_cost_int, is_example)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1)`
    )
    insMat.run('LC-ACR-3', 'أكريليك 3 مم (لوح 120×80)', 'acrylic', 'sheet', 30, 1200, 800, 'شفاف', 4200000)
    insMat.run('LC-MDF-3', 'خشب MDF 3 مم (لوح 120×80)', 'mdf', 'sheet', 30, 1200, 800, 'طبيعي', 1400000)
    insMat.run('LC-HTV-60', 'فينيل حراري HTV (رول 60 سم)', 'htv', 'roll', 2, 600, 25000, 'أسود', 1200000) // 120 EGP/m
    insMat.run('LC-PVC-60', 'فينيل لاصق PVC (رول 60 سم)', 'pvc', 'roll', 2, 600, 50000, 'أبيض', 850000)
  }

  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM lc_compatibility_rules`).get() as { cnt: number }).cnt === 0) {
    const insC = sqlite.prepare(
      `INSERT INTO lc_compatibility_rules (material_category, machine_type, status, safety_note, is_example)
       VALUES (?, ?, ?, ?, 1)`
    )
    insC.run('pvc', 'co2_laser', 'forbidden', 'ممنوع تماماً: غاز الكلور السام وتلف عدسات وميكانيكا الليزر')
    insC.run('vinyl_adhesive', 'co2_laser', 'forbidden', 'ممنوع: فينيل PVC يطلق أبخرة كلور سامة على الليزر')
    insC.run('rubber_chlorine', 'co2_laser', 'forbidden', 'ممنوع: المطاط المحتوي على كلور (نيوبرين) يطلق غازات سامة')
    insC.run('pvc', 'cutter_plotter', 'allowed', 'آمن للقص بالبلوتر')
    insC.run('vinyl_adhesive', 'cutter_plotter', 'allowed', 'آمن للقص بالبلوتر')
    insC.run('htv', 'cutter_plotter', 'allowed', 'آمن للقص بالبلوتر')
    insC.run('acrylic', 'co2_laser', 'allowed', 'آمن ومناسب لقص ونقش الليزر')
    insC.run('mdf', 'co2_laser', 'allowed', 'آمن لليزر مع تشغيل الشفاط')
    insC.run('leather', 'co2_laser', 'allowed_with_warning', 'تحذير: تأكد أن الجلد طبيعي أو PU خالي من PVC')
  }

  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM lc_process_params`).get() as { cnt: number }).cnt === 0) {
    const insP = sqlite.prepare(
      `INSERT INTO lc_process_params
       (machine_id, material_id, operation, speed_mm_s, power_pct, passes, line_interval_mm_x100, blade_force, kerf_mm_x100, pierce_time_sec_x10, source, calibrated_at, notes, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'example_seed', ?, '', 1)`
    )
    const d = nowIso.slice(0, 10)
    insP.run(1, 1, 'cut', 18, 75, 1, 10, 0, 20, 5, d)
    insP.run(1, 1, 'engrave', 250, 30, 1, 10, 0, 10, 0, d)
    insP.run(1, 2, 'cut', 22, 70, 1, 10, 0, 20, 5, d)
    insP.run(2, 3, 'plotter_cut', 150, 0, 1, 0, 80, 10, 0, d)
    insP.run(2, 4, 'plotter_cut', 180, 0, 1, 0, 70, 10, 0, d)
  }

  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM lc_finishing_rates`).get() as { cnt: number }).cnt === 0) {
    const insF = sqlite.prepare(
      `INSERT INTO lc_finishing_rates (step_code, name_ar, basis, minutes_per_unit_x100, consumable_cost_per_unit_int, is_example)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    insF.run('weeding', 'تفريغ وتنظيف (Weeding)', 'per_piece', 100, 0)
    insF.run('transfer_tape', 'تركيب تيب نقل (Transfer Tape)', 'per_m2', 400, 150000)
    insF.run('sanding', 'صنفرة وتلميع', 'per_piece', 150, 10000)
    insF.run('packing', 'تغليف وتجهيز', 'per_piece', 50, 5000)
  }

  // LC Part B: Orders, sheets, shopfloor, maintenance & calibration
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS lc_order_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL UNIQUE REFERENCES production_orders(id),
      source_type TEXT NOT NULL DEFAULT 'external',
      sewing_order_id INTEGER,
      job_name TEXT NOT NULL,
      machine_id INTEGER REFERENCES lc_machines(id),
      priority TEXT NOT NULL DEFAULT 'normal',
      shift_name TEXT NOT NULL DEFAULT 'صباحي',
      supervisor_name TEXT NOT NULL DEFAULT '',
      design_approved INTEGER NOT NULL DEFAULT 0,
      design_approved_locked INTEGER NOT NULL DEFAULT 0,
      material_issued INTEGER NOT NULL DEFAULT 0,
      cancel_reason TEXT NOT NULL DEFAULT '',
      compatibility_override_by INTEGER REFERENCES users(id),
      compatibility_override_reason TEXT NOT NULL DEFAULT '',
      est_total_cost_int INTEGER NOT NULL DEFAULT 0,
      est_snapshot_json TEXT NOT NULL DEFAULT '{}',
      approved_at TEXT,
      approved_by INTEGER REFERENCES users(id),
      print_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lc_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      design_name TEXT NOT NULL,
      preview_image_path TEXT NOT NULL DEFAULT '',
      original_file_path TEXT NOT NULL DEFAULT '',
      operation TEXT NOT NULL DEFAULT 'cut',
      material_id INTEGER NOT NULL REFERENCES lc_materials(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      remnant_id INTEGER REFERENCES lc_remnants(id),
      width_mm INTEGER NOT NULL,
      height_mm INTEGER NOT NULL,
      qty INTEGER NOT NULL DEFAULT 1,
      cut_length_mm INTEGER NOT NULL DEFAULT 0,
      engrave_area_cm2 INTEGER NOT NULL DEFAULT 0,
      pierce_count INTEGER NOT NULL DEFAULT 1,
      allow_rotation INTEGER NOT NULL DEFAULT 1,
      finishing_steps_json TEXT NOT NULL DEFAULT '[]',
      garment_owner_type TEXT NOT NULL DEFAULT 'own',
      est_cost_int INTEGER NOT NULL DEFAULT 0,
      est_minutes_x100 INTEGER NOT NULL DEFAULT 0,
      est_material_qty_x100 INTEGER NOT NULL DEFAULT 0,
      compatibility_status TEXT NOT NULL DEFAULT 'allowed',
      safety_note TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS lc_sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_number TEXT NOT NULL UNIQUE,
      machine_id INTEGER NOT NULL REFERENCES lc_machines(id),
      material_id INTEGER NOT NULL REFERENCES lc_materials(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      remnant_id INTEGER REFERENCES lc_remnants(id),
      status TEXT NOT NULL DEFAULT 'planned',
      planned_qty_x100 INTEGER NOT NULL DEFAULT 0,
      issued_qty_x100 INTEGER NOT NULL DEFAULT 0,
      over_issue_reason TEXT NOT NULL DEFAULT '',
      packing_efficiency_pct_x100 INTEGER NOT NULL DEFAULT 0,
      layout_svg TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lc_sheet_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_id INTEGER NOT NULL REFERENCES lc_sheets(id),
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      order_line_id INTEGER REFERENCES lc_order_lines(id),
      design_area_cm2_x100 INTEGER NOT NULL DEFAULT 0,
      area_share_pct_x100 INTEGER NOT NULL DEFAULT 0,
      allocated_cost_int INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lc_shopfloor_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_id INTEGER NOT NULL REFERENCES lc_sheets(id),
      production_order_id INTEGER REFERENCES production_orders(id),
      machine_id INTEGER NOT NULL REFERENCES lc_machines(id),
      operator_name TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL DEFAULT '',
      ended_at TEXT NOT NULL DEFAULT '',
      actual_minutes_x100 INTEGER NOT NULL DEFAULT 0,
      finishing_minutes_x100 INTEGER NOT NULL DEFAULT 0,
      good_pieces INTEGER NOT NULL DEFAULT 0,
      defect_pieces INTEGER NOT NULL DEFAULT 0,
      spoiled_pieces INTEGER NOT NULL DEFAULT 0,
      spoil_reason TEXT NOT NULL DEFAULT '',
      used_qty_x100 INTEGER NOT NULL DEFAULT 0,
      spoiled_qty_x100 INTEGER NOT NULL DEFAULT 0,
      remnant_returned_area_cm2_x100 INTEGER NOT NULL DEFAULT 0,
      remnant_width_mm INTEGER NOT NULL DEFAULT 0,
      remnant_length_mm INTEGER NOT NULL DEFAULT 0,
      actual_speed_mm_s INTEGER,
      actual_power_pct INTEGER,
      actual_cut_meters_x100 INTEGER NOT NULL DEFAULT 0,
      actual_cost_int INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lc_maintenance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id INTEGER NOT NULL REFERENCES lc_machines(id),
      event_type TEXT NOT NULL,
      cost_int INTEGER NOT NULL DEFAULT 0,
      hours_at_event_x100 INTEGER NOT NULL DEFAULT 0,
      meters_at_event_x100 INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      performed_at TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS lc_calibration_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id INTEGER NOT NULL REFERENCES lc_machines(id),
      material_id INTEGER NOT NULL REFERENCES lc_materials(id),
      operation TEXT NOT NULL,
      sample_size INTEGER NOT NULL DEFAULT 0,
      avg_est_minutes_x100 INTEGER NOT NULL DEFAULT 0,
      avg_actual_minutes_x100 INTEGER NOT NULL DEFAULT 0,
      suggested_speed_mm_s INTEGER NOT NULL DEFAULT 0,
      actual_defect_rate_pct_x100 INTEGER NOT NULL DEFAULT 0,
      actual_nesting_efficiency_pct_x100 INTEGER NOT NULL DEFAULT 0,
      avg_finishing_minutes_x100 INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'suggested',
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT,
      created_at TEXT NOT NULL
    );
  `)

  seedSetting.run('lc_require_print_sheet_fields', 'true', 'منطقي', '0', '1')
  seedSetting.run('lc_variance_green_pct', '5', '%', '0', '50')
  seedSetting.run('lc_variance_orange_pct', '15', '%', '0', '100')
  seedSetting.run('lc_over_issue_threshold_pct', '10', '%', '0', '100')
  seedSetting.run('lc_tube_alert_hours', '3500', 'ساعة', '100', '20000')
  seedSetting.run('lc_lens_alert_hours', '400', 'ساعة', '10', '5000')
  seedSetting.run('lc_blade_alert_meters', '800', 'متر', '50', '10000')

  // LC Part C: pricing tiers, customer overrides & quotations
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS lc_pricing_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pricing_basis TEXT NOT NULL,
      name TEXT NOT NULL,
      min_qty_or_units INTEGER NOT NULL DEFAULT 1,
      max_qty_or_units INTEGER NOT NULL DEFAULT 999999,
      unit_price_int INTEGER NOT NULL,
      is_example INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lc_customer_pricing_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      pricing_basis TEXT NOT NULL,
      unit_price_int INTEGER NOT NULL,
      min_order_charge_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS lc_quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'draft',
      subtotal_int INTEGER NOT NULL DEFAULT 0,
      vat_amount_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      valid_until TEXT NOT NULL,
      converted_order_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lc_quotation_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quotation_id INTEGER NOT NULL REFERENCES lc_quotations(id),
      design_name TEXT NOT NULL,
      machine_id INTEGER NOT NULL REFERENCES lc_machines(id),
      material_id INTEGER NOT NULL REFERENCES lc_materials(id),
      operation TEXT NOT NULL DEFAULT 'cut',
      pricing_basis TEXT NOT NULL DEFAULT 'per_minute',
      width_mm INTEGER NOT NULL,
      height_mm INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      cut_length_mm INTEGER NOT NULL DEFAULT 0,
      engrave_area_cm2 INTEGER NOT NULL DEFAULT 0,
      unit_price_int INTEGER NOT NULL,
      line_total_int INTEGER NOT NULL,
      frozen_cost_snapshot_json TEXT NOT NULL,
      frozen_estimated_cost_int INTEGER NOT NULL DEFAULT 0
    );
  `)

  seedSetting.run('lc_setup_file_fee_egp', '50', 'ج.م', '0', '5000')
  seedSetting.run('lc_min_order_charge_egp', '150', 'ج.م', '0', '10000')
  seedSetting.run('lc_special_material_surcharge_pct', '15', '%', '0', '100')
  seedSetting.run('lc_target_margin_pct', '35', '%', '0', '90')
  seedSetting.run('lc_min_margin_pct', '15', '%', '0', '80')

  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM lc_pricing_tiers`).get() as { cnt: number }).cnt === 0) {
    const insTier = sqlite.prepare(
      `INSERT INTO lc_pricing_tiers (pricing_basis, name, min_qty_or_units, max_qty_or_units, unit_price_int, is_example)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    insTier.run('per_minute', 'دقيقة تشغيل ليزر (1-30)', 1, 30, 80000) // 8 EGP/min
    insTier.run('per_minute', 'دقيقة تشغيل ليزر (31+)', 31, 999999, 60000) // 6 EGP/min
    insTier.run('per_area_cm2', 'بالمساحة سم² (1-1000)', 1, 1000, 1500) // 0.15 EGP/cm2
    insTier.run('per_area_cm2', 'بالمساحة سم² (1001+)', 1001, 999999, 1000) // 0.10 EGP/cm2
    insTier.run('per_piece', 'بالقطعة (1-50)', 1, 50, 250000) // 25 EGP/pc
    insTier.run('per_piece', 'بالقطعة (51+)', 51, 999999, 180000) // 18 EGP/pc
    insTier.run('per_cut_meter', 'بالمتر المقطوع (1-50)', 1, 50, 120000) // 12 EGP/m
    insTier.run('per_cut_meter', 'بالمتر المقطوع (51+)', 51, 999999, 90000) // 9 EGP/m
  }

  // CUS Part A: Unified party master, contacts, addresses, specs & price overrides
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_role TEXT NOT NULL DEFAULT 'customer',
      code TEXT NOT NULL UNIQUE,
      party_type TEXT NOT NULL DEFAULT 'company',
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL DEFAULT '',
      trade_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      tax_reg_no TEXT NOT NULL DEFAULT '',
      comm_reg_no TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      source_notes TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      default_salesperson TEXT NOT NULL DEFAULT '',
      preferred_contact_method TEXT NOT NULL DEFAULT 'phone',
      payment_terms_days INTEGER NOT NULL DEFAULT 0,
      credit_limit_int INTEGER NOT NULL DEFAULT 0,
      opening_balance_int INTEGER NOT NULL DEFAULT 0,
      opening_balance_type TEXT NOT NULL DEFAULT 'debit',
      opening_balance_date TEXT NOT NULL DEFAULT '',
      balance_int INTEGER NOT NULL DEFAULT 0,
      default_price_tier TEXT NOT NULL DEFAULT 'standard',
      default_discount_pct_x100 INTEGER NOT NULL DEFAULT 0,
      default_vat_treatment TEXT NOT NULL DEFAULT 'taxable',
      preferred_payment_method TEXT NOT NULL DEFAULT 'cash',
      legacy_customer_id INTEGER REFERENCES customers(id),
      legacy_supplier_id INTEGER REFERENCES suppliers(id),
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS party_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      is_primary INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS party_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      address_type TEXT NOT NULL DEFAULT 'delivery',
      governorate TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      address_line TEXT NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS party_specs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      department TEXT NOT NULL,
      spec_key TEXT NOT NULL,
      spec_value TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS party_price_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      department TEXT NOT NULL,
      service_or_item_code TEXT NOT NULL,
      override_mode TEXT NOT NULL DEFAULT 'fixed',
      value_int INTEGER NOT NULL DEFAULT 0,
      valid_from TEXT NOT NULL DEFAULT '',
      valid_to TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );
  `)

  seedSetting.run('credit_check_mode', 'warn', 'نص', '0', '0')
  seedSetting.run('cus_payment_terms_days_list', '0,7,15,30,45,60', 'أيام', '0', '0')
  seedSetting.run('cus_default_vat_treatment', 'taxable', 'نص', '0', '0')
  seedSetting.run('cus_tags_list', 'VIP,جملة,تجزئة,تصدير,CMT', 'نص', '0', '0')

  // Idempotent migration of existing customers & suppliers into unified parties table
  const normAr = (s: string) =>
    s
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .trim()
      .toLowerCase()

  const existingCusts = sqlite
    .prepare(`SELECT id, code, name, phone, balance_int AS balanceInt, deleted_at AS deletedAt, created_at AS createdAt FROM customers`)
    .all() as Array<{ id: number; code: string; name: string; phone: string; balanceInt: number; deletedAt: string | null; createdAt: string }>
  for (const c of existingCusts) {
    const exists = sqlite
      .prepare(`SELECT id FROM parties WHERE legacy_customer_id = ?`)
      .get(c.id)
    if (!exists) {
      const codeExists = sqlite.prepare(`SELECT id FROM parties WHERE code = ?`).get(c.code)
      const safeCode = codeExists ? `CUS-${String(c.id).padStart(4, '0')}` : c.code
      sqlite
        .prepare(
          `INSERT INTO parties
             (party_role, code, party_type, name, normalized_name, phone, status, balance_int,
              legacy_customer_id, deleted_at, created_at)
           VALUES ('customer', ?, 'company', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          safeCode,
          c.name,
          normAr(c.name),
          c.phone,
          c.deletedAt ? 'archived' : 'active',
          c.balanceInt,
          c.id,
          c.deletedAt,
          c.createdAt
        )
    }
  }

  const existingSups = sqlite
    .prepare(`SELECT id, code, name, phone, balance_int AS balanceInt, deleted_at AS deletedAt, created_at AS createdAt FROM suppliers`)
    .all() as Array<{ id: number; code: string; name: string; phone: string; balanceInt: number; deletedAt: string | null; createdAt: string }>
  for (const s of existingSups) {
    const exists = sqlite
      .prepare(`SELECT id FROM parties WHERE legacy_supplier_id = ?`)
      .get(s.id)
    if (!exists) {
      const codeExists = sqlite.prepare(`SELECT id FROM parties WHERE code = ?`).get(s.code)
      const safeCode = codeExists ? `SUP-${String(s.id).padStart(4, '0')}` : s.code
      sqlite
        .prepare(
          `INSERT INTO parties
             (party_role, code, party_type, name, normalized_name, phone, status, balance_int,
              legacy_supplier_id, deleted_at, created_at)
           VALUES ('supplier', ?, 'company', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          safeCode,
          s.name,
          normAr(s.name),
          s.phone,
          s.deletedAt ? 'archived' : 'active',
          s.balanceInt,
          s.id,
          s.deletedAt,
          s.createdAt
        )
    }
  }

  // CUS Part B: Activity logs, documents & settings
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS party_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      activity_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      follow_up_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS party_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_id INTEGER NOT NULL REFERENCES parties(id),
      title TEXT NOT NULL,
      file_path TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
  `)

  seedSetting.run('cus_dormant_days', '60', 'يوم', '1', '3650')
  seedSetting.run('cus_custody_alert_days', '30', 'يوم', '1', '365')

  // INV-2 Part A: Evolve items table safely + add INV-2 tables & settings
  const itemCols = (
    sqlite.prepare(`PRAGMA table_info(items)`).all() as Array<{ name: string }>
  ).map((c) => c.name)
  const addItemCol = (col: string, ddl: string) => {
    if (!itemCols.includes(col)) sqlite.exec(`ALTER TABLE items ADD COLUMN ${col} ${ddl}`)
  }
  addItemCol('code', `TEXT DEFAULT ''`)
  addItemCol('category_id', `INTEGER`)
  addItemCol('item_type', `TEXT NOT NULL DEFAULT 'fabric'`)
  addItemCol('tracking_mode', `TEXT NOT NULL DEFAULT 'none'`)
  addItemCol('max_qty_int', `INTEGER NOT NULL DEFAULT 0`)
  addItemCol('reorder_qty_int', `INTEGER NOT NULL DEFAULT 0`)
  addItemCol('lead_time_days', `INTEGER NOT NULL DEFAULT 7`)
  addItemCol('default_location_id', `INTEGER`)
  addItemCol('default_supplier_id', `INTEGER`)
  addItemCol('shelf_life_days', `INTEGER`)
  addItemCol('photo_path', `TEXT NOT NULL DEFAULT ''`)
  addItemCol('parent_item_id', `INTEGER`)
  addItemCol('variant_attrs_json', `TEXT NOT NULL DEFAULT '{}'`)
  addItemCol('barcode', `TEXT NOT NULL DEFAULT ''`)
  addItemCol('is_active', `INTEGER NOT NULL DEFAULT 1`)
  addItemCol('notes', `TEXT NOT NULL DEFAULT ''`)
  // سعر الشراء: رقم بيدخله المستخدم، منفصل عن متوسط التكلفة (اللي بيتحسب من الاستلامات).
  addItemCol('purchase_price_int', `INTEGER NOT NULL DEFAULT 0`)

  // Backfill gapless ITM-NNNN codes for existing items without code
  const uncoded = sqlite
    .prepare(`SELECT id, tracked_by_roll AS trackedByRoll FROM items WHERE code IS NULL OR code = '' ORDER BY id ASC`)
    .all() as Array<{ id: number; trackedByRoll: number }>
  for (const row of uncoded) {
    sqlite
      .prepare(
        `UPDATE items SET code = ?, tracking_mode = CASE WHEN ? = 1 THEN 'roll' ELSE tracking_mode END WHERE id = ?`
      )
      .run(`ITM-${String(row.id).padStart(4, '0')}`, row.trackedByRoll, row.id)
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS inv_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      parent_id INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inv_item_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id),
      unit_name TEXT NOT NULL,
      unit_role TEXT NOT NULL DEFAULT 'purchase',
      factor_to_base_x1000 INTEGER NOT NULL DEFAULT 1000
    );

    CREATE TABLE IF NOT EXISTS inv_lots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_no TEXT NOT NULL UNIQUE,
      item_id INTEGER NOT NULL REFERENCES items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      supplier_lot TEXT NOT NULL DEFAULT '',
      received_date TEXT NOT NULL,
      expiry_date TEXT,
      qty_int INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inv_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_number TEXT NOT NULL UNIQUE,
      po_id INTEGER,
      supplier_id INTEGER REFERENCES suppliers(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      delivery_note_no TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      landed_cost_method TEXT NOT NULL DEFAULT 'value',
      landed_cost_total_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      posted_at TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inv_receipt_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_id INTEGER NOT NULL REFERENCES inv_receipts(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      unit_name TEXT NOT NULL,
      factor_to_base_x1000 INTEGER NOT NULL DEFAULT 1000,
      received_qty_int INTEGER NOT NULL,
      accepted_qty_int INTEGER NOT NULL DEFAULT 0,
      rejected_qty_int INTEGER NOT NULL DEFAULT 0,
      reject_reason TEXT NOT NULL DEFAULT '',
      unit_price_int INTEGER NOT NULL DEFAULT 0,
      weight_kg_int INTEGER NOT NULL DEFAULT 0,
      allocated_landed_cost_int INTEGER NOT NULL DEFAULT 0,
      lot_no TEXT NOT NULL DEFAULT '',
      supplier_lot TEXT NOT NULL DEFAULT '',
      expiry_date TEXT,
      fabric_actual_width_cm INTEGER,
      fabric_actual_length_m INTEGER,
      fabric_defects_count INTEGER,
      fabric_shrinkage_pct_x100 INTEGER,
      shade_check_passed INTEGER
    );

    CREATE TABLE IF NOT EXISTS inv_supplier_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_number TEXT NOT NULL UNIQUE,
      receipt_id INTEGER NOT NULL REFERENCES inv_receipts(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      qty_base_int INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inv_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      reserved_qty_int INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inv_purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER REFERENCES suppliers(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      ordered_qty_base_int INTEGER NOT NULL,
      received_qty_base_int INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

  `)

  // أمر الشراء الكامل: سعر الوحدة وتاريخ التوريد المتوقع واعتماد المسؤول.
  // بنضيف الأعمدة لو مش موجودة (قواعد قديمة) عشان الترقية تبقى آمنة.
  {
    const poCols = sqlite.prepare(`PRAGMA table_info(inv_purchase_orders)`).all() as Array<{ name: string }>
    const poAdd: Array<[string, string]> = [
      ['unit_price_int', 'INTEGER NOT NULL DEFAULT 0'],
      ['expected_date', `TEXT NOT NULL DEFAULT ''`],
      ['notes', `TEXT NOT NULL DEFAULT ''`],
      ['approved_by', 'INTEGER'],
      ['approved_at', `TEXT NOT NULL DEFAULT ''`],
      ['cancelled_at', `TEXT NOT NULL DEFAULT ''`]
    ]
    for (const [col, ddl] of poAdd) {
      if (!poCols.some((c) => c.name === col)) {
        sqlite.prepare(`ALTER TABLE inv_purchase_orders ADD COLUMN ${col} ${ddl}`).run()
      }
    }
    sqlite.prepare(`UPDATE inv_purchase_orders SET status = 'approved' WHERE status = 'open'`).run()
  }

  const qExists = sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'QUARANTINE'`).get()
  if (!qExists) {
    sqlite
      .prepare(
        `INSERT INTO stock_locations (code, name_ar, department, is_active, created_at)
         VALUES ('QUARANTINE', 'مخزن الفحص والحجر', NULL, 1, ?)`
      )
      .run(new Date().toISOString())
  }

  seedSetting.run('inv_dye_lot_mode', 'warn', 'نص', '0', '0')
  seedSetting.run('inv_quarantine_location_code', 'QUARANTINE', 'نص', '0', '0')
  seedSetting.run('inv_reorder_formula', 'max_minus_available', 'نص', '0', '0')

  // INV-2 Part B: Bins, count sessions, offcuts, FG locations & settings
  addItemCol('default_bin_id', `INTEGER`)

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS inv_bins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      bin_code TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS inv_count_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_number TEXT NOT NULL UNIQUE,
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      bin_id INTEGER REFERENCES inv_bins(id),
      is_blind INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'open',
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inv_count_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES inv_count_sessions(id),
      item_id INTEGER NOT NULL REFERENCES items(id),
      bin_id INTEGER REFERENCES inv_bins(id),
      system_qty_int INTEGER NOT NULL DEFAULT 0,
      counted_qty_int INTEGER,
      variance_qty_int INTEGER NOT NULL DEFAULT 0,
      variance_reason TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS inv_offcuts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      owner_type TEXT NOT NULL DEFAULT 'own',
      owner_customer_id INTEGER REFERENCES customers(id),
      width_mm INTEGER NOT NULL,
      length_mm INTEGER NOT NULL,
      is_usable INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
  `)

  const fgLocations: Array<[string, string, string]> = [
    ['FG_SEWING', 'إنتاج تام — الخياطة', 'sewing'],
    ['FG_SILKSCREEN', 'إنتاج تام — السلك سكرين', 'silk_screen'],
    ['FG_DTF', 'إنتاج تام — DTF', 'dtf'],
    ['FG_LC', 'إنتاج تام — القص والنقش', 'lc']
  ]
  for (const [code, nameAr, dept] of fgLocations) {
    const exists = sqlite.prepare(`SELECT id FROM stock_locations WHERE code = ?`).get(code)
    if (!exists) {
      sqlite
        .prepare(
          `INSERT INTO stock_locations (code, name_ar, department, is_active, created_at)
           VALUES (?, ?, ?, 1, ?)`
        )
        .run(code, nameAr, dept, new Date().toISOString())
    }
  }

  seedSetting.run('inv_cycle_count_days', '30', 'يوم', '1', '365')
  seedSetting.run('inv_slow_moving_days', '45', 'يوم', '1', '365')
  seedSetting.run('inv_dead_stock_days', '90', 'يوم', '1', '3650')
  seedSetting.run('inv_thermal_label_width_mm', '50', 'مم', '20', '120')
  seedSetting.run('inv_thermal_label_height_mm', '30', 'مم', '15', '120')

  // ACC Part A: Accounts & Journal hardening + mapping + fiscal periods + treasury + cheques + AR/AP + tax + assets
  const accCols = (sqlite.prepare(`PRAGMA table_info(accounts)`).all() as Array<{ name: string }>).map((c) => c.name)
  const addAccCol = (col: string, ddl: string) => {
    if (!accCols.includes(col)) sqlite.exec(`ALTER TABLE accounts ADD COLUMN ${col} ${ddl}`)
  }
  addAccCol('parent_id', `INTEGER`)
  addAccCol('normal_side', `TEXT NOT NULL DEFAULT 'debit'`)
  addAccCol('is_header', `INTEGER NOT NULL DEFAULT 0`)
  addAccCol('is_active', `INTEGER NOT NULL DEFAULT 1`)
  addAccCol('is_suggestion', `INTEGER NOT NULL DEFAULT 1`)

  const jeCols = (sqlite.prepare(`PRAGMA table_info(journal_entries)`).all() as Array<{ name: string }>).map((c) => c.name)
  const addJeCol = (col: string, ddl: string) => {
    if (!jeCols.includes(col)) sqlite.exec(`ALTER TABLE journal_entries ADD COLUMN ${col} ${ddl}`)
  }
  addJeCol('journal_type', `TEXT NOT NULL DEFAULT 'system'`)
  addJeCol('fiscal_year', `INTEGER NOT NULL DEFAULT 2026`)
  addJeCol('period_id', `INTEGER`)
  addJeCol('is_posted', `INTEGER NOT NULL DEFAULT 1`)
  addJeCol('reversed_entry_id', `INTEGER`)
  addJeCol('attachment_path', `TEXT NOT NULL DEFAULT ''`)

  // الفواتير: خصم وإضافة على مستوى الفاتورة (ترحيل إضافي فقط، القيم الافتراضية صفر)
  const invCols = (
    sqlite.prepare(`PRAGMA table_info(invoices)`).all() as Array<{ name: string }>
  ).map((c) => c.name)
  const addInvCol = (col: string, ddl: string) => {
    if (!invCols.includes(col)) sqlite.exec(`ALTER TABLE invoices ADD COLUMN ${col} ${ddl}`)
  }
  addInvCol('discount_kind', `TEXT NOT NULL DEFAULT 'none'`)
  addInvCol('discount_value_int', `INTEGER NOT NULL DEFAULT 0`)
  addInvCol('discount_amount_int', `INTEGER NOT NULL DEFAULT 0`)
  addInvCol('addition_amount_int', `INTEGER NOT NULL DEFAULT 0`)
  addInvCol('addition_note', `TEXT NOT NULL DEFAULT ''`)

  // المطابقة البنكية: فترة الكشف والرصيد الافتتاحي واتجاه البنود ونوع المطابقة.
  const tableExists = (name: string): boolean =>
    Boolean(
      sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name)
    )
  const recCols = (
    sqlite.prepare(`PRAGMA table_info(acc_bank_reconciliations)`).all() as Array<{ name: string }>
  ).map((c) => c.name)
  const addRecCol = (col: string, ddl: string) => {
    // القاعدة الجديدة بتتعمل بكل الأعمدة من CREATE TABLE، فالـALTER للقواعد القديمة بس
    if (!tableExists('acc_bank_reconciliations')) return
    if (!recCols.includes(col)) {
      sqlite.exec(`ALTER TABLE acc_bank_reconciliations ADD COLUMN ${col} ${ddl}`)
    }
  }
  addRecCol('statement_opening_int', `INTEGER NOT NULL DEFAULT 0`)
  addRecCol('period_from', `TEXT NOT NULL DEFAULT ''`)
  addRecCol('period_to', `TEXT NOT NULL DEFAULT ''`)
  addRecCol('import_file_name', `TEXT NOT NULL DEFAULT ''`)

  const bsCols = (
    sqlite.prepare(`PRAGMA table_info(acc_bank_statement_lines)`).all() as Array<{ name: string }>
  ).map((c) => c.name)
  const addBsCol = (col: string, ddl: string) => {
    if (!tableExists('acc_bank_statement_lines')) return
    if (!bsCols.includes(col)) {
      sqlite.exec(`ALTER TABLE acc_bank_statement_lines ADD COLUMN ${col} ${ddl}`)
    }
  }
  addBsCol('direction', `TEXT NOT NULL DEFAULT 'debit'`)
  addBsCol('match_type', `TEXT NOT NULL DEFAULT 'none'`)

  // مراكز التكلفة: جدول تعريف بس، والقيود بتربط عليه من عمود department الموجود
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS acc_cost_centers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `)

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS account_mapping (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mapping_key TEXT NOT NULL UNIQUE,
      account_code TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS acc_fiscal_years (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      year_code INTEGER NOT NULL UNIQUE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
    );

    CREATE TABLE IF NOT EXISTS acc_fiscal_periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fiscal_year_id INTEGER NOT NULL REFERENCES acc_fiscal_years(id),
      period_number INTEGER NOT NULL,
      name_ar TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      reopen_reason TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS acc_recurring_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      lines_json TEXT NOT NULL,
      day_of_month INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_generated_month TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS acc_cash_boxes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      box_type TEXT NOT NULL DEFAULT 'cash',
      account_code TEXT NOT NULL,
      balance_int INTEGER NOT NULL DEFAULT 0,
      custodian_name TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS acc_vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_number TEXT NOT NULL UNIQUE,
      voucher_type TEXT NOT NULL,
      cash_box_id INTEGER NOT NULL REFERENCES acc_cash_boxes(id),
      to_cash_box_id INTEGER REFERENCES acc_cash_boxes(id),
      party_type TEXT NOT NULL DEFAULT 'none',
      party_id INTEGER,
      amount_int INTEGER NOT NULL,
      wht_amount_int INTEGER NOT NULL DEFAULT 0,
      wht_cert_no TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'cash',
      voucher_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      journal_entry_id INTEGER,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS acc_cheques (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cheque_number TEXT NOT NULL,
      direction TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      due_date TEXT NOT NULL,
      drawer_name TEXT NOT NULL DEFAULT '',
      customer_id INTEGER REFERENCES customers(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      amount_int INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'under_collection',
      bounce_fee_int INTEGER NOT NULL DEFAULT 0,
      bank_account_code TEXT NOT NULL DEFAULT '1110',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS acc_supplier_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      bill_type TEXT NOT NULL DEFAULT 'bill',
      subtotal_int INTEGER NOT NULL,
      vat_amount_int INTEGER NOT NULL DEFAULT 0,
      vat_treatment TEXT NOT NULL DEFAULT 'taxable',
      total_amount_int INTEGER NOT NULL,
      paid_amount_int INTEGER NOT NULL DEFAULT 0,
      bill_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS acc_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_id INTEGER NOT NULL REFERENCES acc_vouchers(id),
      target_type TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      amount_int INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS acc_accruals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      accrual_type TEXT NOT NULL DEFAULT 'prepaid',
      total_amount_int INTEGER NOT NULL,
      months_total INTEGER NOT NULL,
      months_amortized INTEGER NOT NULL DEFAULT 0,
      expense_account_code TEXT NOT NULL DEFAULT '5260',
      balance_account_code TEXT NOT NULL DEFAULT '1400',
      department TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS acc_wht_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_code TEXT NOT NULL UNIQUE,
      category_name_ar TEXT NOT NULL,
      rate_pct_x100 INTEGER NOT NULL DEFAULT 100,
      is_example INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS acc_fixed_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      cost_int INTEGER NOT NULL,
      residual_value_int INTEGER NOT NULL DEFAULT 0,
      useful_life_months INTEGER NOT NULL DEFAULT 60,
      accum_depr_int INTEGER NOT NULL DEFAULT 0,
      purchase_date TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      serial_no TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      asset_account_code TEXT NOT NULL DEFAULT '1500',
      accum_account_code TEXT NOT NULL DEFAULT '1590',
      depr_expense_account_code TEXT NOT NULL DEFAULT '5270'
    );
  `)

  // Seed extended workshop COA (marked as suggestion for accountant review)
  const extraCoa: Array<[string, string, string, string]> = [
    ['1120', 'أوراق قبض (شيكات تحت التحصيل)', 'asset', 'debit'],
    ['1130', 'عهدة نقدية (مصروفات نثرية)', 'asset', 'debit'],
    ['1210', 'ضريبة خصم وتحصيل مدينة', 'asset', 'debit'],
    ['1330', 'ضريبة قيمة مضافة مدخلات', 'asset', 'debit'],
    ['1400', 'مصروفات مدفوعة مقدماً', 'asset', 'debit'],
    ['1500', 'الأصول الثابتة والمعدات', 'asset', 'debit'],
    ['1590', 'مجمع إهلاك الأصول الثابتة', 'asset', 'credit'],
    ['2110', 'أوراق دفع (شيكات صادرة)', 'liability', 'credit'],
    ['2310', 'ضريبة خصم وتحصيل دائنة (موردين)', 'liability', 'credit'],
    ['2400', 'مصروفات مستحقة', 'liability', 'credit'],
    ['4300', 'أرباح بيع أصول ثابتة', 'revenue', 'credit'],
    ['5160', 'انحراف المصاريف الصناعية غير المباشرة', 'expense', 'debit'],
    ['5270', 'مصروف إهلاك الأصول الثابتة', 'expense', 'debit'],
    ['5280', 'مصروف الديون المعدومة', 'expense', 'debit'],
    ['5290', 'خسائر استبعاد أصول ثابتة', 'expense', 'debit'],
    ['5295', 'عجز وزيادة الصندوق', 'expense', 'debit']
  ]
  const insAcc = sqlite.prepare(
    `INSERT OR IGNORE INTO accounts (code, name, account_type, normal_side, is_header, is_active, is_suggestion, balance_int)
     VALUES (?, ?, ?, ?, 0, 1, 1, 0)`
  )
  for (const [code, name, t, side] of extraCoa) insAcc.run(code, name, t, side)

  // Seed account_mapping (no hardcoded codes in ACC services)
  const mappings: Array<[string, string, string]> = [
    ['cash_main', '1100', 'الخزينة الرئيسية'],
    ['bank_main', '1110', 'الحساب البنكي الرئيسي'],
    ['notes_receivable', '1120', 'أوراق قبض - شيكات واردة'],
    ['petty_cash', '1130', 'عهدة المصروفات النثرية'],
    ['accounts_receivable', '1200', 'ذمم العملاء'],
    ['wht_receivable', '1210', 'ضريبة خصم وتحصيل مستقطعة من العملاء'],
    ['inventory', '1300', 'المخزون والخامات'],
    ['vat_input', '1330', 'ضريبة القيمة المضافة - مدخلات'],
    ['prepaid_expense', '1400', 'مصروفات مدفوعة مقدماً'],
    ['fixed_assets', '1500', 'الأصول الثابتة'],
    ['accum_depreciation', '1590', 'مجمع الإهلاك'],
    ['accounts_payable', '2100', 'ذمم الموردين'],
    ['notes_payable', '2110', 'أوراق دفع - شيكات صادرة'],
    ['vat_output', '2300', 'ضريبة القيمة المضافة - مخرجات'],
    ['wht_payable', '2310', 'ضريبة خصم وتحصيل مستحقة للمصلحة'],
    ['accrued_expense', '2400', 'مصروفات مستحقة'],
    ['opening_equity', '3100', 'رأس المال / الأرصدة الافتتاحية'],
    ['sales_revenue', '4100', 'إيرادات المبيعات'],
    ['sales_additions', '4200', 'إيرادات خدمات وشحن على الفواتير'],
    ['internal_elimination', '4900', 'مقاصة الخدمات الداخلية'],
    ['asset_gain', '4300', 'أرباح بيع أصول'],
    ['depreciation_expense', '5270', 'مصروف الإهلاك'],
    ['bad_debt_expense', '5280', 'ديون معدومة'],
    ['asset_loss', '5290', 'خسائر بيع/استبعاد أصول'],
    ['cash_over_short', '5295', 'فروق جرد الصندوق'],
    ['bank_charges', '5260', 'مصاريف بنكية وارتداد شيكات']
  ]
  const insMap = sqlite.prepare(
    `INSERT OR IGNORE INTO account_mapping (mapping_key, account_code, description) VALUES (?, ?, ?)`
  )
  for (const m of mappings) insMap.run(...m)

  // Seed default fiscal year (current year) with 12 open periods
  const curYr = new Date().getFullYear()
  const fyExists = sqlite.prepare(`SELECT id FROM acc_fiscal_years WHERE year_code = ?`).get(curYr) as
    | { id: number }
    | undefined
  if (!fyExists) {
    const fyRes = sqlite
      .prepare(`INSERT INTO acc_fiscal_years (year_code, start_date, end_date, status) VALUES (?, ?, ?, 'open')`)
      .run(curYr, `${curYr}-01-01`, `${curYr}-12-31`)
    const fyId = Number(fyRes.lastInsertRowid)
    const insP = sqlite.prepare(
      `INSERT INTO acc_fiscal_periods (fiscal_year_id, period_number, name_ar, start_date, end_date, status)
       VALUES (?, ?, ?, ?, ?, 'open')`
    )
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0')
      const lastDay = new Date(curYr, m, 0).getDate()
      insP.run(fyId, m, `فترة ${curYr}-${mm}`, `${curYr}-${mm}-01`, `${curYr}-${mm}-${lastDay}`)
    }
  }

  // Default cash box & bank account
  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM acc_cash_boxes`).get() as { cnt: number }).cnt === 0) {
    sqlite
      .prepare(`INSERT INTO acc_cash_boxes (code, name, box_type, account_code, balance_int) VALUES (?, ?, ?, ?, 0)`)
      .run('BOX-MAIN', 'الخزينة الرئيسية', 'cash', '1100')
    sqlite
      .prepare(`INSERT INTO acc_cash_boxes (code, name, box_type, account_code, balance_int) VALUES (?, ?, ?, ?, 0)`)
      .run('BNK-MAIN', 'الحساب البنكي الرئيسي', 'bank', '1110')
  }

  // Default WHT rates (example)
  if ((sqlite.prepare(`SELECT COUNT(*) AS cnt FROM acc_wht_rates`).get() as { cnt: number }).cnt === 0) {
    const insW = sqlite.prepare(
      `INSERT INTO acc_wht_rates (category_code, category_name_ar, rate_pct_x100, is_example) VALUES (?, ?, ?, 1)`
    )
    insW.run('supply', 'توريدات ومشتريات', 100) // 1%
    insW.run('service', 'خدمات ومقاولات', 300) // 3%
    insW.run('consulting', 'استشارات ومهن حرة', 500) // 5%
  }

  seedSetting.run('vat_rate_pct', '14', '%', '0', '50')
  // طريقة تقييم المخزون: weighted_avg (الافتراضي) أو fifo — تتغيّر من الإعدادات
  seedSetting.run('inventory_cost_method', 'weighted_avg', 'weighted_avg | fifo', null, null)
  // نشاط المنشأة كما هو مكتوب في البطاقة الضريبية — بيطبع في إقرار ض.ق.م
  seedSetting.run('company_activity', '', '', null, null)
  seedSetting.run('acc_cheque_bounce_fee_egp', '50', 'ج.م', '0', '5000')

  // ACC Part B: Bank reconciliation, budgets, retained earnings & settings
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS acc_bank_reconciliations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_account_code TEXT NOT NULL DEFAULT '1110',
      statement_date TEXT NOT NULL,
      statement_closing_int INTEGER NOT NULL DEFAULT 0,
      ledger_balance_int INTEGER NOT NULL DEFAULT 0,
      difference_int INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      statement_opening_int INTEGER NOT NULL DEFAULT 0,
      period_from TEXT NOT NULL DEFAULT '',
      period_to TEXT NOT NULL DEFAULT '',
      import_file_name TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS acc_bank_statement_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reconciliation_id INTEGER NOT NULL REFERENCES acc_bank_reconciliations(id),
      tx_date TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      amount_int INTEGER NOT NULL,
      matched_journal_entry_id INTEGER,
      is_cleared INTEGER NOT NULL DEFAULT 0,
      direction TEXT NOT NULL DEFAULT 'debit',
      match_type TEXT NOT NULL DEFAULT 'none'
    );

    CREATE TABLE IF NOT EXISTS acc_budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fiscal_year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      account_code TEXT NOT NULL,
      budget_amount_int INTEGER NOT NULL DEFAULT 0
    );
  `)

  // Document numbering + standalone credit notes (batch 2: items 5 & 11)
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS doc_sequences (
      doc_type TEXT NOT NULL,
      year INTEGER NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (doc_type, year)
    );

    CREATE TABLE IF NOT EXISTS credit_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      note_number TEXT NOT NULL UNIQUE,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      issue_date TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      subtotal_int INTEGER NOT NULL DEFAULT 0,
      vat_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'issued',
      journal_entry_id INTEGER,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice ON credit_notes(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_credit_notes_customer ON credit_notes(customer_id);

    CREATE TABLE IF NOT EXISTS credit_note_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      credit_note_id INTEGER NOT NULL REFERENCES credit_notes(id),
      description TEXT NOT NULL DEFAULT '',
      amount_int INTEGER NOT NULL DEFAULT 0
    );
  `)
  insMap.run('finished_goods', '1320', 'إنتاج تام الصنع')
  insMap.run('production_waste', '5150', 'خسائر هالك وتالف المخزون')
  insMap.run('other_revenue', '4200', 'إيرادات أخرى')

  insAcc.run('3200', 'الأرباح المحتجزة / نتائج سنوات سابقة', 'equity', 'credit')
  insMap.run('retained_earnings', '3200', 'الأرباح المحتجزة')
  insMap.run('overhead_variance', '5160', 'انحراف المصاريف الصناعية غير المباشرة')
  insMap.run('cogs', '5100', 'تكلفة المبيعات والإنتاج')
  insMap.run('wip', '1310', 'إنتاج تحت التشغيل (WIP)')
  // تحميل المصاريف غير المباشرة على WIP بيدين WIP ويقفل على حساب وسيط (التزام)،
  // مش على حساب مصروف — القفل على حساب مصروف بيعمل مصروف بالسالب ويرفع صافي الربح فوق الإيراد.
  insAcc.run('2310', 'مصاريف تشغيلية محملة (وسيط)', 'liability', 'credit')
  insMap.run('overhead_applied', '2310', 'مصاريف تشغيلية محملة')
  // قواعد قديمة كانت مربوطة بـ5260: نصلّح الربط القائم نفسه.
  sqlite
    .prepare(
      `UPDATE account_mapping SET account_code = '2310'
       WHERE mapping_key = 'overhead_applied' AND account_code = '5260'`
    )
    .run()

  // ترحيل لمرة واحدة: قواعد اتبنت قبل ما الأرصدة الافتتاحية تتسجل كقيد.
  // بنحوّل الفرق بين الرصيد المخزّن ومجموع القيود لقيد افتتاحي حقيقي (الباقي لرأس المال)
  // عشان فحص سلامة الحسابات يبقى سليم والميزانية تتزن.
  const hasOpeningEntry = (
    sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM journal_entries WHERE reference_type = 'opening_balance'`)
      .get() as { cnt: number }
  ).cnt
  if (hasOpeningEntry === 0) {
    const rows = sqlite
      .prepare(
        `SELECT a.id, a.code, a.account_type AS accountType, a.balance_int AS cachedInt,
                COALESCE(SUM(jl.debit_int), 0) AS drInt, COALESCE(SUM(jl.credit_int), 0) AS crInt
         FROM accounts a LEFT JOIN journal_lines jl ON jl.account_id = a.id
         GROUP BY a.id`
      )
      .all() as Array<{ id: number; code: string; accountType: string; cachedInt: number; drInt: number; crInt: number }>
    const deltas = rows
      .map((r) => {
        const debitSide = r.accountType === 'asset' || r.accountType === 'expense'
        const computedInt = debitSide ? r.drInt - r.crInt : r.crInt - r.drInt
        return { id: r.id, code: r.code, deltaInt: r.cachedInt - computedInt }
      })
      .filter((d) => d.deltaInt !== 0)
    if (deltas.length > 0) {
      const capitalRow = sqlite.prepare(`SELECT id FROM accounts WHERE code = '3100'`).get() as
        | { id: number }
        | undefined
      const entryInfo = sqlite
        .prepare(
          `INSERT INTO journal_entries (entry_number, description, reference_type, reference_id, posted, created_at)
           VALUES (?, ?, 'opening_balance', '0', 1, ?)`
        )
        .run(`OPEN-2025-12-31`, 'أرصدة افتتاحية (ترحيل)', '2025-12-31T00:00:00.000Z')
      const entryId = Number(entryInfo.lastInsertRowid)
      const insertLine = sqlite.prepare(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit_int, credit_int) VALUES (?, ?, ?, ?)`
      )
      let residualInt = 0
      for (const d of deltas) {
        if (d.deltaInt > 0) {
          insertLine.run(entryId, d.id, d.deltaInt, 0)
          residualInt -= d.deltaInt
        } else {
          insertLine.run(entryId, d.id, 0, -d.deltaInt)
          residualInt += -d.deltaInt
        }
      }
      if (capitalRow && residualInt !== 0) {
        if (residualInt > 0) insertLine.run(entryId, capitalRow.id, 0, residualInt)
        else insertLine.run(entryId, capitalRow.id, -residualInt, 0)
      }
    }
  }

  seedSetting.run('acc_overhead_variance_target', 'cogs', 'نص', '0', '0')
  seedSetting.run('acc_large_entry_threshold_egp', '50000', 'ج.م', '100', '10000000')
  seedSetting.run('acc_enable_budgets', 'false', 'منطقي', '0', '1')

  // Expenses upgrade: cost center, cash box, VAT treatment, attachment, status & journal link
  const expCols = (sqlite.prepare(`PRAGMA table_info(expenses)`).all() as Array<{ name: string }>).map((c) => c.name)
  const addExpCol = (col: string, ddl: string) => {
    if (!expCols.includes(col)) sqlite.exec(`ALTER TABLE expenses ADD COLUMN ${col} ${ddl}`)
  }
  addExpCol('department', `TEXT NOT NULL DEFAULT ''`)
  addExpCol('cash_box_id', `INTEGER`)
  addExpCol('vat_treatment', `TEXT NOT NULL DEFAULT 'exempt'`)
  addExpCol('vat_amount_int', `INTEGER NOT NULL DEFAULT 0`)
  addExpCol('attachment_path', `TEXT NOT NULL DEFAULT ''`)
  addExpCol('status', `TEXT NOT NULL DEFAULT 'approved'`)
  addExpCol('journal_entry_id', `INTEGER`)

  insMap.run('exp_rent', '5210', 'مصروف الإيجار')
  insMap.run('exp_electricity', '5220', 'مصروف الكهرباء والمرافق')
  insMap.run('exp_maintenance', '5230', 'مصروف الصيانة')
  insMap.run('exp_transport', '5240', 'مصروف النقل والشحن')
  insMap.run('exp_supplies', '5250', 'مصروف المستلزمات')
  insMap.run('exp_other', '5260', 'مصروفات تشغيلية متنوعة')

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS exp_recurring_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      amount_int INTEGER NOT NULL,
      vat_treatment TEXT NOT NULL DEFAULT 'exempt',
      department TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'cash',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_generated_month TEXT NOT NULL DEFAULT ''
    );
  `)
  seedSetting.run('exp_monthly_alert_egp', '25000', 'ج.م', '0', '10000000')

  ensureColumn('employees', 'phone', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'national_id', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'hire_date', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'status', `TEXT NOT NULL DEFAULT 'active'`)
  ensureColumn('employees', 'shift_id', `INTEGER`)
  ensureColumn('employees', 'fixed_allowance_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('employees', 'annual_leave_balance', `INTEGER NOT NULL DEFAULT 21`)
  ensureColumn('employees', 'notes', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'job_title', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'contract_number', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'contract_type', `TEXT NOT NULL DEFAULT 'permanent'`)
  ensureColumn('employees', 'contract_start', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'contract_end', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'probation_days', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('employees', 'residency_expiry', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'insurance_expiry', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('employees', 'leave_accrual_start', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('payroll_runs', 'early_leave_deduction_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'overtime_hours_x100', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'employee_insurance_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'employer_insurance_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'income_tax_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'insurance_base_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'taxable_annual_int', `INTEGER NOT NULL DEFAULT 0`)

  ensureColumn('payroll_runs', 'allowance_amount_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'bonus_amount_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'loan_deduction_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'disbursed_amount_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('payroll_runs', 'disbursed_at', `TEXT`)
  ensureColumn('payroll_runs', 'disbursement_box_id', `INTEGER`)
  ensureColumn('payroll_runs', 'journal_entry_id', `INTEGER`)
  ensureColumn('payroll_runs', 'status', `TEXT NOT NULL DEFAULT 'posted'`)

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS hr_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      start_time TEXT NOT NULL DEFAULT '08:00',
      end_time TEXT NOT NULL DEFAULT '16:00',
      grace_minutes INTEGER NOT NULL DEFAULT 15,
      late_deduction_per_min_int INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS hr_employee_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      shift_id INTEGER NOT NULL REFERENCES hr_shifts(id),
      effective_from TEXT NOT NULL DEFAULT '',
      effective_to TEXT NOT NULL DEFAULT '',
      weekdays TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hr_emp_shifts_emp ON hr_employee_shifts(employee_id);

    CREATE TABLE IF NOT EXISTS hr_holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      holiday_date TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_leave_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      entry_type TEXT NOT NULL,
      entry_date TEXT NOT NULL,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      days_x100 INTEGER NOT NULL DEFAULT 0,
      ref TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_leave_ledger_once
      ON hr_leave_ledger(employee_id, entry_type, year, month, ref);
    CREATE INDEX IF NOT EXISTS idx_hr_leave_ledger_emp ON hr_leave_ledger(employee_id);

    CREATE TABLE IF NOT EXISTS hr_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'lan',
      ip TEXT NOT NULL DEFAULT '',
      port INTEGER NOT NULL DEFAULT 4370,
      comm_password TEXT NOT NULL DEFAULT '',
      serial_no TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_sync_at TEXT,
      last_sync_status TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_device_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL REFERENCES hr_devices(id),
      device_user_id TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      employee_id INTEGER REFERENCES employees(id),
      last_seen_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(device_id, device_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_hr_device_users_emp ON hr_device_users(employee_id);

    CREATE TABLE IF NOT EXISTS hr_punches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER REFERENCES hr_devices(id),
      device_serial TEXT NOT NULL DEFAULT '',
      device_user_id TEXT NOT NULL,
      employee_id INTEGER REFERENCES employees(id),
      punch_at TEXT NOT NULL,
      punch_kind TEXT NOT NULL DEFAULT 'unknown',
      source TEXT NOT NULL DEFAULT 'lan',
      dedupe_key TEXT NOT NULL UNIQUE,
      raw TEXT NOT NULL DEFAULT '',
      applied_attendance_id INTEGER,
      imported_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hr_punches_emp_day ON hr_punches(employee_id, punch_at);
    CREATE INDEX IF NOT EXISTS idx_hr_punches_at ON hr_punches(punch_at);

    CREATE TABLE IF NOT EXISTS hr_device_sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER REFERENCES hr_devices(id),
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      users_count INTEGER NOT NULL DEFAULT 0,
      punches_new INTEGER NOT NULL DEFAULT 0,
      punches_dup INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS hr_end_of_service (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      last_work_date TEXT NOT NULL,
      service_years_x100 INTEGER NOT NULL DEFAULT 0,
      wage_int INTEGER NOT NULL DEFAULT 0,
      amount_int INTEGER NOT NULL DEFAULT 0,
      breakdown_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL
    );
  `)

  ensureColumn('hr_shifts', 'early_leave_deduction_per_min_int', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('hr_daily_attendance', 'early_leave_minutes', `INTEGER NOT NULL DEFAULT 0`)
  ensureColumn('hr_daily_attendance', 'shift_id', `INTEGER`)
  ensureColumn('hr_daily_attendance', 'applied_from_device', `INTEGER NOT NULL DEFAULT 0`)

  sqlite.exec(`

    CREATE TABLE IF NOT EXISTS hr_loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      amount_int INTEGER NOT NULL,
      installment_count INTEGER NOT NULL DEFAULT 1,
      installment_amount_int INTEGER NOT NULL,
      remaining_int INTEGER NOT NULL,
      start_month TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      cash_box_id INTEGER,
      journal_entry_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hr_loans_emp ON hr_loans(employee_id);

    CREATE TABLE IF NOT EXISTS hr_loan_installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL REFERENCES hr_loans(id),
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      month TEXT NOT NULL,
      amount_int INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payroll_run_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_hr_loan_inst_month ON hr_loan_installments(month, employee_id);

    CREATE TABLE IF NOT EXISTS hr_leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      leave_type TEXT NOT NULL,
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      days_count INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      approved_by INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hr_leave_emp ON hr_leave_requests(employee_id);

    CREATE TABLE IF NOT EXISTS hr_bonuses_penalties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      month TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      amount_int INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hr_bp_month ON hr_bonuses_penalties(month, employee_id);
  `)

  const shiftCount = (sqlite.prepare(`SELECT COUNT(*) AS cnt FROM hr_shifts`).get() as { cnt: number }).cnt
  if (shiftCount === 0) {
    sqlite
      .prepare(
        `INSERT INTO hr_shifts (name, start_time, end_time, grace_minutes, late_deduction_per_min_int, is_default)
         VALUES ('الوردية الصباحية', '08:00', '16:00', 15, 0, 1)`
      )
      .run()
  }

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO accounts (code, name, account_type, normal_side, is_header, is_active, is_suggestion, balance_int)
       VALUES ('1135', 'سلف ومستحقات الموظفين', 'asset', 'debit', 0, 1, 1, 0)`
    )
    .run()
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO accounts (code, name, account_type, normal_side, is_header, is_active, is_suggestion, balance_int)
       VALUES ('5300', 'مصروف الرواتب والأجور', 'expense', 'debit', 0, 1, 1, 0)`
    )
    .run()
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO accounts (code, name, account_type, normal_side, is_header, is_active, is_suggestion, balance_int)
       VALUES ('2200', 'رواتب وأجور مستحقة', 'liability', 'credit', 0, 1, 1, 0)`
    )
    .run()
  insMap.run('employee_advances', '1135', 'سلف ومستحقات الموظفين')
  insMap.run('wages_expense', '5300', 'مصروف الرواتب والأجور')
  insMap.run('wages_payable', '2200', 'رواتب وأجور مستحقة')

  seedSetting.run('company_name', 'مصنع علام للمنسوجات', 'نص', null, null)
  seedSetting.run('company_address', '', 'نص', null, null)
  seedSetting.run('company_phone', '', 'نص', null, null)
  seedSetting.run('company_tax_id', '', 'نص', null, null)
  seedSetting.run('company_commercial_reg', '', 'نص', null, null)
  seedSetting.run('print_footer_note', 'شكراً لتعاملكم معنا', 'نص', null, null)
  seedSetting.run('company_logo_data_url', DEFAULT_COMPANY_LOGO_DATA_URL, 'نص', null, null)
  // قواعد موجودة قبل كده: نحط اللوجو الافتراضي لو الخانة فاضية
  sqlite
    .prepare(
      `UPDATE app_settings SET value = ?
       WHERE key = 'company_logo_data_url' AND (value IS NULL OR value = '')`
    )
    .run(DEFAULT_COMPANY_LOGO_DATA_URL)
  seedSetting.run('auth_min_password_length', '6', 'حرف', '4', '32')
  seedSetting.run('auth_max_failed_attempts', '5', 'محاولة', '3', '20')
  seedSetting.run('auth_lockout_minutes', '5', 'دقيقة', '1', '1440')
  seedSetting.run('backup_retention_count', '30', 'نسخة', '5', '365')

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name TEXT NOT NULL,
      module_key TEXT NOT NULL,
      can_view INTEGER NOT NULL DEFAULT 1,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      can_approve INTEGER NOT NULL DEFAULT 0,
      can_export INTEGER NOT NULL DEFAULT 1,
      UNIQUE(role_name, module_key)
    );

    CREATE TABLE IF NOT EXISTS silk_order_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      cash_box_id INTEGER NOT NULL,
      amount_int INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      payment_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      journal_entry_id INTEGER,
      created_by INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_silk_pay_order ON silk_order_payments(production_order_id);
  `)

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS cost_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL,
      unit_price_int INTEGER NOT NULL DEFAULT 0,
      supplier TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cost_materials_dept ON cost_materials(department, is_active);

    CREATE TABLE IF NOT EXISTS approval_limits (
      role TEXT PRIMARY KEY,
      max_discount_amount_int INTEGER NOT NULL DEFAULT 0,
      max_discount_pct_bp INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tech_pack_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL DEFAULT '',
      file_hash TEXT NOT NULL DEFAULT '',
      approved_by INTEGER REFERENCES users(id),
      approved_by_name TEXT NOT NULL DEFAULT '',
      approved_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_tech_pack_approvals_order ON tech_pack_approvals(production_order_id);

    CREATE TABLE IF NOT EXISTS cost_recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      labor_minutes_per_piece_x1000 INTEGER NOT NULL DEFAULT 0,
      labor_rate_per_hour_int INTEGER NOT NULL DEFAULT 0,
      waste_pct_x100 INTEGER NOT NULL DEFAULT 0,
      overhead_per_piece_int INTEGER NOT NULL DEFAULT 0,
      overhead_per_order_int INTEGER NOT NULL DEFAULT 0,
      margin_pct_x100 INTEGER NOT NULL DEFAULT 0,
      manual_selling_price_int INTEGER,
      work_center_id INTEGER REFERENCES work_centers(id),
      is_default INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cost_recipes_dept ON cost_recipes(department, is_active);

    CREATE TABLE IF NOT EXISTS cost_recipe_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES cost_recipes(id) ON DELETE CASCADE,
      material_id INTEGER NOT NULL REFERENCES cost_materials(id),
      scope TEXT NOT NULL DEFAULT 'per_piece',
      qty_x1000 INTEGER NOT NULL DEFAULT 0,
      unit TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_cost_recipe_lines_recipe ON cost_recipe_lines(recipe_id);

    CREATE TABLE IF NOT EXISTS recipe_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES cost_recipes(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      work_center_id INTEGER REFERENCES work_centers(id),
      minutes_per_piece_x1000 INTEGER NOT NULL DEFAULT 0,
      minutes_per_order_x1000 INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_recipe_operations_recipe ON recipe_operations(recipe_id);

    CREATE TABLE IF NOT EXISTS cost_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_type TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      department TEXT NOT NULL,
      recipe_id INTEGER,
      recipe_name TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL,
      material_cost_int INTEGER NOT NULL DEFAULT 0,
      labor_cost_int INTEGER NOT NULL DEFAULT 0,
      waste_cost_int INTEGER NOT NULL DEFAULT 0,
      overhead_cost_int INTEGER NOT NULL DEFAULT 0,
      unit_cost_int INTEGER NOT NULL DEFAULT 0,
      total_cost_int INTEGER NOT NULL DEFAULT 0,
      unit_selling_int INTEGER NOT NULL DEFAULT 0,
      total_selling_int INTEGER NOT NULL DEFAULT 0,
      profit_int INTEGER NOT NULL DEFAULT 0,
      margin_pct_int INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      created_by INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cost_snapshots_ref ON cost_snapshots(ref_type, ref_id);

    CREATE TABLE IF NOT EXISTS cost_material_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department TEXT NOT NULL,
      source_table TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      material_id INTEGER NOT NULL REFERENCES cost_materials(id),
      component TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(source_table, source_id, component)
    );

    CREATE VIEW IF NOT EXISTS v_lc_material_price AS
    SELECT m.id AS material_id,
           COALESCE(cm.unit_price_int, m.fallback_unit_cost_int) AS unit_cost_int
    FROM lc_materials m
    LEFT JOIN cost_material_links l ON l.source_table = 'lc_materials' AND l.source_id = m.id
    LEFT JOIN cost_materials cm ON cm.id = l.material_id AND cm.is_active = 1;

    CREATE VIEW IF NOT EXISTS v_dtf_consumable_price AS
    SELECT c.id AS consumable_id,
           COALESCE(
             cm.unit_price_int * (CASE WHEN c.kind = 'film' THEN c.roll_length_m ELSE c.unit_volume_ml_or_g END),
             c.fallback_unit_cost_int
           ) AS unit_cost_int
    FROM dtf_consumables c
    LEFT JOIN cost_material_links l ON l.source_table = 'dtf_consumables' AND l.source_id = c.id
    LEFT JOIN cost_materials cm ON cm.id = l.material_id AND cm.is_active = 1;
  `)

  seedCostCatalog(sqlite)
  ensureColumn('cost_materials', 'kind', `TEXT NOT NULL DEFAULT 'material'`)
  ensureColumn('cost_material_links', 'component', `TEXT NOT NULL DEFAULT ''`)
  linkCostCatalog(sqlite)

  const rpCount = (sqlite.prepare(`SELECT COUNT(*) AS cnt FROM role_permissions`).get() as { cnt: number }).cnt
  if (rpCount === 0) {
    const insRp = sqlite.prepare(
      `INSERT OR IGNORE INTO role_permissions
         (role_name, module_key, can_view, can_create, can_edit, can_delete, can_approve, can_export)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const modules = ['accounting', 'expenses', 'hr', 'inventory', 'production', 'customers', 'reports', 'system']
    const roles: Array<[string, number, number, number, number, number, number]> = [
      ['admin', 1, 1, 1, 1, 1, 1],
      ['manager', 1, 1, 1, 0, 1, 1],
      ['accountant', 1, 1, 1, 0, 1, 1],
      ['storekeeper', 1, 1, 1, 0, 0, 1],
      ['operator', 1, 1, 0, 0, 0, 0]
    ]
    for (const [rName, v, c, e, d, a, ex] of roles) {
      for (const mod of modules) {
        const isSys = mod === 'system' && rName !== 'admin'
        insRp.run(rName, mod, isSys ? 0 : v, isSys ? 0 : c, isSys ? 0 : e, isSys ? 0 : d, isSys ? 0 : a, isSys ? 0 : ex)
      }
    }
  }

  // الماكينة والوردية على تسجيل الإنتاج: عشان تقرير الهالك يتقسم على ماكينة
  // ووردية من حركة مسجّلة، مش «غير مسجل». فاضية = غير مسجل (مش إجباري على العامل).
  // لازم تكون بعد إنشاء كل الجداول فوق، عشان ensureColumn بيعمل PRAGMA على جدول موجود.
  ensureColumn('silk_stage_logs', 'machine_name', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('sewing_operation_logs', 'machine_name', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('sewing_operation_logs', 'shift_name', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('sewing_cutting_logs', 'machine_name', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('sewing_cutting_logs', 'shift_name', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('dtf_sheet_logs', 'shift_name', `TEXT NOT NULL DEFAULT ''`)
  ensureColumn('lc_shopfloor_logs', 'shift_name', `TEXT NOT NULL DEFAULT ''`)

  // أمر البيع (بيع مباشر) وجدولة الآلات: جداول مستقلة تمامًا عن أوامر التشغيل.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS sales_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      order_date TEXT NOT NULL,
      delivery_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      source_type TEXT NOT NULL DEFAULT 'manual',
      source_quote_kind TEXT NOT NULL DEFAULT '',
      source_quote_id INTEGER,
      source_quote_number TEXT NOT NULL DEFAULT '',
      subtotal_int INTEGER NOT NULL DEFAULT 0,
      discount_kind TEXT NOT NULL DEFAULT 'none',
      discount_value_int INTEGER NOT NULL DEFAULT 0,
      discount_amount_int INTEGER NOT NULL DEFAULT 0,
      vat_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      cancel_reason TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON sales_orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_status_date ON sales_orders(status, order_date);
    -- عرض السعر بيتحول لأمر بيع واحد بس، حتى لو اتداس على الزرار مرتين.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_source_quote
      ON sales_orders(source_quote_kind, source_quote_id)
      WHERE source_quote_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS sales_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sales_order_id INTEGER NOT NULL REFERENCES sales_orders(id),
      line_no INTEGER NOT NULL,
      item_id INTEGER REFERENCES items(id),
      description TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT '',
      qty_x1000 INTEGER NOT NULL DEFAULT 0,
      unit_price_int INTEGER NOT NULL DEFAULT 0,
      discount_int INTEGER NOT NULL DEFAULT 0,
      net_int INTEGER NOT NULL DEFAULT 0,
      vat_rate_pct_int INTEGER NOT NULL DEFAULT 0,
      vat_int INTEGER NOT NULL DEFAULT 0,
      total_int INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_sales_order_lines_order ON sales_order_lines(sales_order_id);

    CREATE TABLE IF NOT EXISTS machine_schedule_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
      department TEXT NOT NULL,
      stage TEXT NOT NULL,
      lane_key TEXT NOT NULL,
      seq INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES users(id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS machine_schedule_entries_order_stage_unique
      ON machine_schedule_entries(production_order_id, stage);
    CREATE INDEX IF NOT EXISTS idx_machine_schedule_lane ON machine_schedule_entries(lane_key, seq);
  `)
}

/**
 * بذرة كتالوج التكلفة: خامات ووصفات افتراضية لكل قسم.
 * كل الأسعار مبدئية وقابلة للتعديل من شاشة «الخامات والأسعار»، وما فيهاش أي رقم مثبت في الكود
 * بعد أول تعديل من المستخدم.
 */
function seedCostCatalog(sqlite: Database.Database): void {
  const count = (sqlite.prepare(`SELECT COUNT(*) AS cnt FROM cost_materials`).get() as { cnt: number }).cnt
  if (count > 0) return
  const nowIso = new Date().toISOString()
  const insMaterial = sqlite.prepare(
    `INSERT INTO cost_materials (department, name_ar, name_en, unit, unit_price_int, supplier, note, is_active, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 1, ?, ?)`
  )
  const materials: Array<[string, string, string, string, number, string]> = [
    ['silk_screen', 'حبر بلاستيزول', 'Plastisol ink', 'kg', 320, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'حبر أبيض', 'White ink', 'kg', 340, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'إيمولشن / حساس', 'Emulsion', 'kg', 450, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'مزيل إيمولشن', 'Emulsion remover', 'l', 90, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'منظف شاشات', 'Screen wash', 'l', 70, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'مخفف', 'Reducer', 'l', 60, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'مانع هجرة', 'Anti-migration blocker', 'kg', 280, 'للبوليستر'],
    ['silk_screen', 'حرير / شبك', 'Mesh fabric', 'm', 85, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'فيلم', 'Film', 'sheet', 12, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'شبلونة', 'Screen frame', 'piece', 200, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'لاصق', 'Tape / adhesive', 'l', 45, 'سعر مبدئي — عدّله'],
    ['silk_screen', 'تنر / بنزين', 'Thinner / benzine', 'l', 35, 'سعر مبدئي — عدّله'],
    ['dtf', 'فيلم DTF', 'DTF film', 'm', 65, 'سعر مبدئي — عدّله'],
    ['dtf', 'حبر CMYK', 'CMYK ink', 'l', 1200, 'سعر مبدئي — عدّله'],
    ['dtf', 'حبر أبيض DTF', 'DTF white ink', 'l', 1500, 'سعر مبدئي — عدّله'],
    ['dtf', 'بودرة / بادر', 'DTF powder', 'kg', 400, 'سعر مبدئي — عدّله'],
    ['dtf', 'ورق سيلوفان', 'Transfer paper', 'm', 8, 'سعر مبدئي — عدّله'],
    ['lc', 'فينيل', 'Vinyl', 'm2', 40, 'سعر مبدئي — عدّله'],
    ['lc', 'أكريليك', 'Acrylic sheet', 'sheet', 120, 'سعر مبدئي — عدّله'],
    ['lc', 'لاصق فينيل', 'Vinyl adhesive', 'm', 25, 'سعر مبدئي — عدّله'],
    ['lc', 'شفرة / سلاح', 'Blade', 'piece', 15, 'سعر مبدئي — عدّله'],
    ['sewing', 'خيوط', 'Thread spool', 'piece', 18, 'سعر مبدئي — عدّله'],
    ['sewing', 'أزرار', 'Buttons', 'piece', 1.5, 'سعر مبدئي — عدّله'],
    ['sewing', 'سحابات', 'Zippers', 'piece', 4, 'سعر مبدئي — عدّله'],
    ['sewing', 'تغليف', 'Packaging', 'piece', 0.75, 'سعر مبدئي — عدّله']
  ]
  const idByName = new Map<string, number>()
  for (const [dept, nameAr, nameEn, unit, price, note] of materials) {
    const info = insMaterial.run(dept, nameAr, nameEn, unit, toMoneyInt(price), note, nowIso, nowIso)
    idByName.set(`${dept}:${nameAr}`, Number(info.lastInsertRowid))
  }

  const insRecipe = sqlite.prepare(
    `INSERT INTO cost_recipes (department, name_ar, name_en, labor_minutes_per_piece_x1000, labor_rate_per_hour_int,
      waste_pct_x100, overhead_per_piece_int, overhead_per_order_int, margin_pct_x100, manual_selling_price_int,
      is_default, is_active, note, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 1, ?, ?, ?)`
  )
  const insLine = sqlite.prepare(
    `INSERT INTO cost_recipe_lines (recipe_id, material_id, scope, qty_x1000, unit, note, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )

  const recipes: Array<{
    dept: string
    nameAr: string
    nameEn: string
    laborMin: number
    rate: number
    wastePct: number
    ohPiece: number
    ohOrder: number
    marginPct: number
    note: string
    lines: Array<[string, 'per_piece' | 'per_order', number, string, string]>
  }> = [
    {
      dept: 'silk_screen',
      nameAr: 'سلك سكرين — قطن لون واحد',
      nameEn: 'Silk screen — one colour on cotton',
      laborMin: 0.6,
      rate: 45,
      wastePct: 5,
      ohPiece: 0.5,
      ohOrder: 150,
      marginPct: 30,
      note: '٤ جرام حبر للقطعة، شبلونة وفيلم على الأمر',
      lines: [
        ['حبر بلاستيزول', 'per_piece', 4, 'g', 'حبر اللون'],
        ['إيمولشن / حساس', 'per_order', 40, 'g', 'تحضير الشبلونة'],
        ['فيلم', 'per_order', 1, 'sheet', 'فيلم التصميم'],
        ['مخفف', 'per_piece', 0.5, 'ml', 'تخفيف الحبر']
      ]
    },
    {
      dept: 'dtf',
      nameAr: 'DTF — طبعة A4',
      nameEn: 'DTF — A4 transfer',
      laborMin: 0.4,
      rate: 45,
      wastePct: 8,
      ohPiece: 0.4,
      ohOrder: 0,
      marginPct: 30,
      note: 'فيلم وحبر وبودرة للطبعة',
      lines: [
        ['فيلم DTF', 'per_piece', 30, 'cm', 'طول الطبعة'],
        ['حبر CMYK', 'per_piece', 1.2, 'ml', 'حبر ملون'],
        ['بودرة / بادر', 'per_piece', 2, 'g', 'بودرة التثبيت']
      ]
    },
    {
      dept: 'lc',
      nameAr: 'قص ونقش — فينيل',
      nameEn: 'Laser / cutter — vinyl',
      laborMin: 1.5,
      rate: 45,
      wastePct: 5,
      ohPiece: 0.3,
      ohOrder: 0,
      marginPct: 30,
      note: 'مساحة الفينيل للقطعة',
      lines: [
        ['فينيل', 'per_piece', 300, 'cm2', 'مساحة القص'],
        ['شفرة / سلاح', 'per_order', 0.1, 'piece', 'استهلاك السلاح']
      ]
    },
    {
      dept: 'sewing',
      nameAr: 'خياطة — تيشيرت',
      nameEn: 'Sewing — t-shirt',
      laborMin: 6,
      rate: 45,
      wastePct: 3,
      ohPiece: 1,
      ohOrder: 0,
      marginPct: 25,
      note: 'خيوط وأزرار وتغليف + وقت الخياطة',
      lines: [
        ['خيوط', 'per_piece', 0.05, 'piece', 'بكرة لكل ٢٠ قطعة'],
        ['تغليف', 'per_piece', 1, 'piece', 'كيس تغليف']
      ]
    }
  ]

  for (const r of recipes) {
    const info = insRecipe.run(
      r.dept,
      r.nameAr,
      r.nameEn,
      toQtyInt(r.laborMin),
      toMoneyInt(r.rate),
      Math.round(r.wastePct * 100),
      toMoneyInt(r.ohPiece),
      toMoneyInt(r.ohOrder),
      Math.round(r.marginPct * 100),
      r.note,
      nowIso,
      nowIso
    )
    const recipeId = Number(info.lastInsertRowid)
    r.lines.forEach(([materialName, scope, qty, unit, note], index) => {
      const materialId = idByName.get(`${r.dept}:${materialName}`)
      if (!materialId) return
      insLine.run(recipeId, materialId, scope, toQtyInt(qty), unit, note, index)
    })
  }
}
