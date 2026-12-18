import { scryptSync, randomBytes } from 'crypto'
import type Database from 'better-sqlite3'
import { toMoneyInt, toQtyInt } from '@shared/money'

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

export function seedDatabaseIfEmpty(sqlite: Database.Database): void {
  const existingUsers = sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }
  if (existingUsers.cnt > 0) return

  const now = new Date()
  const nowIso = now.toISOString()
  const isoDate = (daysAgo: number): string => {
    const d = new Date(now)
    d.setDate(d.getDate() - daysAgo)
    return d.toISOString().slice(0, 10)
  }

  const tx = sqlite.transaction(() => {
    // 1. Roles
    const insertRole = sqlite.prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES (?, ?, ?)`
    )
    insertRole.run('admin', 'مدير النظام', 1)
    insertRole.run('manager', 'مدير المصنع', 1)
    insertRole.run('accountant', 'محاسب', 1)
    insertRole.run('storekeeper', 'أمين مخزن', 0)
    insertRole.run('operator', 'مشرف تشغيل', 0)

    // 2. ~20 Example App Settings (all flagged is_example = 1)
    const insertSetting = sqlite.prepare(
      `INSERT OR IGNORE INTO app_settings (key, value, unit, min, max, is_example) VALUES (?, ?, ?, ?, ?, 1)`
    )
    const exampleSettings: Array<[string, string, string, string | null, string | null]> = [
      ['factory_name', 'مصنع علام للملابس والطباعة', '', null, null],
      ['backup_folder', '', 'path', null, null],
      ['license_grace_days', '7', 'يوم', '1', '30'],
      ['default_vat_pct', '14', '%', '0', '30'],
      ['default_waste_pct', '5', '%', '0', '50'],
      ['silk_screen_waste_pct', '3.5', '%', '0', '25'],
      ['dtf_waste_pct', '4', '%', '0', '25'],
      ['sewing_waste_pct', '6', '%', '0', '30'],
      ['hourly_rate_egp', '45', 'ج.م/ساعة', '10', '500'],
      ['overtime_multiplier', '1.5', 'معامل', '1', '3'],
      ['silk_screen_setup_egp', '150', 'ج.م/شبلونة', '20', '2000'],
      ['silk_ink_price_per_kg', '320', 'ج.م/كجم', '50', '5000'],
      ['dtf_film_price_per_m', '32', 'ج.م/متر', '5', '500'],
      ['dtf_powder_price_per_kg', '280', 'ج.م/كجم', '50', '2000'],
      ['dtf_roll_width_cm', '60', 'سم', '30', '120'],
      ['sewing_efficiency_pct', '85', '%', '30', '100'],
      ['electricity_cost_per_hr', '25', 'ج.م/ساعة', '0', '500'],
      ['min_profit_margin_pct', '20', '%', '0', '200'],
      ['approval_limit_egp', '25000', 'ج.م', '1000', '1000000'],
      ['low_stock_alert_days', '7', 'يوم', '1', '90']
    ]
    for (const [k, v, u, min, max] of exampleSettings) {
      insertSetting.run(k, v, u, min, max)
    }

    // 3. Default Admin (forced password change on first login) + sample role accounts
    const insertUser = sqlite.prepare(
      `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    insertUser.run('admin', 'مدير النظام', 'admin', hashPassword('admin123'), 1, nowIso)
    insertUser.run('manager', 'مدير المصنع', 'manager', hashPassword('manager123'), 0, nowIso)
    insertUser.run('accountant', 'المحاسب', 'accountant', hashPassword('acc123'), 0, nowIso)
    insertUser.run('storekeeper', 'أمين المخزن', 'storekeeper', hashPassword('store123'), 0, nowIso)
    insertUser.run('operator', 'مشرف التشغيل', 'operator', hashPassword('op123'), 0, nowIso)

    // 4. Sample operational records for Dashboard & Reports
    const insertCustomer = sqlite.prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES (?, ?, ?, ?, ?)`
    )
    const c1 = Number(
      insertCustomer.run('CUST-001', 'شركة النيل للملابس', '01001122334', toMoneyInt(42500), nowIso)
        .lastInsertRowid
    )
    const c2 = Number(
      insertCustomer.run('CUST-002', 'مصنع الدلتا للتريكو', '01012233445', toMoneyInt(18900), nowIso)
        .lastInsertRowid
    )
    const c3 = Number(
      insertCustomer.run('CUST-003', 'براند كايرو وير', '01123344556', toMoneyInt(9500), nowIso)
        .lastInsertRowid
    )

    const insertItem = sqlite.prepare(
      `INSERT INTO items (sku, name, unit, current_qty_int, min_qty_int, avg_cost_int, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    const i1QtyInt = toQtyInt(85)
    const i2QtyInt = toQtyInt(14)
    const i3QtyInt = toQtyInt(240)
    const i4QtyInt = toQtyInt(18)
    const i1 = Number(
      insertItem.run('FAB-001', 'قماش سنجل ليكرا قطن', 'كجم', i1QtyInt, toQtyInt(120), toMoneyInt(245), nowIso)
        .lastInsertRowid
    )
    const i2 = Number(
      insertItem.run('INK-002', 'حبر بلاستيزول أبيض', 'كجم', i2QtyInt, toQtyInt(20), toMoneyInt(380), nowIso)
        .lastInsertRowid
    )
    const i3 = Number(
      insertItem.run('DTF-003', 'فيلم DTF رول 60 سم', 'متر', i3QtyInt, toQtyInt(100), toMoneyInt(32), nowIso)
        .lastInsertRowid
    )
    const i4 = Number(
      insertItem.run('THR-004', 'خيط أوفر 40/2 أسود', 'بكرة', i4QtyInt, toQtyInt(30), toMoneyInt(28), nowIso)
        .lastInsertRowid
    )

    // رصيد المخزون الفعلي بيتقرأ من stock_balances مش من items.current_qty_int،
    // فلازم البذرة تنشئ رصيد افتتاحي في المخزن الرئيسي وإلا تقرير تقييم المخزون يطلع فاضي.
    const mainLocation = sqlite
      .prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN' LIMIT 1`)
      .get() as { id: number } | undefined
    if (mainLocation) {
      const insertBalance = sqlite.prepare(
        `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
         VALUES (?, ?, 'own', NULL, ?, ?)`
      )
      for (const [itemId, qtyInt] of [
        [i1, i1QtyInt],
        [i2, i2QtyInt],
        [i3, i3QtyInt],
        [i4, i4QtyInt]
      ] as Array<[number, number]>) {
        insertBalance.run(itemId, mainLocation.id, qtyInt, nowIso)
      }
    }

    const insertOrder = sqlite.prepare(
      `INSERT INTO orders (order_number, customer_id, department, status, total_amount_int, total_cost_int, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    const o1 = Number(
      insertOrder.run('ORD-2026-001', c1, 'silk_screen', 'in_progress', toMoneyInt(48000), toMoneyInt(31200), isoDate(2))
        .lastInsertRowid
    )
    const o2 = Number(
      insertOrder.run('ORD-2026-002', c2, 'dtf', 'confirmed', toMoneyInt(22500), toMoneyInt(14100), isoDate(5))
        .lastInsertRowid
    )
    const o3 = Number(
      insertOrder.run('ORD-2026-003', c3, 'sewing_own', 'completed', toMoneyInt(67000), toMoneyInt(45500), isoDate(12))
        .lastInsertRowid
    )
    const o4 = Number(
      insertOrder.run('ORD-2026-004', c1, 'sewing_cmt', 'delivered', toMoneyInt(31000), toMoneyInt(19800), isoDate(35))
        .lastInsertRowid
    )
    insertOrder.run('ORD-2026-005', c2, 'silk_screen', 'draft', toMoneyInt(15400), toMoneyInt(9900), isoDate(1))

    const insertInvoice = sqlite.prepare(
      `INSERT INTO invoices (invoice_number, order_id, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    insertInvoice.run('INV-2026-001', o1, c1, 'issued', toMoneyInt(48000), toMoneyInt(20000), isoDate(2), isoDate(-15))
    insertInvoice.run('INV-2026-002', o2, c2, 'issued', toMoneyInt(22500), toMoneyInt(3600), isoDate(5), isoDate(-10))
    insertInvoice.run('INV-2026-003', o3, c3, 'issued', toMoneyInt(67000), toMoneyInt(57500), isoDate(12), isoDate(-5))
    insertInvoice.run('INV-2026-004', o4, c1, 'issued', toMoneyInt(31000), toMoneyInt(16500), isoDate(35), isoDate(5))

    const insertMove = sqlite.prepare(
      `INSERT INTO stock_movements (item_id, order_id, movement_type, qty_int, unit_cost_int, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    )
    insertMove.run(i1, o3, 'out', toQtyInt(95), toMoneyInt(245), isoDate(12))
    insertMove.run(i2, o1, 'out', toQtyInt(12), toMoneyInt(380), isoDate(2))
    insertMove.run(i3, o2, 'out', toQtyInt(80), toMoneyInt(32), isoDate(5))
    insertMove.run(i4, o4, 'out', toQtyInt(22), toMoneyInt(28), isoDate(35))

    const insertProd = sqlite.prepare(
      `INSERT INTO production_logs (order_id, worker_name, department, pieces_completed, hours_worked_int, piece_rate_int, work_date) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    insertProd.run(o1, 'أحمد حسن', 'silk_screen', 650, toQtyInt(16), toMoneyInt(4.5), isoDate(2))
    insertProd.run(o2, 'محمود علي', 'dtf', 420, toQtyInt(10), toMoneyInt(5.0), isoDate(5))
    insertProd.run(o3, 'فاطمة السيد', 'sewing_own', 800, toQtyInt(24), toMoneyInt(12.0), isoDate(12))
    insertProd.run(o4, 'سارة إبراهيم', 'sewing_cmt', 540, toQtyInt(18), toMoneyInt(9.5), isoDate(35))

    // 5. Chart of Accounts
    const insertAccount = sqlite.prepare(
      `INSERT OR IGNORE INTO accounts (code, name, account_type, balance_int) VALUES (?, ?, ?, ?)`
    )
    // أرصدة افتتاحية متوازنة مع دليل حسابات قابل للتوسع.
    const chartOfAccounts: Array<[string, string, string, number]> = [
      ['1100', 'الخزينة النقدية', 'asset', toMoneyInt(97600)],
      ['1110', 'الحسابات البنكية', 'asset', 0],
      ['1200', 'ذمم العملاء', 'asset', toMoneyInt(70900)],
      ['1300', 'المخزون والخامات', 'asset', 0],
      ['2100', 'ذمم الموردين', 'liability', 0],
      ['2200', 'رواتب وأجور مستحقة', 'liability', 0],
      ['2300', 'ضريبة القيمة المضافة المستحقة', 'liability', 0],
      ['3100', 'رأس المال وحقوق الملكية', 'equity', 0],
      ['4100', 'إيرادات المبيعات', 'revenue', toMoneyInt(168500)],
      ['4200', 'إيرادات أخرى', 'revenue', 0],
      ['5100', 'تكلفة المبيعات والإنتاج', 'expense', 0],
      ['5210', 'مصروف الإيجار', 'expense', 0],
      ['5220', 'مصروف الكهرباء والمرافق', 'expense', 0],
      ['5230', 'مصروف الصيانة', 'expense', 0],
      ['5240', 'مصروف النقل والشحن', 'expense', 0],
      ['5250', 'مصروف المستلزمات', 'expense', 0],
      ['5260', 'مصروفات تشغيلية متنوعة', 'expense', 0],
      ['5300', 'مصروف الرواتب والأجور', 'expense', 0]
    ]
    for (const [code, name, accountType, balanceInt] of chartOfAccounts) {
      insertAccount.run(code, name, accountType, balanceInt)
    }

    // 6. Sample Employees
    const insertEmp = sqlite.prepare(
      `INSERT OR IGNORE INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    insertEmp.run('EMP-001', 'أحمد حسن', 'silk_screen', 'monthly', toMoneyInt(6500), nowIso)
    insertEmp.run('EMP-002', 'فاطمة السيد', 'sewing_own', 'piecework', toMoneyInt(12), nowIso)
    insertEmp.run('EMP-003', 'محمود علي', 'dtf', 'hourly', toMoneyInt(45), nowIso)
  })

  tx()
}
