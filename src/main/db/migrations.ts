import { scryptSync, timingSafeEqual } from 'crypto'
import type Database from 'better-sqlite3'
import { createDatabaseBackup } from '@main/services/backup'

export interface StartupMigration {
  id: string
  sql?: string
  /** كود برمجي للترحيلات اللي محتاجة حساب (زي فحص هاش كلمة السر) ومش ينفع تتكتب SQL خالص. */
  apply?: (sqlite: Database.Database) => void
}

/** كلمات السر الافتراضية اللي كانت البذرة القديمة بتحطها لكل الحسابات. */
const LEGACY_DEFAULT_PASSWORDS = ['admin123', 'manager123', 'acc123', 'store123', 'op123']

function matchesStoredPassword(password: string, storedHash: string): boolean {
  const [salt, derivedHex] = storedHash.split(':')
  if (!salt || !derivedHex) return false
  const derived = scryptSync(password, salt, 64)
  const stored = Buffer.from(derivedHex, 'hex')
  if (stored.length !== derived.length) return false
  return timingSafeEqual(derived, stored)
}

const STARTUP_MIGRATIONS_LIST: StartupMigration[] = [
  {
    id: '001_phase1_foundation',
    sql: `SELECT 1;`
  },
  {
    // قاعدة موجودة قبل التحديث: المستخدمين اللي لسه على كلمة السر المنشورة لازم يتفرض عليهم
    // تغييرها زي التنصيب الجديد. اللي غيّر كلمة سره هاشه مش هيطابق أي كلمة افتراضية فمش هيتلمس.
    id: '002_force_password_change_for_legacy_defaults',
    apply: (sqlite) => {
      const users = sqlite
        .prepare(`SELECT id, password_hash AS hash FROM users WHERE must_change_password = 0`)
        .all() as Array<{ id: number; hash: string }>
      const force = sqlite.prepare(`UPDATE users SET must_change_password = 1 WHERE id = ?`)
      for (const user of users) {
        if (LEGACY_DEFAULT_PASSWORDS.some((pwd) => matchesStoredPassword(pwd, user.hash))) {
          force.run(user.id)
        }
      }
    }
  },
  {
    // مراكز العمل: جداول جديدة بس، مفيش أي تعديل على جداول موجودة،
    // فالبيانات القديمة بتفضل زي ما هي والتنصيب القديم ياخد التحديث بأمان.
    id: '003_work_centers',
    sql: `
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
    `
  },
  {
    // عمليات الوصفة + ربطها بمركز عمل. الترحيل ده إضافي: عمود جديد nullable
    // وجدول جديد، فمفيش بيانات قديمة بتتغير ومفيش صف بيتحذف.
    id: '004_recipe_operations',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(cost_recipes)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'work_center_id')) {
        sqlite.exec(`ALTER TABLE cost_recipes ADD COLUMN work_center_id INTEGER REFERENCES work_centers(id)`)
      }
      sqlite.exec(`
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
      `)
    }
  },
  {
    // فترة التكاليف على مركز العمل. عمود جديد بقيمة افتراضية 'monthly'،
    // فكل المراكز الموجودة بتفضل على تفسيرها الشهري القديم بالحرف.
    id: '005_work_center_cost_period',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(work_centers)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'cost_period')) {
        sqlite.exec(`ALTER TABLE work_centers ADD COLUMN cost_period TEXT NOT NULL DEFAULT 'monthly'`)
      }
    }
  },
  {
    // مستويات التسعير (حل 8): كل مستوى له هامشه، والعميل بيتحط على مستوى.
    // جدول جديد + عمود جديد على parties بقيمة NULL (يعني «من غير مستوى» لحد
    // ما المستخدم يحدده) — مفيش صف قديم بيتغير.
    id: '006_price_levels',
    apply: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS price_levels (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          name_ar TEXT NOT NULL,
          margin_pct_x100 INTEGER NOT NULL DEFAULT 0,
          is_default INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 0
        );
      `)
      const partyCols = sqlite.prepare(`PRAGMA table_info(parties)`).all() as Array<{ name: string }>
      if (!partyCols.some((c) => c.name === 'price_level_id')) {
        sqlite.exec(`ALTER TABLE parties ADD COLUMN price_level_id INTEGER REFERENCES price_levels(id)`)
      }
      // مستويين بس للبداية زي ما الورقة نصحت (جملة/تجزئة)، والهامش صفر لحد
      // ما المستخدم يحدده بنفسه — مفيش رقم تسعير مزروع في قاعدة البيانات.
      sqlite.exec(`
        INSERT OR IGNORE INTO price_levels (code, name_ar, margin_pct_x100, is_default, sort_order)
        VALUES ('wholesale', 'جملة', 0, 1, 1), ('retail', 'تجزئة', 0, 0, 2);
      `)
    }
  },
  {
    // إعدادات التسعير (حل 9 + 10): معاملات مدة التسليم وصالحية العرض.
    // كلها صفوف app_settings قابلة للتعديل من شاشة الإعدادات، مش أرقام في الكود.
    id: '007_pricing_settings',
    apply: (sqlite) => {
      const seed = sqlite.prepare(
        `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
         VALUES (?, ?, ?, ?, ?, 0)`
      )
      seed.run('pricing_urgency_normal_pct', '0', '%', '0', '100')
      seed.run('pricing_urgency_fast_pct', '15', '%', '0', '100')
      seed.run('pricing_urgency_urgent_pct', '30', '%', '0', '200')
      seed.run('pricing_quote_validity_days', '14', 'يوم', '1', '180')
      seed.run('pricing_quote_followup_days', '3', 'يوم', '1', '60')
    }
  },
  {
    // وحدات القياس والتحويل (حل 17): معامل التحويل من وحدة الوصفة لوحدة شراء
    // الخامة بقى في قاعدة البيانات بدل ما يكون جدول ثابت في الكود.
    // الميجريشن بيزرع نفس المعاملات اللي كانت في الكود بالحرف، فمفيش أي رقم
    // تكلفة بيتغير عند الترقية — بس بقى قابل للتعديل والمراجعة.
    id: '008_unit_conversions',
    apply: (sqlite) => {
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
      const seed = sqlite.prepare(
        `INSERT OR IGNORE INTO unit_conversions (material_unit, recipe_unit, factor_x1000000, note, updated_at)
         VALUES (?, ?, ?, '', ?)`
      )
      const now = new Date().toISOString()
      const rows: Array<[string, string, number]> = [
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
      ]
      for (const [materialUnit, recipeUnit, factor] of rows) {
        seed.run(materialUnit, recipeUnit, factor, now)
      }
    }
  },
  {
    // Tech Pack (حل 18): سجل موافقات على ملف التصميم — مين وافق وامتى وعلى أي
    // نسخة (بصمة الملف). موافقة العميل وموافقة الإنتاج منفصلتين.
    id: '011_tech_pack_approvals',
    apply: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS tech_pack_approvals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          production_order_id INTEGER NOT NULL REFERENCES production_orders(id),
          kind TEXT NOT NULL,
          file_path TEXT NOT NULL,
          file_hash TEXT NOT NULL,
          approved_by INTEGER REFERENCES users(id),
          approved_by_name TEXT NOT NULL DEFAULT '',
          approved_at TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_tech_pack_order ON tech_pack_approvals(production_order_id, kind);
      `)
    }
  },
  {
    // حدود الموافقة (حل 30): لكل دور حد أقصى للخصم بالمبلغ وبالنسبة.
    // القيم الافتراضية صفر = مفيش حد متاح، لحد ما المالك يحددها من الشاشة.
    id: '010_approval_limits',
    apply: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS approval_limits (
          role TEXT PRIMARY KEY,
          max_discount_amount_int INTEGER NOT NULL DEFAULT 0,
          max_discount_pct_bp INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        )
      `)
    }
  },
  {
    // أرض الورشة (حل 19): سجل انتقالات حالة أمر التشغيل — مين حرّك الأمر وامتى وليه.
    // جدول جديد بس، مفيش أي تغيير على بيانات موجودة.
    id: '020_production_status_events',
    sql: `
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
    `
  },
  {
    // بوابة الموافقة (حل 21): موافقة مسجّلة (عميل/مدير) بتاريخ ومن اعتمدها.
    id: '021_production_order_approvals',
    sql: `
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
    `
  },
  {
    // صرف المواد للأمر (حل 22): إذن صرف ببنود، بيترحّل على المخزون ويثبت التكلفة الفعلية.
    id: '022_production_material_issues',
    sql: `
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

      INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
      VALUES ('floor_material_ready_pct', '90', '%', '1', '100', 1);
    `
  },
  {
    // تذاكر وقت العمالة (حل 23).
    id: '023_production_time_tickets',
    sql: `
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
    `
  },
  {
    // حد التأخير اللي بعده بيطلع تنبيه تصاعدي في الجرس — من الإدخال مش من الكود.
    id: '025_overdue_critical_days_setting',
    sql: `
      INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
      VALUES ('overdue_critical_days', '7', 'يوم', '1', '365', 1);
    `
  },
  {
    // 15 + 17 + 26: إذن تسليم السلك سكرين (تسليم جزئي)، أجر القطعة على سطر المرحلة، وسجل توقف الماكينة.
    id: '027_silk_delivery_piece_rate_and_downtime',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(silk_stage_logs)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'piece_rate_int')) {
        sqlite.exec(
          `ALTER TABLE silk_stage_logs ADD COLUMN piece_rate_int INTEGER NOT NULL DEFAULT 0`
        )
      }
      sqlite.exec(`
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
      `)
    }
  },
  {
    // حل 28: حد الهامش المنخفض اللي الشاشة بتلوّن عنده العميل/المنتج — من الإدخال مش من الكود.
    id: '026_profitability_low_margin_setting',
    sql: `
      INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
      VALUES ('profitability_low_margin_pct', '15', '%', '1', '100', 1);
    `
  },
  {
    // إغلاق الأمر بالفعلي مقابل المقدّر (حل 24): أعمدة جديدة بقيم افتراضية آمنة.
    id: '024_production_order_close',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(production_orders)`).all() as Array<{ name: string }>
      const has = (name: string) => cols.some((c) => c.name === name)
      if (!has('variance_int')) {
        sqlite.exec(`ALTER TABLE production_orders ADD COLUMN variance_int INTEGER NOT NULL DEFAULT 0`)
      }
      if (!has('variance_pct_int')) {
        sqlite.exec(`ALTER TABLE production_orders ADD COLUMN variance_pct_int INTEGER NOT NULL DEFAULT 0`)
      }
      if (!has('closed_at')) {
        sqlite.exec(`ALTER TABLE production_orders ADD COLUMN closed_at TEXT`)
      }
      if (!has('closed_by_user_id')) {
        sqlite.exec(`ALTER TABLE production_orders ADD COLUMN closed_by_user_id INTEGER`)
      }
    }
  },
  {
    // شكاوى وإعادة تشغيل السلك سكرين (حل 27): جدول جديد بس، مفيش أي تعديل على
    // بيانات موجودة. التكلفة بتتسجل من الشاشة وبتتضاف على التكلفة الفعلية للأمر.
    id: '028_silk_quality_issues',
    sql: `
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

      INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
      VALUES ('silk_repeat_complaint_threshold', '2', 'شكوى', '1', '20', 1);
    `
  },
  {
    // صيانة ماكينات السلك سكرين (حل 23) + إعدادات التنبيهات الجديدة (حل 18 و23 و30).
    // جدول جديد بس، والصفوف الجديدة في app_settings بـINSERT OR IGNORE فمفيش قيمة
    // موجودة بتتغير. الجداول والفهارس بتتعمل كذلك في ensureSchemaAndIndexes.
    id: '029_silk_maintenance_and_alert_settings',
    sql: `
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
      CREATE INDEX IF NOT EXISTS idx_silk_maint_machine ON silk_machine_maintenance(machine_type, maint_date);

      INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
      VALUES ('acc_cheque_due_lead_days', '7', 'يوم', '0', '90', 1),
             ('collection_due_lead_days', '7', 'يوم', '0', '90', 1),
             ('silk_maint_interval_pieces', '0', 'قطعة', '0', '1000000', 1),
             ('whatsapp_country_code', '20', '', NULL, NULL, 1);
    `
  },
  {
    // فهارس السلك سكرين الناقصة (حل 13): القوايم والتجميعات كانت بتعدي على
    // الجداول كلها بلا فهرس. الفهارس إضافية ومش بتغير أي بيانات.
    id: '030_silk_indexes',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_silk_matrix_order ON silk_order_matrix(production_order_id);
      CREATE INDEX IF NOT EXISTS idx_silk_colors_order ON silk_order_colors(production_order_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_silk_positions_order ON silk_order_positions(production_order_id);
      CREATE INDEX IF NOT EXISTS idx_silk_notes_order ON silk_order_notes(production_order_id);
      CREATE INDEX IF NOT EXISTS idx_silk_stage_logs_order ON silk_stage_logs(production_order_id, work_date);
      CREATE INDEX IF NOT EXISTS idx_silk_stage_logs_emp_date ON silk_stage_logs(employee_id, work_date);
      CREATE INDEX IF NOT EXISTS idx_silk_stage_logs_work_date ON silk_stage_logs(work_date);
      CREATE INDEX IF NOT EXISTS idx_silk_screens_status ON silk_screens(status);
    `
  },
  {
    // حماية البيانات: نسخة تانية برّه الجهاز، تشفير النسخ، فحص دوري للسلامة،
    // وسلة محذوفات + أرشفة الأوامر القديمة. كلها إضافات (أعمدة/جداول/إعدادات)
    // بقيم افتراضية آمنة، فالتنصيب القديم ياخد التحديث من غير ما يفقد بيانات.
    id: '031_data_safety',
    apply: (sqlite) => {
      const backupCols = sqlite.prepare(`PRAGMA table_info(backup_log)`).all() as Array<{ name: string }>
      const hasBackupCol = (name: string) => backupCols.some((c) => c.name === name)
      if (!hasBackupCol('encrypted')) {
        sqlite.exec(`ALTER TABLE backup_log ADD COLUMN encrypted INTEGER NOT NULL DEFAULT 0`)
      }
      if (!hasBackupCol('secondary_path')) {
        sqlite.exec(`ALTER TABLE backup_log ADD COLUMN secondary_path TEXT`)
      }
      if (!hasBackupCol('secondary_ok')) {
        sqlite.exec(`ALTER TABLE backup_log ADD COLUMN secondary_ok INTEGER`)
      }

      sqlite.exec(`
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
      `)

      const orderCols = sqlite.prepare(`PRAGMA table_info(production_orders)`).all() as Array<{ name: string }>
      if (!orderCols.some((c) => c.name === 'archived_at')) {
        sqlite.exec(`ALTER TABLE production_orders ADD COLUMN archived_at TEXT`)
        sqlite.exec(
          `CREATE INDEX IF NOT EXISTS idx_production_orders_archived ON production_orders(archived_at, status)`
        )
      }

      const insertSetting = sqlite.prepare(
        `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example) VALUES (?, ?, ?, ?, ?, 0)`
      )
      const newSettings: Array<[string, string, string, string | null, string | null]> = [
        ['backup_secondary_folder', '', 'مسار نسخة تانية (فلاشة/هارد خارجي)', null, null],
        ['backup_encryption_enabled', '0', '1 = تشفير النسخ', null, null],
        ['backup_alert_days', '3', 'يوم', '1', '90'],
        ['session_idle_lock_minutes', '15', 'دقيقة (0 = بدون قفل)', '0', '240'],
        ['archive_after_months', '12', 'شهر', '1', '120'],
        ['integrity_check_interval_days', '7', 'يوم', '1', '90']
      ]
      for (const row of newSettings) {
        insertSetting.run(...row)
      }
    }
  },
  {
    // عروض أسعار السلك سكرين (حل 12) وربط أمر السلك بالفاتورة المحاسبية (حل 11).
    // جداول إضافية بس: مفيش عمود قديم بيتغيّر، والفاتورة بتستخدم invoices.production_order_id
    // اللي موجود بالفعل من ensureSchemaAndIndexes.
    id: '032_silk_quotes_and_invoicing',
    sql: `
      CREATE TABLE IF NOT EXISTS silk_quotations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        quote_date TEXT NOT NULL,
        valid_until TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        design_name TEXT NOT NULL DEFAULT '',
        product_name TEXT NOT NULL DEFAULT '',
        color_count INTEGER NOT NULL DEFAULT 0,
        qty INTEGER NOT NULL DEFAULT 0,
        unit_price_int INTEGER NOT NULL DEFAULT 0,
        subtotal_int INTEGER NOT NULL DEFAULT 0,
        vat_int INTEGER NOT NULL DEFAULT 0,
        total_int INTEGER NOT NULL DEFAULT 0,
        order_payload_json TEXT NOT NULL DEFAULT '{}',
        converted_order_id INTEGER,
        converted_at TEXT,
        rejected_reason TEXT NOT NULL DEFAULT '',
        last_follow_up_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_silk_quotes_status ON silk_quotations(status, quote_date);
      CREATE INDEX IF NOT EXISTS idx_silk_quotes_customer ON silk_quotations(customer_id);
    `
  },
  {
    // التأمينات وضريبة المرتبات: إعدادات يدخلها المستخدم (مفيش نسب ولا شرائح جاهزة هنا).
    // الأعمدة موجودة في schema الأساسي للقواعد الجديدة، وده بضيفها للقواعد القديمة بس.
    id: '034_hr_statutory_deductions',
    // الأعمدة دي بتتضاف كمان في bootstrap التثبيت الجديد، فبنضيفها هنا بس لو مش موجودة
    // عشان التثبيت الجديد مايفشلش بخطأ duplicate column.
    apply: (sqlite) => {
      const hasColumn = (table: string, col: string): boolean => {
        const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
        return cols.some((c) => c.name === col)
      }
      const addColumn = (col: string): void => {
        if (!hasColumn('payroll_runs', col)) {
          sqlite.exec(`ALTER TABLE payroll_runs ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`)
        }
      }
      addColumn('employee_insurance_int')
      addColumn('employer_insurance_int')
      addColumn('income_tax_int')
      addColumn('insurance_base_int')
      addColumn('taxable_annual_int')

      sqlite.exec(`
        INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example) VALUES
          ('hr_insurance_employee_pct', '', '%', 0, 100, 1),
          ('hr_insurance_employer_pct', '', '%', 0, 100, 1),
          ('hr_insurance_wage_min_int', '', 'ج.م', 0, 1000000, 1),
          ('hr_insurance_wage_max_int', '', 'ج.م', 0, 1000000, 1),
          ('hr_tax_brackets_json', '', '', NULL, NULL, 1);
      `)
    },
  },
  {
    // نواقص الموارد البشرية: ربط الموظف بالورديات، الانصراف المبكر، معاملات الإضافي
    // حسب نوع اليوم، دفتر استحقاق الإجازات، مكافأة نهاية الخدمة، بيانات العقد والتجربة.
    // إضافات بس: مفيش عمود قديم بيتغير، وكل خطوة بتتأكد الأول إنها مش موجودة.
    id: '035_hr_workforce_gaps',
    apply: (sqlite) => {
      const hasColumn = (table: string, col: string): boolean => {
        const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
        return cols.some((c) => c.name === col)
      }
      const addColumn = (table: string, col: string, defSql: string): void => {
        if (!hasColumn(table, col)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql}`)
      }

      addColumn('hr_shifts', 'early_leave_deduction_per_min_int', 'INTEGER NOT NULL DEFAULT 0')
      addColumn('hr_daily_attendance', 'early_leave_minutes', 'INTEGER NOT NULL DEFAULT 0')
      addColumn('hr_daily_attendance', 'shift_id', 'INTEGER')

      addColumn('employees', 'job_title', `TEXT NOT NULL DEFAULT ''`)
      addColumn('employees', 'contract_number', `TEXT NOT NULL DEFAULT ''`)
      addColumn('employees', 'contract_type', `TEXT NOT NULL DEFAULT 'permanent'`)
      addColumn('employees', 'contract_start', `TEXT NOT NULL DEFAULT ''`)
      addColumn('employees', 'contract_end', `TEXT NOT NULL DEFAULT ''`)
      addColumn('employees', 'probation_days', 'INTEGER NOT NULL DEFAULT 0')
      addColumn('employees', 'residency_expiry', `TEXT NOT NULL DEFAULT ''`)
      addColumn('employees', 'insurance_expiry', `TEXT NOT NULL DEFAULT ''`)
      addColumn('employees', 'leave_accrual_start', `TEXT NOT NULL DEFAULT ''`)

      addColumn('payroll_runs', 'early_leave_deduction_int', 'INTEGER NOT NULL DEFAULT 0')
      addColumn('payroll_runs', 'overtime_hours_x100', 'INTEGER NOT NULL DEFAULT 0')

      sqlite.exec(`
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

      sqlite.exec(`
        INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example) VALUES
          ('hr_overtime_multiplier_weekday', '', 'معامل', 1, 10, 1),
          ('hr_overtime_multiplier_weekend', '', 'معامل', 1, 10, 1),
          ('hr_overtime_multiplier_holiday', '', 'معامل', 1, 10, 1),
          ('hr_weekend_days', '5', 'يوم', NULL, NULL, 1),
          ('hr_annual_leave_days', '21', 'يوم', 0, 60, 1),
          ('hr_leave_carryover_max_days', '', 'يوم', 0, 365, 1),
          ('hr_gratuity_tiers_json', '', '', NULL, NULL, 1),
          ('hr_gratuity_wage_basis', 'base', '', NULL, NULL, 1),
          ('hr_gratuity_month_days', '30', 'يوم', 1, 31, 1),
          ('hr_probation_days', '', 'يوم', 0, 365, 1),
          ('hr_probation_alert_days', '14', 'يوم', 0, 365, 1),
          ('hr_doc_expiry_alert_days', '30', 'يوم', 0, 365, 1),
          ('hr_absence_alert_days', '3', 'يوم', 0, 31, 1),
          ('hr_payroll_alert_day', '5', 'يوم', 0, 31, 1);
      `)
    },
  },
  {
    // طريقة عرض إجمالي سطر الفاتورة: 'allocated' (افتراضي) = شامل نصيبه من خصم
    // الفاتورة والإضافات، و'gross' = (كمية × سعر) − خصم السطر بس.
    id: '038_invoice_line_total_mode',
    sql: `
      INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example) VALUES
        ('invoice_line_total_mode', 'allocated', '', NULL, NULL, 1);
    `,
  },
  {
    // أجهزة البصمة: أجهزة، مستخدمين على الجهاز، بصمات خام، وسجل مزامنة.
    // كلها إضافات: مفيش عمود قديم بيتغير.
    id: '039_hr_attendance_devices',
    apply: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info(hr_daily_attendance)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'applied_from_device')) {
        sqlite.exec(`ALTER TABLE hr_daily_attendance ADD COLUMN applied_from_device INTEGER NOT NULL DEFAULT 0`)
      }
      sqlite.exec(`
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
      `)

      sqlite.exec(`
        INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example) VALUES
          ('hr_attendance_push_enabled', '0', '', NULL, NULL, 1),
          ('hr_attendance_push_port', '8081', 'منفذ', 1, 65535, 1),
          ('hr_attendance_lan_timeout_sec', '10', 'ثانية', 1, 120, 1),
          ('hr_attendance_auto_apply', '0', '', NULL, NULL, 1),
          ('hr_attendance_round_minutes', '0', 'دقيقة', 0, 60, 1),
          ('hr_attendance_day_cutoff', '04:00', '', NULL, NULL, 1);
      `)
    },
  },
  {
    // الزمن القياسي والكفاءة (حل 23 من ورقة الحلول) + سجل تغييرات الأسعار
    // وإصدارات العرض (حل 29). إضافات بس: جداول جديدة، ومفيش عمود قديم بيتغير.
    id: '033_standard_time_and_price_history',
    sql: `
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
    `
  },
  {
    // سطور الفواتير: جدول جديد بس، مفيش تغيير على أي جدول قائم.
    // الفواتير القديمة اللي اتطبع عليها إجمالي واحد بتاخد سطر واحد مرحّل
    // من بيانات الضريبة بتاعتها، عشان كل فاتورة يبقى ليها سطور قبل أي استخدام.
    id: '036_invoice_lines',
    sql: `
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

      INSERT INTO invoice_lines (
        invoice_id, line_no, item_id, description, item_code, unit,
        qty_x1000, unit_price_int, discount_int, net_int,
        vat_rate_pct_int, vat_int, total_int, source, created_at
      )
      SELECT
        inv.id,
        1,
        NULL,
        'إجمالي الفاتورة (مرحّل من نسخة قديمة)',
        '',
        '',
        1000,
        COALESCE(t.subtotal_amount_int, inv.total_amount_int),
        0,
        COALESCE(t.subtotal_amount_int, inv.total_amount_int),
        COALESCE(t.vat_rate_pct_int, 0),
        COALESCE(t.vat_amount_int, 0),
        inv.total_amount_int,
        'legacy_backfill',
        inv.issued_at
      FROM invoices inv
      LEFT JOIN invoice_tax_details t ON t.invoice_id = inv.id
      WHERE NOT EXISTS (SELECT 1 FROM invoice_lines il WHERE il.invoice_id = inv.id);
    `
  },
  {
    // إعدادات ربط منظومة الفاتورة الإلكترونية (ETA).
    // جدول مستقل عن app_settings عشان السر المشفّر ميظهرش في شاشة الإعدادات العامة.
    id: '037_eta_config',
    sql: `
      CREATE TABLE IF NOT EXISTS eta_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `
  },
  {
    // أمر بيع من عرض السعر: بيع منتج جاهز أو خدمة بضغطة، من غير أمر تشغيل.
    id: '091_sales_orders_from_quote',
    sql: `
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
    `
  },
  {
    // جدولة الآلات: ترتيب يدوي بيحفظه المستخدم على كل ماكينة (تخطيط بس).
    id: '092_machine_schedule_entries',
    sql: `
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
    `
  },
  {
    // FIFO كطريقة تقييم بديلة: جدول طبقات تكلفة + عمود التكلفة الإجمالية للحركة.
    // الترحيل ده إضافي بالكامل: مفيش قيد ولا حركة قديمة بتتعدل، وطبقة افتتاحية
    // واحدة لكل صنف بتتحط بقيمته الدفترية الحالية (الكمية × المتوسط المرجح)
    // عشان التقييم يفضل متسق مع دفتر الأستاذ يوم التحويل.
    id: '040_inventory_fifo_cost_layers',
    apply: (sqlite) => {
      sqlite.exec(`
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
      `)
      const cols = sqlite.prepare(`PRAGMA table_info(stock_movements)`).all() as Array<{ name: string }>
      if (!cols.some((c) => c.name === 'total_cost_int')) {
        sqlite.exec(`ALTER TABLE stock_movements ADD COLUMN total_cost_int INTEGER NOT NULL DEFAULT 0`)
      }
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
           VALUES ('inventory_cost_method', 'weighted_avg', 'weighted_avg | fifo', NULL, NULL, 0)`
        )
        .run()
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example)
           VALUES ('company_activity', '', '', NULL, NULL, 0)`
        )
        .run()
      const layerCount = (sqlite.prepare(`SELECT COUNT(*) AS c FROM inv_cost_layers`).get() as { c: number }).c
      if (layerCount === 0) {
        sqlite.exec(`
          INSERT INTO inv_cost_layers
            (item_id, source_type, source_movement_id, qty_in_int, qty_remaining_int, unit_cost_int, created_at)
          SELECT i.id, 'opening_balance', NULL, sb.qtyInt, sb.qtyInt, i.avg_cost_int, datetime('now')
          FROM items i
          JOIN (
            SELECT item_id, SUM(qty_int) AS qtyInt FROM stock_balances
            WHERE owner_type = 'own' GROUP BY item_id
          ) sb ON sb.item_id = i.id
          WHERE i.deleted_at IS NULL AND sb.qtyInt > 0 AND i.avg_cost_int > 0;
        `)
      }
    }  }
]

// الترحيلات بتتنفذ بترتيب رقمها تصاعديًا مهما كان ترتيب الكتابة فوق،
// عشان الترقية تمشي 001 ← 002 ← 003 … من غير ما رقم يتخطى رقم.
export const STARTUP_MIGRATIONS: StartupMigration[] = [...STARTUP_MIGRATIONS_LIST].sort((a, b) =>
  a.id.localeCompare(b.id)
)

/**
 * Applies pending startup migrations AFTER taking a verified pre_migration backup.
 */
export async function runStartupMigrations(
  sqlite: Database.Database,
  backupDir: string,
  migrations: StartupMigration[] = STARTUP_MIGRATIONS
): Promise<number> {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _app_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `)

  const pending = migrations.filter((m) => {
    const row = sqlite.prepare(`SELECT 1 FROM _app_migrations WHERE id = ?`).get(m.id)
    return !row
  })

  if (pending.length === 0) return 0

  await createDatabaseBackup(sqlite, backupDir, 'pre_migration')

  const tx = sqlite.transaction(() => {
    for (const m of pending) {
      if (m.sql) sqlite.exec(m.sql)
      if (m.apply) m.apply(sqlite)
      sqlite
        .prepare(`INSERT INTO _app_migrations (id, applied_at) VALUES (?, ?)`)
        .run(m.id, new Date().toISOString())
    }
  })

  tx()
  return pending.length
}
