import { scryptSync, randomBytes } from 'crypto'
import type Database from 'better-sqlite3'
import type { StockLocationCode } from '@shared/constants'
import { toMoneyInt, toQtyInt } from '@shared/money'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'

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
      ['license_trial_days', '30', 'يوم', '0', '365'],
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
      ['low_stock_alert_days', '7', 'يوم', '1', '90'],
      ['payroll_absence_basis', '30', '26 | 30 | month | work', null, null],
      ['payment_terms_default', '30/40/30', 'نسب الدفع المرحلية', null, null],
      ['quality_clause_text', '', 'شرط فحص الجودة', null, null],
      ['cogs_mode', 'hybrid', 'estimated | actual | hybrid', null, null],
      ['size_drop_table', 'S:6.5,M:7.5,L:8.5,XL:9.5,2XL:10.5', 'سقوط الطباعة (سم)', null, null],
      ['oven_criteria_json', '', 'معايير الفرن (JSON)', null, null],
      ['document_hidden_sections', '{}', 'أقسام المستندات المخفية (JSON)', null, null],
      ['backup_secondary_folder', '', 'مسار نسخة تانية (فلاشة/هارد خارجي)', null, null],
      ['backup_encryption_enabled', '0', '1 = تشفير النسخ', null, null],
      ['backup_alert_days', '3', 'يوم', '1', '90'],
      ['session_idle_lock_minutes', '15', 'دقيقة (0 = بدون قفل)', '0', '240'],
      ['archive_after_months', '12', 'شهر', '1', '120'],
      ['integrity_check_interval_days', '7', 'يوم', '1', '90']
    ]
    for (const [k, v, u, min, max] of exampleSettings) {
      insertSetting.run(k, v, u, min, max)
    }

    // 3. حسابات البداية: كلمات السر دي منشورة في الكود وأي حد يعرفها، عشان كده كل الحسابات
    //    الخمسة عليها إجبار تغيير كلمة السر عند أول دخول (must_change_password = 1)،
    //    فكلمة السر المنشورة بتفتح تسجيل دخول واحد بس وبعدها لازم المستخدم يختار واحدة بنفسه.
    //    اخترنا ده بدل توليد باسورد عشوائي يتعرض مرة واحدة لأن البرنامج desktop ومفيش console
    //    يتعرض فيه الباسورد، وعرضه مرة واحدة محتاج شاشة/IPC، وكتابته في ملف نصي على الجهاز
    //    أضعف من إجبار التغيير لأنه بيفضل موجود على الديسك.
    const insertUser = sqlite.prepare(
      `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    insertUser.run('admin', 'مدير النظام', 'admin', hashPassword('admin123'), 1, nowIso)
    insertUser.run('manager', 'مدير المصنع', 'manager', hashPassword('manager123'), 1, nowIso)
    insertUser.run('accountant', 'المحاسب', 'accountant', hashPassword('acc123'), 1, nowIso)
    insertUser.run('storekeeper', 'أمين المخزن', 'storekeeper', hashPassword('store123'), 1, nowIso)
    insertUser.run('operator', 'مشرف التشغيل', 'operator', hashPassword('op123'), 1, nowIso)
    const adminUserId = Number(
      (sqlite.prepare(`SELECT id FROM users WHERE username = 'admin' LIMIT 1`).get() as { id: number })
        .id
    )

    // 4. Chart of Accounts — قبل أي حركة مخزون، لأن قيود التوريد والصرف بتفتح الحسابات
    //    وبتضيف على أرصدتها، فلو الحسابات اتزرعت بعد الحركات كانت الأرصدة الافتتاحية هتضيع.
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
      ['3100', 'رأس المال وحقوق الملكية', 'equity', toMoneyInt(168500)],
      ['4100', 'إيرادات المبيعات', 'revenue', 0],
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

    // 4-ب. الأرصدة الافتتاحية بتتسجل كقيد افتتاحي حقيقي، مش رقم معلّق في جدول الحسابات.
    // من غير كده فحص سلامة الحسابات بيقارن الرصيد المخزّن بمجموع القيود ويلاقي فرق
    // على قاعدة جديدة تمامًا، والميزانية مش بتتزن (أصول من غير رأس مال مقابل).
    const openingEntryCount = (
      sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_entries WHERE reference_type = 'opening_balance'`).get() as { cnt: number }
    ).cnt
    if (openingEntryCount === 0) {
      const accountId = (code: string) =>
        (sqlite.prepare(`SELECT id FROM accounts WHERE code = ?`).get(code) as { id: number }).id
      const openingDate = '2025-12-31'
      const entryInfo = sqlite
        .prepare(
          `INSERT INTO journal_entries (entry_number, description, reference_type, reference_id, posted, created_at)
           VALUES (?, ?, 'opening_balance', '0', 1, ?)`
        )
        .run(`OPEN-${openingDate}`, 'أرصدة افتتاحية', `${openingDate}T00:00:00.000Z`)
      const entryId = Number(entryInfo.lastInsertRowid)
      const insertLine = sqlite.prepare(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit_int, credit_int) VALUES (?, ?, ?, ?)`
      )
      for (const [code, , , balanceInt] of chartOfAccounts) {
        if (balanceInt <= 0) continue
        const isDebitSide = code === '1100' || code === '1200' || code === '1300'
        insertLine.run(entryId, accountId(code), isDebitSide ? balanceInt : 0, isDebitSide ? 0 : balanceInt)
      }
    }

    // 5. Sample operational records for Dashboard & Reports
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

    // الأصناف بتتزرع بكمية صفر، والرصيد الافتتاحي بيتسجل بعدين كحركة توريد حقيقية،
    // عشان stock_balances وitems.current_qty_int يفضلوا متطابقين مع stock_movements.
    const insertItem = sqlite.prepare(
      `INSERT INTO items (sku, name, unit, current_qty_int, min_qty_int, avg_cost_int, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)`
    )
    const i1 = Number(
      insertItem.run('FAB-001', 'قماش سنجل ليكرا قطن', 'كجم', toQtyInt(120), toMoneyInt(245), nowIso)
        .lastInsertRowid
    )
    const i2 = Number(
      insertItem.run('INK-002', 'حبر بلاستيزول أبيض', 'كجم', toQtyInt(20), toMoneyInt(380), nowIso)
        .lastInsertRowid
    )
    const i3 = Number(
      insertItem.run('DTF-003', 'فيلم DTF رول 60 سم', 'متر', toQtyInt(100), toMoneyInt(32), nowIso)
        .lastInsertRowid
    )
    const i4 = Number(
      insertItem.run('THR-004', 'خيط أوفر 40/2 أسود', 'بكرة', toQtyInt(30), toMoneyInt(28), nowIso)
        .lastInsertRowid
    )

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

    // أوامر الإنتاج الحديثة (production_orders): نفس أوامر البذرة عشان شاشة أوامر الإنتاج
    // وصرف الخامات المباشر يبقوا مربوطين بأمر حقيقي بدل ما يكونوا فاضيين.
    const insertProdOrder = sqlite.prepare(
      `INSERT INTO production_orders (
         order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const p1 = Number(
      insertProdOrder.run('PO-2026-0001', c1, 'silk_screen', 'in_progress', isoDate(3), isoDate(-10), 1200, toMoneyInt(31200), toMoneyInt(29800), toMoneyInt(48000), toMoneyInt(16800), 350000, isoDate(2)).lastInsertRowid
    )
    const p2 = Number(
      insertProdOrder.run('PO-2026-0002', c2, 'dtf', 'in_progress', isoDate(6), isoDate(-8), 900, toMoneyInt(14100), toMoneyInt(13600), toMoneyInt(22500), toMoneyInt(8400), 373300, isoDate(5)).lastInsertRowid
    )
    const p3 = Number(
      insertProdOrder.run('PO-2026-0003', c3, 'sewing_own', 'completed', isoDate(13), isoDate(-4), 600, toMoneyInt(45500), toMoneyInt(44100), toMoneyInt(67000), toMoneyInt(21500), 320900, isoDate(12)).lastInsertRowid
    )
    const p4 = Number(
      insertProdOrder.run('PO-2026-0004', c1, 'sewing_cmt', 'delivered', isoDate(36), isoDate(6), 350, toMoneyInt(19800), toMoneyInt(19200), toMoneyInt(31000), toMoneyInt(11200), 361300, isoDate(35)).lastInsertRowid
    )
    insertProdOrder.run('PO-2026-0005', c2, 'silk_screen', 'new', isoDate(1), isoDate(-14), 400, toMoneyInt(9900), 0, toMoneyInt(15400), toMoneyInt(5500), 357100, isoDate(1))

    const orderByDepartment: Record<string, number> = {
      SILKSCREEN: p1,
      DTF: p2,
      SEWING: p3
    }

    const insertInvoice = sqlite.prepare(
      `INSERT INTO invoices (invoice_number, order_id, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    // الفواتير الأربعة بتترحّل قيد محاسبي زي أي فاتورة بتتعمل من الشاشة.
    // قبل كده كانت بتتحفظ في invoices بس، فتقارير الأستاذ (نظرة مالية) كانت
    // بتشوف إيراد ٠ والفاتورة موجودة — فرق ١٦٨٥٠٠ ج مش مفسّر.
    const seedInvoices: Array<{ number: string; orderId: number; customerId: number; total: number; paid: number; issued: string; due: string }> = [
      { number: 'INV-2026-0001', orderId: o1, customerId: c1, total: 48000, paid: 20000, issued: isoDate(2), due: isoDate(-15) },
      { number: 'INV-2026-0002', orderId: o2, customerId: c2, total: 22500, paid: 3600, issued: isoDate(5), due: isoDate(-10) },
      { number: 'INV-2026-0003', orderId: o3, customerId: c3, total: 67000, paid: 57500, issued: isoDate(12), due: isoDate(-5) },
      { number: 'INV-2026-0004', orderId: o4, customerId: c1, total: 31000, paid: 16500, issued: isoDate(35), due: isoDate(5) }
    ]
    for (const inv of seedInvoices) {
      const info = insertInvoice.run(
        inv.number,
        inv.orderId,
        inv.customerId,
        'issued',
        toMoneyInt(inv.total),
        toMoneyInt(inv.paid),
        inv.issued,
        inv.due
      )
      const invoiceId = Number(info.lastInsertRowid)
      const totalInt = toMoneyInt(inv.total)
      // ذمم العميل في السجل الفرعي لازم تتحرك مع حساب المراقبة، وإلا فحص السلامة
      // بيرصد عدم تطابق (AR_SUBLEDGER_MISMATCH).
      sqlite.prepare(`UPDATE customers SET balance_int = balance_int + ? WHERE id = ?`).run(totalInt, inv.customerId)
      postSystemJournalEntry(sqlite, {
        journalType: 'system',
        entryDate: inv.issued,
        description: `إصدار فاتورة مبيعات رقم ${inv.number}`,
        referenceType: 'invoice',
        referenceId: String(invoiceId),
        lines: [
          { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: totalInt, creditInt: 0 },
          { accountCode: getMappedAccountCode(sqlite, 'sales_revenue'), debitInt: 0, creditInt: totalInt }
        ]
      })
    }

    // 6. حركات المخزون: كلها بتتولد عبر executeInventoryOperation (توريد افتتاحي ← تحويل
    //    للمخزن الفرعي ← صرف لأمر إنتاج) عشان تمر على فحص الرصيد وتحدّث stock_balances
    //    وitems.current_qty_int في نفس الترانزاكشن. ممنوع الكتابة المباشرة في stock_movements
    //    أو stock_balances، لأن ده اللي كان بيخلي البذرة تصرف 95 كجم قماش من رصيد افتتاحي 85 كجم.
    interface SeedStockLine {
      itemId: number
      unitCost: number
      /** رصيد افتتاحي في المخزن الرئيسي، لازم يكون أكبر من أو يساوي الكمية المصروفة */
      openingQty: number
      issueQty: number
      departmentCode: StockLocationCode
      receivedOn: string
      transferredOn: string
      issuedOn: string
      deliveryNoteNo: string
    }

    const stockLines: SeedStockLine[] = [
      {
        itemId: i1,
        unitCost: 245,
        openingQty: 150,
        issueQty: 95,
        departmentCode: 'SEWING',
        receivedOn: isoDate(45),
        transferredOn: isoDate(13),
        issuedOn: isoDate(12),
        deliveryNoteNo: 'GRN-2026-001'
      },
      {
        itemId: i2,
        unitCost: 380,
        openingQty: 30,
        issueQty: 12,
        departmentCode: 'SILKSCREEN',
        receivedOn: isoDate(45),
        transferredOn: isoDate(3),
        issuedOn: isoDate(2),
        deliveryNoteNo: 'GRN-2026-002'
      },
      {
        itemId: i3,
        unitCost: 32,
        openingQty: 300,
        issueQty: 80,
        departmentCode: 'DTF',
        receivedOn: isoDate(45),
        transferredOn: isoDate(6),
        issuedOn: isoDate(5),
        deliveryNoteNo: 'GRN-2026-003'
      },
      {
        itemId: i4,
        unitCost: 28,
        openingQty: 40,
        issueQty: 22,
        departmentCode: 'SEWING',
        receivedOn: isoDate(45),
        transferredOn: isoDate(36),
        issuedOn: isoDate(35),
        deliveryNoteNo: 'GRN-2026-004'
      }
    ]

    // الموردون: التوريد الافتتاحي بيتسجل على حساب الموردين (credit)، فلازم يكون
    // فيه سجل مورد بنفس الرصيد، وإلا مطابقة ذمم الموردين مع حساب المراقبة هتفشل
    // من أول تشغيل على قاعدة جديدة.
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO suppliers (code, name, phone, balance_int, created_at)
         VALUES ('SUP-OPEN', 'مورد أرصدة افتتاحية', '', 0, ?)`
      )
      .run(nowIso)

    for (const line of stockLines) {
      // الرصيد الافتتاحي بيدخل كتوريد حقيقي: بيعمل stock_balances وبيعيد حساب متوسط التكلفة.
      executeInventoryOperation(sqlite, adminUserId, 'admin', {
        operation: 'purchase_receipt',
        itemId: line.itemId,
        locationCode: 'MAIN',
        ownerType: 'own',
        qty: line.openingQty,
        unitCost: line.unitCost,
        deliveryNoteNo: line.deliveryNoteNo,
        reason: 'رصيد افتتاحي',
        colorLot: '',
        paymentMethod: 'credit',
        date: line.receivedOn
      })

      // تحويل الكمية المصروفة لمخزن القسم (الصرف المباشر من المخزن الرئيسي ممنوع).
      executeInventoryOperation(sqlite, adminUserId, 'admin', {
        operation: 'transfer',
        itemId: line.itemId,
        locationCode: 'MAIN',
        toLocationCode: line.departmentCode,
        ownerType: 'own',
        qty: line.issueQty,
        unitCost: line.unitCost,
        deliveryNoteNo: '',
        reason: 'تحويل خامات لمخزن القسم',
        colorLot: '',
        paymentMethod: 'credit',
        date: line.transferredOn
      })

      // صرف الخامات لأمر الإنتاج من مخزن القسم — بيفحص الرصيد ويرحّل على حساب الإنتاج تحت التشغيل.
      executeInventoryOperation(sqlite, adminUserId, 'admin', {
        operation: 'issue_to_order',
        itemId: line.itemId,
        locationCode: line.departmentCode,
        ownerType: 'own',
        productionOrderId: orderByDepartment[line.departmentCode] ?? p4,
        qty: line.issueQty,
        unitCost: line.unitCost,
        deliveryNoteNo: '',
        reason: 'صرف خامات لأمر إنتاج',
        colorLot: '',
        paymentMethod: 'credit',
        date: line.issuedOn
      })
    }

    // رصيد المورد الافتتاحي = رصيد حساب الموردين بعد التوريد الافتتاحي
    sqlite
      .prepare(
        `UPDATE suppliers SET balance_int = (SELECT COALESCE(balance_int, 0) FROM accounts WHERE code = '2100')
         WHERE code = 'SUP-OPEN'`
      )
      .run()

    const insertProd = sqlite.prepare(
      `INSERT INTO production_logs (order_id, worker_name, department, pieces_completed, hours_worked_int, piece_rate_int, work_date) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    insertProd.run(o1, 'أحمد حسن', 'silk_screen', 650, toQtyInt(16), toMoneyInt(4.5), isoDate(2))
    insertProd.run(o2, 'محمود علي', 'dtf', 420, toQtyInt(10), toMoneyInt(5.0), isoDate(5))
    insertProd.run(o3, 'فاطمة السيد', 'sewing_own', 800, toQtyInt(24), toMoneyInt(12.0), isoDate(12))
    insertProd.run(o4, 'سارة إبراهيم', 'sewing_cmt', 540, toQtyInt(18), toMoneyInt(9.5), isoDate(35))

    // 7. Sample Employees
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
