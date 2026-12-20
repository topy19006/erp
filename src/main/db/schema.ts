import {
  sqliteTable,
  integer,
  text,
  index,
  uniqueIndex,
  primaryKey
} from 'drizzle-orm/sqlite-core'

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  unit: text('unit').notNull().default(''),
  min: text('min'),
  max: text('max'),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(true)
})

export const roles = sqliteTable('roles', {
  name: text('name').primaryKey(),
  labelAr: text('label_ar').notNull(),
  canViewCost: integer('can_view_cost', { mode: 'boolean' }).notNull().default(false)
})

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  fullName: text('full_name').notNull(),
  role: text('role')
    .notNull()
    .references(() => roles.name),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: integer('must_change_password', { mode: 'boolean' })
    .notNull()
    .default(false),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: text('locked_until'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull()
})

export const backupLog = sqliteTable(
  'backup_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    filePath: text('file_path').notNull(),
    triggerType: text('trigger_type').notNull(), // manual | daily | shutdown | pre_migration | pre_restore
    integrityOk: integer('integrity_ok', { mode: 'boolean' }).notNull().default(true),
    sizeBytes: integer('size_bytes').notNull().default(0),
    createdAt: text('created_at').notNull(),
    encrypted: integer('encrypted', { mode: 'boolean' }).notNull().default(false),
    secondaryPath: text('secondary_path'),
    secondaryOk: integer('secondary_ok', { mode: 'boolean' })
  },
  (table) => ({
    createdAtIdx: index('idx_backup_log_created_at').on(table.createdAt)
  })
)

export const customers = sqliteTable(
  'customers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    phone: text('phone').notNull().default(''),
    balanceInt: integer('balance_int').notNull().default(0),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    deletedAtIdx: index('idx_customers_deleted_at').on(table.deletedAt)
  })
)

export const suppliers = sqliteTable(
  'suppliers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    phone: text('phone').notNull().default(''),
    balanceInt: integer('balance_int').notNull().default(0),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    deletedAtIdx: index('idx_suppliers_deleted_at').on(table.deletedAt)
  })
)

export const items = sqliteTable(
  'items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sku: text('sku').notNull().unique(),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    category: text('category').notNull().default('general'),
    trackedByRoll: integer('tracked_by_roll', { mode: 'boolean' }).notNull().default(false),
    currentQtyInt: integer('current_qty_int').notNull().default(0),
    minQtyInt: integer('min_qty_int').notNull().default(0),
    avgCostInt: integer('avg_cost_int').notNull().default(0),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    lowStockIdx: index('idx_items_low_stock').on(
      table.deletedAt,
      table.currentQtyInt,
      table.minQtyInt
    )
  })
)

export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderNumber: text('order_number').notNull().unique(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    department: text('department').notNull(),
    status: text('status').notNull(),
    totalAmountInt: integer('total_amount_int').notNull().default(0),
    totalCostInt: integer('total_cost_int').notNull().default(0),
    createdAt: text('created_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => ({
    customerIdIdx: index('idx_orders_customer_id').on(table.customerId),
    statusIdx: index('idx_orders_status').on(table.status),
    departmentIdx: index('idx_orders_department').on(table.department),
    createdAtIdx: index('idx_orders_created_at').on(table.createdAt)
  })
)

export const invoices = sqliteTable(
  'invoices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    invoiceNumber: text('invoice_number').notNull().unique(),
    orderId: integer('order_id').references(() => orders.id),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    status: text('status').notNull(),
    totalAmountInt: integer('total_amount_int').notNull().default(0),
    paidAmountInt: integer('paid_amount_int').notNull().default(0),
    // خصم/إضافة على مستوى الفاتورة فوق خصم السطور: الخصم يوزّع نسبياً على البنود،
    // والإضافة (شحن/خدمات) تدخل الوعاء الضريبي وتتحسب إيراداً مستقلاً.
    discountKind: text('discount_kind').notNull().default('none'), // none | percent | amount
    discountValueInt: integer('discount_value_int').notNull().default(0),
    discountAmountInt: integer('discount_amount_int').notNull().default(0),
    additionAmountInt: integer('addition_amount_int').notNull().default(0),
    additionNote: text('addition_note').notNull().default(''),
    issuedAt: text('issued_at').notNull(),
    dueDate: text('due_date').notNull()
  },
  (table) => ({
    orderIdIdx: index('idx_invoices_order_id').on(table.orderId),
    customerIdIdx: index('idx_invoices_customer_id').on(table.customerId),
    statusIssuedIdx: index('idx_invoices_status_issued').on(table.status, table.issuedAt)
  })
)

export const stockLocations = sqliteTable('stock_locations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(), // MAIN | SEWING | SILKSCREEN | DTF
  nameAr: text('name_ar').notNull(),
  department: text('department'), // null for MAIN, or sewing | silk_screen | dtf
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull()
})

export const stockBalances = sqliteTable(
  'stock_balances',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id),
    locationId: integer('location_id')
      .notNull()
      .references(() => stockLocations.id),
    ownerType: text('owner_type').notNull().default('own'), // own | customer
    ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
    qtyInt: integer('qty_int').notNull().default(0),
    updatedAt: text('updated_at').notNull()
  },
  (table) => ({
    itemLocIdx: index('idx_stock_balances_item_loc').on(table.itemId, table.locationId),
    ownerCustIdx: index('idx_stock_balances_owner_cust').on(table.ownerType, table.ownerCustomerId)
  })
)

export const fabricRolls = sqliteTable(
  'fabric_rolls',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    rollNo: text('roll_no').notNull().unique(),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id),
    locationId: integer('location_id')
      .notNull()
      .references(() => stockLocations.id),
    ownerType: text('owner_type').notNull().default('own'), // own | customer
    ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
    initialQtyInt: integer('initial_qty_int').notNull(),
    qtyInt: integer('qty_int').notNull(),
    weightKgInt: integer('weight_kg_int'),
    colorLot: text('color_lot').notNull().default(''),
    status: text('status').notNull().default('in_stock'), // in_stock | partially_used | finished
    receivedAt: text('received_at').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    itemLocIdx: index('idx_fabric_rolls_item_loc').on(table.itemId, table.locationId),
    ownerIdx: index('idx_fabric_rolls_owner').on(table.ownerType, table.ownerCustomerId)
  })
)

/** طبقات تكلفة FIFO: كل استلام بيفضل له صف بالكمية المتبقية وسعر وحدته. */
export const invCostLayers = sqliteTable(
  'inv_cost_layers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id),
    sourceType: text('source_type').notNull().default('purchase_receipt'),
    sourceMovementId: integer('source_movement_id'),
    qtyInInt: integer('qty_in_int').notNull(),
    qtyRemainingInt: integer('qty_remaining_int').notNull(),
    unitCostInt: integer('unit_cost_int').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    itemIdx: index('idx_inv_cost_layers_item').on(table.itemId, table.createdAt, table.id),
    openIdx: index('idx_inv_cost_layers_open').on(table.itemId, table.qtyRemainingInt)
  })
)

export const stockMovements = sqliteTable(
  'stock_movements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id),
    orderId: integer('order_id').references(() => orders.id),
    productionOrderId: integer('production_order_id'),
    locationId: integer('location_id').references(() => stockLocations.id),
    toLocationId: integer('to_location_id').references(() => stockLocations.id),
    ownerType: text('owner_type').notNull().default('own'),
    ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
    rollId: integer('roll_id').references(() => fabricRolls.id),
    movementType: text('movement_type').notNull(),
    qtyInt: integer('qty_int').notNull(),
    unitCostInt: integer('unit_cost_int').notNull(),
    deliveryNoteNo: text('delivery_note_no').notNull().default(''),
    reason: text('reason').notNull().default(''),
    department: text('department'),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    itemIdIdx: index('idx_stock_movements_item_id').on(table.itemId),
    orderIdIdx: index('idx_stock_movements_order_id').on(table.orderId),
    typeDateIdx: index('idx_stock_movements_type_date').on(table.movementType, table.createdAt),
    createdAtIdx: index('idx_stock_movements_created_at').on(table.createdAt)
  })
)

export const productionLogs = sqliteTable(
  'production_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    workerName: text('worker_name').notNull(),
    department: text('department').notNull(),
    piecesCompleted: integer('pieces_completed').notNull().default(0),
    hoursWorkedInt: integer('hours_worked_int').notNull().default(0),
    pieceRateInt: integer('piece_rate_int').notNull().default(0),
    workDate: text('work_date').notNull()
  },
  (table) => ({
    orderIdIdx: index('idx_production_logs_order_id').on(table.orderId),
    workDateIdx: index('idx_production_logs_work_date').on(table.workDate),
    deptDateIdx: index('idx_production_logs_dept_date').on(table.department, table.workDate)
  })
)

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').references(() => users.id),
    action: text('action').notNull(),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
    oldJson: text('old_json'),
    newJson: text('new_json'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    userIdIdx: index('idx_audit_log_user_id').on(table.userId),
    createdAtIdx: index('idx_audit_log_created_at').on(table.createdAt)
  })
)

export const productionOrders = sqliteTable(
  'production_orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderNumber: text('order_number').notNull().unique(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    department: text('department').notNull(),
    status: text('status').notNull(), // new | in_progress | completed | delivered | cancelled
    startDate: text('start_date').notNull(),
    dueDate: text('due_date').notNull(),
    qty: integer('qty').notNull(),
    estimatedCostInt: integer('estimated_cost_int').notNull().default(0),
    actualCostInt: integer('actual_cost_int').notNull().default(0),
    sellingPriceInt: integer('selling_price_int').notNull().default(0),
    profitInt: integer('profit_int').notNull().default(0),
    profitMarginPctInt: integer('profit_margin_pct_int').notNull().default(0), // x10000
    deletedAt: text('deleted_at'),
    varianceInt: integer('variance_int').notNull().default(0),
    variancePctInt: integer('variance_pct_int').notNull().default(0),
    closedAt: text('closed_at'),
    closedByUserId: integer('closed_by_user_id').references(() => users.id),
    /** تاريخ الأرشفة: الأمر بيخرج من قوائم الشغل اليومية ويفضل في التقارير. */
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    customerIdx: index('idx_prod_orders_customer').on(table.customerId),
    deptStatusIdx: index('idx_prod_orders_dept_status').on(table.department, table.status),
    createdAtIdx: index('idx_prod_orders_created_at').on(table.createdAt)
  })
)

export const orderCostLines = sqliteTable(
  'order_cost_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    category: text('category').notNull(),
    description: text('description').notNull(),
    source: text('source').notNull().default('own'), // own | customer
    itemId: integer('item_id').references(() => items.id),
    qtyInt: integer('qty_int').notNull().default(0),
    estimatedInt: integer('estimated_int').notNull().default(0),
    actualInt: integer('actual_int').notNull().default(0)
  },
  (table) => ({
    orderIdx: index('idx_order_cost_lines_order').on(table.productionOrderId)
  })
)

export const sewingOrderDetails = sqliteTable(
  'sewing_order_details',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .unique()
      .references(() => productionOrders.id),
    mode: text('mode').notNull(), // own | cmt
    garmentModel: text('garment_model').notNull(),
    fabricMetersPerPieceInt: integer('fabric_meters_per_piece_int').notNull().default(0),
    fabricCostPerMeterInt: integer('fabric_cost_per_meter_int').notNull().default(0),
    wastePctInt: integer('waste_pct_int').notNull().default(0),
    accessoriesPerPieceInt: integer('accessories_per_piece_int').notNull().default(0),
    sewingLaborPerPieceInt: integer('sewing_labor_per_piece_int').notNull().default(0),
    overheadPerPieceInt: integer('overhead_per_piece_int').notNull().default(0)
  }
)

export const silkscreenOrderDetails = sqliteTable('silkscreen_order_details', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .unique()
    .references(() => productionOrders.id),
  designName: text('design_name').notNull(),
  colorCount: integer('color_count').notNull(),
  frameSizeFactorInt: integer('frame_size_factor_int').notNull().default(1000),
  inkPricePerKgInt: integer('ink_price_per_kg_int').notNull().default(0),
  inkGramsPerPieceInt: integer('ink_grams_per_piece_int').notNull().default(0),
  screenSetupPriceInt: integer('screen_setup_price_int').notNull().default(0),
  chemCostPerPieceInt: integer('chem_cost_per_piece_int').notNull().default(0),
  wastePctInt: integer('waste_pct_int').notNull().default(0),
  sourceType: text('source_type').notNull().default('external'), // internal_sewing | external
  sewingOrderId: integer('sewing_order_id'),
  productName: text('product_name').notNull().default(''),
  positionsText: text('positions_text').notNull().default(''),
  pressType: text('press_type').notNull().default('manual_carousel'),
  fabricType: text('fabric_type').notNull().default('cotton'),
  priority: text('priority').notNull().default('normal'), // normal | urgent | critical
  designImagePath: text('design_image_path').notNull().default(''),
  designVersion: text('design_version').notNull().default('v1'),
  customerApproved: integer('customer_approved', { mode: 'boolean' }).notNull().default(false),
  approvalLocked: integer('approval_locked', { mode: 'boolean' }).notNull().default(false),
  estimatedSnapshotJson: text('estimated_snapshot_json').notNull().default('{}'),
  hasActualData: integer('has_actual_data', { mode: 'boolean' }).notNull().default(false),
  cancelReason: text('cancel_reason').notNull().default(''),
  curingTempC: integer('curing_temp_c').notNull().default(160),
  curingTimeSec: integer('curing_time_sec').notNull().default(90),
  squeegeeNotes: text('squeegee_notes').notNull().default(''),
  customerApprovedAt: text('customer_approved_at').notNull().default(''),
  artworkFilePath: text('artwork_file_path').notNull().default(''),
  printCount: integer('print_count').notNull().default(0)
})

export const dtfOrderDetails = sqliteTable('dtf_order_details', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .unique()
    .references(() => productionOrders.id),
  jobName: text('job_name').notNull(),
  rollWidthCm: integer('roll_width_cm').notNull(),
  linearMetersInt: integer('linear_meters_int').notNull(),
  filmPricePerMeterInt: integer('film_price_per_meter_int').notNull().default(0),
  powderCostPerMeterInt: integer('powder_cost_per_meter_int').notNull().default(0),
  inkCostPerMeterInt: integer('ink_cost_per_meter_int').notNull().default(0),
  wastePctInt: integer('waste_pct_int').notNull().default(0),
  serviceType: text('service_type').notNull().default('film_only'), // film_only | pressing
  sourceType: text('source_type').notNull().default('external'), // internal_sewing | external
  sewingOrderId: integer('sewing_order_id'),
  printerId: integer('printer_id'),
  qualityMode: text('quality_mode').notNull().default('normal'),
  whiteInkMode: integer('white_ink_mode', { mode: 'boolean' }).notNull().default(true),
  priority: text('priority').notNull().default('normal'),
  shiftName: text('shift_name').notNull().default('صباحي'),
  supervisorName: text('supervisor_name').notNull().default(''),
  estimatedSnapshotJson: text('estimated_snapshot_json').notNull().default('{}'),
  hasActualData: integer('has_actual_data', { mode: 'boolean' }).notNull().default(false),
  cancelReason: text('cancel_reason').notNull().default(''),
  pressTempC: integer('press_temp_c').notNull().default(160),
  pressSeconds: integer('press_seconds').notNull().default(15),
  pressPressure: text('press_pressure').notNull().default('ضغط متوسط'),
  printCount: integer('print_count').notNull().default(0)
})

export const accounts = sqliteTable('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  accountType: text('account_type').notNull(), // asset | liability | revenue | expense
  balanceInt: integer('balance_int').notNull().default(0)
})

export const journalEntries = sqliteTable(
  'journal_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    entryNumber: text('entry_number').notNull().unique(),
    description: text('description').notNull(),
    referenceType: text('reference_type').notNull(),
    referenceId: text('reference_id').notNull(),
    posted: integer('posted', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    refIdx: index('idx_journal_ref').on(table.referenceType, table.referenceId)
  })
)

export const journalLines = sqliteTable(
  'journal_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    journalEntryId: integer('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id),
    debitInt: integer('debit_int').notNull().default(0),
    creditInt: integer('credit_int').notNull().default(0),
    department: text('department')
  },
  (table) => ({
    entryIdx: index('idx_journal_lines_entry').on(table.journalEntryId),
    accountIdx: index('idx_journal_lines_account').on(table.accountId)
  })
)

export const invoicePayments = sqliteTable(
  'invoice_payments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    invoiceId: integer('invoice_id')
      .notNull()
      .references(() => invoices.id),
    amountInt: integer('amount_int').notNull(),
    method: text('method').notNull(), // cash | bank
    paidAt: text('paid_at').notNull()
  },
  (table) => ({
    invoiceIdx: index('idx_invoice_payments_inv').on(table.invoiceId)
  })
)

/** تفاصيل الضريبة مفصولة عن الفاتورة حتى تبقى قاعدة البيانات قابلة للترقية بأمان. */
export const invoiceTaxDetails = sqliteTable('invoice_tax_details', {
  invoiceId: integer('invoice_id')
    .primaryKey()
    .references(() => invoices.id),
  subtotalAmountInt: integer('subtotal_amount_int').notNull(),
  vatAmountInt: integer('vat_amount_int').notNull().default(0),
  vatRatePctInt: integer('vat_rate_pct_int').notNull().default(0)
})

/**
 * سطور الفاتورة: نسخة ثابتة (snapshot) وقت الإصدار، مش مرجع حي للصنف.
 * السعر أو الوصف أو الكود ممكن يتغيّر بعدين، والفاتورة المطبوعة والمرسلة
 * للمصلحة لازم تفضل بنفس الأرقام اللي اتصدرت بيها.
 */
export const invoiceLines = sqliteTable(
  'invoice_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    invoiceId: integer('invoice_id')
      .notNull()
      .references(() => invoices.id),
    lineNo: integer('line_no').notNull(),
    itemId: integer('item_id').references(() => items.id),
    description: text('description').notNull(),
    /** كود الصنف وقت الإصدار (EGS/GS1 لاحقًا) — يتطبع ويتحفظ زي ما هو. */
    itemCode: text('item_code').notNull().default(''),
    unit: text('unit').notNull().default(''),
    qtyX1000: integer('qty_x1000').notNull().default(0),
    unitPriceInt: integer('unit_price_int').notNull().default(0),
    discountInt: integer('discount_int').notNull().default(0),
    netInt: integer('net_int').notNull().default(0),
    vatRatePctInt: integer('vat_rate_pct_int').notNull().default(0),
    vatInt: integer('vat_int').notNull().default(0),
    totalInt: integer('total_int').notNull().default(0),
    /** manual | derived | legacy_backfill | department */
    source: text('source').notNull().default('manual'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    invoiceIdx: index('idx_invoice_lines_invoice').on(table.invoiceId)
  })
)

/** إعدادات ربط منظومة الفاتورة الإلكترونية (ETA) — مفتاح/قيمة، والسر مشفّر. */
export const etaConfig = sqliteTable('eta_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const expenses = sqliteTable(
  'expenses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title').notNull(),
    category: text('category').notNull(),
    amountInt: integer('amount_int').notNull().default(0),
    expenseDate: text('expense_date').notNull(),
    department: text('department').notNull().default(''),
    cashBoxId: integer('cash_box_id'),
    vatTreatment: text('vat_treatment').notNull().default('exempt'), // taxable | exempt | non_deductible
    vatAmountInt: integer('vat_amount_int').notNull().default(0),
    attachmentPath: text('attachment_path').notNull().default(''),
    status: text('status').notNull().default('approved'), // approved | reversed
    journalEntryId: integer('journal_entry_id'),
    notes: text('notes').notNull().default(''),
    createdBy: integer('created_by').references(() => users.id),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    dateIdx: index('idx_expenses_date').on(table.expenseDate, table.deletedAt)
  })
)

export const expensePayments = sqliteTable('expense_payments', {
  expenseId: integer('expense_id')
    .primaryKey()
    .references(() => expenses.id),
  method: text('method').notNull().default('cash')
})

export const employees = sqliteTable(
  'employees',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull().unique(),
    fullName: text('full_name').notNull(),
    department: text('department').notNull(),
    payType: text('pay_type').notNull(), // monthly | piecework | hourly
    baseSalaryOrRateInt: integer('base_salary_or_rate_int').notNull().default(0),
    phone: text('phone').notNull().default(''),
    nationalId: text('national_id').notNull().default(''),
    hireDate: text('hire_date').notNull().default(''),
    status: text('status').notNull().default('active'), // active | on_leave | terminated
    shiftId: integer('shift_id'),
    fixedAllowanceInt: integer('fixed_allowance_int').notNull().default(0),
    annualLeaveBalance: integer('annual_leave_balance').notNull().default(21),
    notes: text('notes').notNull().default(''),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    deletedIdx: index('idx_employees_deleted').on(table.deletedAt)
  })
)

export const payrollRuns = sqliteTable(
  'payroll_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    month: text('month').notNull(), // YYYY-MM
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    baseAmountInt: integer('base_amount_int').notNull().default(0),
    pieceworkAmountInt: integer('piecework_amount_int').notNull().default(0),
    overtimeAmountInt: integer('overtime_amount_int').notNull().default(0),
    allowanceAmountInt: integer('allowance_amount_int').notNull().default(0),
    bonusAmountInt: integer('bonus_amount_int').notNull().default(0),
    loanDeductionInt: integer('loan_deduction_int').notNull().default(0),
    deductionsInt: integer('deductions_int').notNull().default(0),
    netPayInt: integer('net_pay_int').notNull().default(0),
    disbursedAmountInt: integer('disbursed_amount_int').notNull().default(0),
    disbursedAt: text('disbursed_at'),
    disbursementBoxId: integer('disbursement_box_id'),
    journalEntryId: integer('journal_entry_id'),
    status: text('status').notNull().default('posted'), // posted | disbursed | reversed
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    monthIdx: index('idx_payroll_month').on(table.month),
    empIdx: index('idx_payroll_employee').on(table.employeeId)
  })
)

export const styles = sqliteTable('styles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  sizesJson: text('sizes_json').notNull().default('["S","M","L","XL"]'),
  colorsJson: text('colors_json').notNull().default('["أبيض","أسود"]'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull()
})

export const styleVersions = sqliteTable('style_versions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  styleId: integer('style_id')
    .notNull()
    .references(() => styles.id),
  versionNo: text('version_no').notNull(),
  notes: text('notes').notNull().default(''),
  attachmentsJson: text('attachments_json').notNull().default('[]'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull()
})

export const styleBomLines = sqliteTable('style_bom_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  styleVersionId: integer('style_version_id')
    .notNull()
    .references(() => styleVersions.id),
  groupName: text('group_name').notNull(), // body | collar | sleeves | trims | packaging
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  qtyPerPieceInt: integer('qty_per_piece_int').notNull(),
  sizeVariationsJson: text('size_variations_json').notNull().default('{}'),
  wastePct: integer('waste_pct_x100').notNull().default(0),
  sourceDefault: text('source_default').notNull().default('own'), // own | customer
  sortOrder: integer('sort_order').notNull().default(0)
})

export const sewingOperations = sqliteTable('sewing_operations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  samMinutesX100: integer('sam_minutes_x100').notNull().default(100),
  skillLevel: text('skill_level').notNull().default('skilled'), // basic | skilled | master
  pieceRateInt: integer('piece_rate_int').notNull().default(0),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull()
})

export const styleRoutingSteps = sqliteTable('style_routing_steps', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  styleVersionId: integer('style_version_id')
    .notNull()
    .references(() => styleVersions.id),
  operationId: integer('operation_id')
    .notNull()
    .references(() => sewingOperations.id),
  stepOrder: integer('step_order').notNull().default(1)
})

export const orderSequences = sqliteTable('order_sequences', {
  seqKey: text('seq_key').primaryKey(), // e.g. SEW-2026
  lastNo: integer('last_no').notNull().default(0)
})

export const sewingOrderMatrix = sqliteTable('sewing_order_matrix', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  size: text('size').notNull(),
  color: text('color').notNull(),
  qty: integer('qty').notNull().default(0)
})

export const sewingOrderMaterials = sqliteTable('sewing_order_materials', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  groupName: text('group_name').notNull().default('body'),
  requiredQtyInt: integer('required_qty_int').notNull().default(0),
  wastePctX100: integer('waste_pct_x100').notNull().default(0),
  totalWithWasteInt: integer('total_with_waste_int').notNull().default(0),
  source: text('source').notNull().default('own'), // own | customer
  issuedQtyInt: integer('issued_qty_int').notNull().default(0)
})

export const sewingCuttingLogs = sqliteTable('sewing_cutting_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  cutDate: text('cut_date').notNull(),
  /** الوردية والماكينة على سطر القص. فاضية = غير مسجل. */
  shiftName: text('shift_name').notNull().default(''),
  machineName: text('machine_name').notNull().default(''),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  rollId: integer('roll_id').references(() => fabricRolls.id),
  ownerType: text('owner_type').notNull().default('own'),
  metersConsumedInt: integer('meters_consumed_int').notNull().default(0),
  endBitsWasteInt: integer('end_bits_waste_int').notNull().default(0),
  totalCutQty: integer('total_cut_qty').notNull().default(0),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const sewingCuttingDetails = sqliteTable('sewing_cutting_details', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  cuttingLogId: integer('cutting_log_id')
    .notNull()
    .references(() => sewingCuttingLogs.id),
  size: text('size').notNull(),
  color: text('color').notNull(),
  cutQty: integer('cut_qty').notNull().default(0)
})

export const sewingDefectReasons = sqliteTable('sewing_defect_reasons', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  nameAr: text('name_ar').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true)
})

export const employeeStageRates = sqliteTable(
  'employee_stage_rates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    stage: text('stage').notNull(),
    pieceRateInt: integer('piece_rate_int').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => ({
    uniq: uniqueIndex('employee_stage_rates_employee_stage').on(table.employeeId, table.stage)
  })
)

export const sewingOperationLogs = sqliteTable(
  'sewing_operation_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    workDate: text('work_date').notNull(),
    stage: text('stage').notNull(), // cutting | sewing | finishing | ironing | packing
    /** الوردية والماكينة على سطر الإنتاج. فاضية = غير مسجل. */
    shiftName: text('shift_name').notNull().default(''),
    machineName: text('machine_name').notNull().default(''),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    operationId: integer('operation_id').references(() => sewingOperations.id),
    bundleCode: text('bundle_code').notNull().default(''),
    qtyGood: integer('qty_good').notNull().default(0),
    qtyDefect: integer('qty_defect').notNull().default(0),
    qtyRework: integer('qty_rework').notNull().default(0),
    reworkTargetStage: text('rework_target_stage'),
    defectReasonId: integer('defect_reason_id').references(() => sewingDefectReasons.id),
    minutesWorked: integer('minutes_worked').notNull().default(0),
    pieceRateInt: integer('piece_rate_int').notNull().default(0),
    wageInt: integer('wage_int').notNull().default(0),
    payrollLocked: integer('payroll_locked', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    orderStageIdx: index('idx_sew_op_logs_order_stage').on(table.productionOrderId, table.stage),
    empDateIdx: index('idx_sew_op_logs_emp_date').on(table.employeeId, table.workDate)
  })
)

export const sewingPackingCartons = sqliteTable('sewing_packing_cartons', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  cartonNo: text('carton_no').notNull(),
  size: text('size').notNull(),
  color: text('color').notNull(),
  qty: integer('qty').notNull().default(0),
  netWeightKgInt: integer('net_weight_kg_int').notNull().default(0),
  createdAt: text('created_at').notNull()
})

export const sewingDeliveryNotes = sqliteTable('sewing_delivery_notes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  deliveryNumber: text('delivery_number').notNull().unique(),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  deliveredDate: text('delivered_date').notNull(),
  deliveredQty: integer('delivered_qty').notNull().default(0),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const silkInkTypes = sqliteTable('silk_ink_types', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  itemId: integer('item_id').references(() => items.id),
  fallbackPricePerKgInt: integer('fallback_price_per_kg_int').notNull().default(0),
  additivePctX100: integer('additive_pct_x100').notNull().default(0), // 500 = 5%
  defaultDefectPctX100: integer('default_defect_pct_x100').notNull().default(300),
  isSpecialInk: integer('is_special_ink', { mode: 'boolean' }).notNull().default(false),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const silkInkDeposits = sqliteTable('silk_ink_deposits', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  inkTypeId: integer('ink_type_id')
    .notNull()
    .references(() => silkInkTypes.id),
  meshCount: integer('mesh_count').notNull(), // e.g. 43, 55, 77, 90, 120
  fabricType: text('fabric_type').notNull(), // cotton | poly | blend | fleece
  gramsPerCm2X10000: integer('grams_per_cm2_x10000').notNull(), // e.g. 45 = 0.0045 g/cm2
  source: text('source').notNull().default('default'),
  calibratedAt: text('calibrated_at').notNull(),
  notes: text('notes').notNull().default(''),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const silkPressRates = sqliteTable('silk_press_rates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  pressType: text('press_type').notNull(), // manual_carousel | automatic
  name: text('name').notNull(),
  colorCount: integer('color_count').notNull(),
  piecesPerHour: integer('pieces_per_hour').notNull(),
  setupMinutesPerScreen: integer('setup_minutes_per_screen').notNull().default(15),
  machineCostPerHourInt: integer('machine_cost_per_hour_int').notNull().default(0),
  crewSize: integer('crew_size').notNull().default(2),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const silkScreens = sqliteTable('silk_screens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(), // SCR-NNNN
  meshCount: integer('mesh_count').notNull(),
  frameSize: text('frame_size').notNull(),
  linkedDesign: text('linked_design').notNull().default(''),
  useCount: integer('use_count').notNull().default(0),
  maxUses: integer('max_uses').notNull().default(50),
  status: text('status').notNull().default('active'), // active | reclaim | retired
  location: text('location').notNull().default('SILKSCREEN'),
  frameCostInt: integer('frame_cost_int').notNull().default(0),
  meshCostInt: integer('mesh_cost_int').notNull().default(0),
  emulsionCostInt: integer('emulsion_cost_int').notNull().default(0),
  filmCostInt: integer('film_cost_int').notNull().default(0),
  chemicalCostInt: integer('chemical_cost_int').notNull().default(0),
  prepMinutes: integer('prep_minutes').notNull().default(30),
  createdAt: text('created_at').notNull()
}, (table) => ({
  statusIdx: index('idx_silk_screens_status').on(table.status)
}))

export const silkColorRecipes = sqliteTable('silk_color_recipes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  notes: text('notes').notNull().default(''),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const silkColorRecipeItems = sqliteTable('silk_color_recipe_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  recipeId: integer('recipe_id')
    .notNull()
    .references(() => silkColorRecipes.id),
  inkTypeId: integer('ink_type_id')
    .notNull()
    .references(() => silkInkTypes.id),
  ratioPctX100: integer('ratio_pct_x100').notNull() // sum = 10000 (100%)
})

export const silkOrderMatrix = sqliteTable(
  'silk_order_matrix',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    size: text('size').notNull(),
    garmentColor: text('garment_color').notNull(),
    qty: integer('qty').notNull(),
    blanksSource: text('blanks_source').notNull().default('customer'), // own | customer
    blankItemId: integer('blank_item_id').references(() => items.id),
    issuedQty: integer('issued_qty').notNull().default(0),
    garmentHex: text('garment_hex').notNull().default('#111827'),
    rollBoxRef: text('roll_box_ref').notNull().default('')
  },
  (table) => ({
    orderIdx: index('idx_silk_matrix_order').on(table.productionOrderId)
  })
)

export const silkOrderPositions = sqliteTable(
  'silk_order_positions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    positionType: text('position_type').notNull().default('front'), // front | back | sleeve | pocket | hem
    widthCm: integer('width_cm').notNull().default(25),
    heightCm: integer('height_cm').notNull().default(30),
    offsetFromCollarCm: integer('offset_from_collar_cm').notNull().default(8),
    offsetFromCenterCm: integer('offset_from_center_cm').notNull().default(0),
    referencePoint: text('reference_point').notNull().default('collar'),
    perSizeOverridesJson: text('per_size_overrides_json').notNull().default('{}'),
    rotationDeg: integer('rotation_deg').notNull().default(0),
    notes: text('notes').notNull().default('')
  },
  (table) => ({
    orderIdx: index('idx_silk_positions_order').on(table.productionOrderId)
  })
)

export const silkOrderColors = sqliteTable('silk_order_colors', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  positionId: integer('position_id').references(() => silkOrderPositions.id),
  sortOrder: integer('sort_order').notNull(),
  colorName: text('color_name').notNull(),
  hexCode: text('hex_code').notNull().default('#000000'),
  pantoneCode: text('pantone_code').notNull().default(''),
  /** لون الخامة اللي اللون المطبوع بيتم عليه (فاضي = كل ألوان الخامة). */
  garmentColor: text('garment_color').notNull().default(''),
  garmentHex: text('garment_hex').notNull().default('#111827'),
  isUnderbase: integer('is_underbase', { mode: 'boolean' }).notNull().default(false),
  inkTypeId: integer('ink_type_id').references(() => silkInkTypes.id),
  recipeId: integer('recipe_id').references(() => silkColorRecipes.id),
  meshCount: integer('mesh_count').notNull().default(55),
  areaCm2: integer('area_cm2').notNull().default(300),
  coveragePct: integer('coverage_pct').notNull().default(50),
  screenId: integer('screen_id').references(() => silkScreens.id),
  screenMode: text('screen_mode').notNull().default('new'), // new | reuse
  flashAfter: integer('flash_after', { mode: 'boolean' }).notNull().default(false),
  notes: text('notes').notNull().default(''),
  plannedInkG: integer('planned_ink_g').notNull().default(0)
})

export const silkOrderNotes = sqliteTable('silk_order_notes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  noteText: text('note_text').notNull(),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const silkStageLogs = sqliteTable('silk_stage_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  workDate: text('work_date').notNull(),
  shiftName: text('shift_name').notNull().default('صباحي'),
  /** الماكينة اللي اشتغل عليها السطر (ساقية/مكبس). فاضية = غير مسجل. */
  machineName: text('machine_name').notNull().default(''),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  goodQty: integer('good_qty').notNull().default(0),
  defectQty: integer('defect_qty').notNull().default(0),
  setupMinutes: integer('setup_minutes').notNull().default(0),
  printMinutes: integer('print_minutes').notNull().default(0),
  cureMinutes: integer('cure_minutes').notNull().default(0),
  finishingMinutes: integer('finishing_minutes').notNull().default(0),
  orderColorId: integer('order_color_id').references(() => silkOrderColors.id),
  inkOutG: integer('ink_out_g').notNull().default(0),
  inkReturnedG: integer('ink_returned_g').notNull().default(0),
  spoiledOwnQty: integer('spoiled_own_qty').notNull().default(0),
  spoiledCustomerQty: integer('spoiled_customer_qty').notNull().default(0),
  defectReason: text('defect_reason').notNull().default(''),
  /** أجر القطعة المسجّل على السطر ده (حل 17) — من الإدخال، ومش بيتحسب لو صفر. */
  pieceRateInt: integer('piece_rate_int').notNull().default(0),
  createdAt: text('created_at').notNull()
})

export const silkDeliveryNotes = sqliteTable('silk_delivery_notes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  deliveryNumber: text('delivery_number').notNull().unique(),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  deliveredDate: text('delivered_date').notNull(),
  deliveredQty: integer('delivered_qty').notNull().default(0),
  receiverName: text('receiver_name').notNull().default(''),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const silkMachineStops = sqliteTable('silk_machine_stops', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id').references(() => productionOrders.id),
  machineName: text('machine_name').notNull().default(''),
  reason: text('reason').notNull().default('other'),
  startedAt: text('started_at').notNull(),
  endedAt: text('ended_at'),
  minutes: integer('minutes').notNull().default(0),
  note: text('note').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  createdAt: text('created_at').notNull()
})

/**
 * شكاوى وإعادة تشغيل السلك سكرين (حل 27). كل صف تكلفة حقيقية على أمر:
 * إما الورشة بتحملها (بتتضاف على التكلفة الفعلية) أو العميل (بتتحصّل معاه).
 */
export const silkQualityIssues = sqliteTable('silk_quality_issues', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  kind: text('kind').notNull().default('rework'), // rework | complaint
  issueDate: text('issue_date').notNull(),
  reason: text('reason').notNull().default(''),
  qty: integer('qty').notNull().default(0),
  costInt: integer('cost_int').notNull().default(0),
  chargedTo: text('charged_to').notNull().default('shop'), // shop | customer
  note: text('note').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  createdAt: text('created_at').notNull()
})

/** سجل صيانة ماكينات السلك سكرين (حل 23): الساقية والمكبس والفانوس. */
export const silkMachineMaintenance = sqliteTable('silk_machine_maintenance', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  machineType: text('machine_type').notNull().default('press'), // squeegee | press | flash_dryer | other
  machineName: text('machine_name').notNull().default(''),
  maintType: text('maint_type').notNull().default('clean'),
  maintDate: text('maint_date').notNull(),
  costInt: integer('cost_int').notNull().default(0),
  /** القطع اللي اشتغلت بين الصيانة اللي قبلها والصيانة دي. */
  piecesSinceLastInt: integer('pieces_since_last_int').notNull().default(0),
  notes: text('notes').notNull().default(''),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const silkInkBatches = sqliteTable('silk_ink_batches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  recipeId: integer('recipe_id').references(() => silkColorRecipes.id),
  inkTypeId: integer('ink_type_id').references(() => silkInkTypes.id),
  mixDate: text('mix_date').notNull(),
  batchWeightG: integer('batch_weight_g').notNull(),
  leftoverG: integer('leftover_g').notNull().default(0),
  leftoverAction: text('leftover_action').notNull().default('none'), // none | return_to_stock | scrapped
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const silkCalibrationLogs = sqliteTable('silk_calibration_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  inkTypeId: integer('ink_type_id')
    .notNull()
    .references(() => silkInkTypes.id),
  meshCount: integer('mesh_count').notNull(),
  fabricType: text('fabric_type').notNull(),
  suggestedDepositGX10000: integer('suggested_deposit_g_x10000').notNull(),
  suggestedDefectPctX100: integer('suggested_defect_pct_x100').notNull(),
  suggestedPiecesPerHour: integer('suggested_pieces_per_hour').notNull(),
  sampleSize: integer('sample_size').notNull(),
  approvedBy: integer('approved_by').references(() => users.id),
  approvedAt: text('approved_at').notNull()
})

export const dtfPrinters = sqliteTable('dtf_printers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  printableWidthCm: integer('printable_width_cm').notNull().default(60),
  speedDraftM2HrX100: integer('speed_draft_m2_hr_x100').notNull().default(1800), // 18 m2/hr
  speedNormalM2HrX100: integer('speed_normal_m2_hr_x100').notNull().default(1200), // 12 m2/hr
  speedHighM2HrX100: integer('speed_high_m2_hr_x100').notNull().default(800), // 8 m2/hr
  whiteInkMode: integer('white_ink_mode', { mode: 'boolean' }).notNull().default(true),
  electricityKwX100: integer('electricity_kw_x100').notNull().default(250), // 2.5 kW
  electricityTariffInt: integer('electricity_tariff_int').notNull().default(25000), // 2.5 EGP/kWh
  purchaseCostInt: integer('purchase_cost_int').notNull().default(0),
  lifeHours: integer('life_hours').notNull().default(10000),
  headCostInt: integer('head_cost_int').notNull().default(0),
  headLifeM2: integer('head_life_m2').notNull().default(2000),
  monthlyMaintInt: integer('monthly_maint_int').notNull().default(0),
  monthlyHours: integer('monthly_hours').notNull().default(160),
  wasteInkMlPerJob: integer('waste_ink_ml_per_job').notNull().default(5),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const dtfConsumables = sqliteTable('dtf_consumables', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  kind: text('kind').notNull(), // film | powder | cmyk_ink | white_ink | cleaning
  name: text('name').notNull(),
  itemId: integer('item_id').references(() => items.id),
  widthCm: integer('width_cm').notNull().default(60),
  rollLengthM: integer('roll_length_m').notNull().default(100),
  unitVolumeMlOrG: integer('unit_volume_ml_or_g').notNull().default(1000),
  fallbackUnitCostInt: integer('fallback_unit_cost_int').notNull().default(0),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const dtfConsumptionRates = sqliteTable('dtf_consumption_rates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  qualityMode: text('quality_mode').notNull().unique(), // draft | normal | high
  cmykMlPerM2X100: integer('cmyk_ml_per_m2_x100').notNull(),
  whiteMlPerM2X100: integer('white_ml_per_m2_x100').notNull(),
  powderGPerM2X100: integer('powder_g_per_m2_x100').notNull(),
  defaultWhiteCoveragePct: integer('default_white_coverage_pct').notNull().default(80),
  inkLossPctX100: integer('ink_loss_pct_x100').notNull().default(500),
  powderLossPctX100: integer('powder_loss_pct_x100').notNull().default(800),
  source: text('source').notNull().default('default'),
  calibratedAt: text('calibrated_at').notNull(),
  notes: text('notes').notNull().default(''),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const dtfPressProfiles = sqliteTable('dtf_press_profiles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  garmentType: text('garment_type').notNull(),
  ovenCostPerHourInt: integer('oven_cost_per_hour_int').notNull().default(0),
  pressTempC: integer('press_temp_c').notNull().default(160),
  pressSeconds: integer('press_seconds').notNull().default(15),
  pressCostPerHourInt: integer('press_cost_per_hour_int').notNull().default(0),
  piecesPerHour: integer('pieces_per_hour').notNull().default(60),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const dtfOrderDesigns = sqliteTable('dtf_order_designs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  designName: text('design_name').notNull(),
  imagePath: text('image_path').notNull().default(''),
  widthCm: integer('width_cm').notNull(),
  heightCm: integer('height_cm').notNull(),
  qty: integer('qty').notNull(),
  allowRotation: integer('allow_rotation', { mode: 'boolean' }).notNull().default(true),
  customerApproved: integer('customer_approved', { mode: 'boolean' }).notNull().default(false),
  notes: text('notes').notNull().default('')
})

export const dtfOrderGarments = sqliteTable('dtf_order_garments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  garmentType: text('garment_type').notNull().default('تيشيرت'),
  fabricType: text('fabric_type').notNull().default('cotton'),
  size: text('size').notNull(),
  garmentColor: text('garment_color').notNull(),
  garmentHex: text('garment_hex').notNull().default('#111827'),
  qty: integer('qty').notNull(),
  blanksSource: text('blanks_source').notNull().default('customer'), // own | customer
  blankItemId: integer('blank_item_id').references(() => items.id),
  issuedQty: integer('issued_qty').notNull().default(0)
})

export const dtfSheets = sqliteTable('dtf_sheets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sheetNumber: text('sheet_number').notNull().unique(),
  rollItemId: integer('roll_item_id').references(() => items.id),
  rollId: integer('roll_id').references(() => fabricRolls.id),
  printerId: integer('printer_id').references(() => dtfPrinters.id),
  qualityMode: text('quality_mode').notNull().default('normal'),
  rollWidthCm: integer('roll_width_cm').notNull().default(60),
  plannedLengthMInt: integer('planned_length_m_int').notNull().default(0), // x1000
  usedLengthMInt: integer('used_length_m_int').notNull().default(0),
  spoiledLengthMInt: integer('spoiled_length_m_int').notNull().default(0),
  status: text('status').notNull().default('planned'), // planned | printed | cured | cut_pressed | done
  layoutSvg: text('layout_svg').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const dtfSheetOrders = sqliteTable('dtf_sheet_orders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sheetId: integer('sheet_id')
    .notNull()
    .references(() => dtfSheets.id),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  designAreaM2X10000: integer('design_area_m2_x10000').notNull().default(0),
  shareFractionX10000: integer('share_fraction_x10000').notNull().default(10000)
})

export const dtfSheetLogs = sqliteTable('dtf_sheet_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sheetId: integer('sheet_id')
    .notNull()
    .references(() => dtfSheets.id),
  workDate: text('work_date').notNull(),
  /** الوردية على سطر التشغيل (الماكينة = طابعة الورقة). */
  shiftName: text('shift_name').notNull().default(''),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  startTime: text('start_time').notNull().default(''),
  endTime: text('end_time').notNull().default(''),
  metersPrintedInt: integer('meters_printed_int').notNull().default(0), // x1000
  metersSpoiledInt: integer('meters_spoiled_int').notNull().default(0), // x1000
  spoilReason: text('spoil_reason').notNull().default(''),
  cmykInkMl: integer('cmyk_ink_ml').notNull().default(0),
  whiteInkMl: integer('white_ink_ml').notNull().default(0),
  powderOutG: integer('powder_out_g').notNull().default(0),
  powderReturnedG: integer('powder_returned_g').notNull().default(0),
  curingMinutes: integer('curing_minutes').notNull().default(0),
  pressedGoodQty: integer('pressed_good_qty').notNull().default(0),
  pressedDefectQty: integer('pressed_defect_qty').notNull().default(0),
  spoiledOwnGarments: integer('spoiled_own_garments').notNull().default(0),
  spoiledCustGarments: integer('spoiled_cust_garments').notNull().default(0),
  createdAt: text('created_at').notNull()
})

export const dtfMaintenanceLogs = sqliteTable('dtf_maintenance_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  printerId: integer('printer_id')
    .notNull()
    .references(() => dtfPrinters.id),
  maintType: text('maint_type').notNull(), // head_clean | head_replace | white_ink_maint
  maintDate: text('maint_date').notNull(),
  costInt: integer('cost_int').notNull().default(0),
  metersSinceLastInt: integer('meters_since_last_int').notNull().default(0),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const dtfCalibrationLogs = sqliteTable('dtf_calibration_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  qualityMode: text('quality_mode').notNull(),
  suggestedCmykMlM2X100: integer('suggested_cmyk_ml_m2_x100').notNull(),
  suggestedWhiteMlM2X100: integer('suggested_white_ml_m2_x100').notNull(),
  suggestedPowderGM2X100: integer('suggested_powder_g_m2_x100').notNull(),
  suggestedSpeedM2HrX100: integer('suggested_speed_m2_hr_x100').notNull(),
  suggestedDefectPctX100: integer('suggested_defect_pct_x100').notNull(),
  sampleSize: integer('sample_size').notNull(),
  approvedBy: integer('approved_by').references(() => users.id),
  approvedAt: text('approved_at').notNull()
})

export const dtfPricingTiers = sqliteTable('dtf_pricing_tiers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tierKind: text('tier_kind').notNull(), // by_meter | by_transfer_band | by_pressed_piece
  name: text('name').notNull(),
  rollWidthCm: integer('roll_width_cm').notNull().default(60),
  minQtyOrCm2: integer('min_qty_or_cm2').notNull().default(1),
  maxQtyOrCm2: integer('max_qty_or_cm2').notNull().default(999999),
  unitPriceInt: integer('unit_price_int').notNull(), // x10000
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const dtfCustomerPricingOverrides = sqliteTable('dtf_customer_pricing_overrides', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id),
  discountPctX100: integer('discount_pct_x100').notNull().default(0), // e.g. 1000 = 10%
  customPricePerMeterInt: integer('custom_price_per_meter_int')
})

export const dtfQuotations = sqliteTable('dtf_quotations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  quoteNumber: text('quote_number').notNull().unique(), // QT-DTF-YYYY-NNNN
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id),
  quoteDate: text('quote_date').notNull(),
  validUntil: text('valid_until').notNull(),
  status: text('status').notNull().default('draft'), // draft | sent | accepted | converted
  subtotalInt: integer('subtotal_int').notNull().default(0),
  vatInt: integer('vat_int').notNull().default(0),
  totalInt: integer('total_int').notNull().default(0),
  convertedOrderId: integer('converted_order_id'),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const dtfQuotationLines = sqliteTable('dtf_quotation_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  quotationId: integer('quotation_id')
    .notNull()
    .references(() => dtfQuotations.id),
  description: text('description').notNull(),
  serviceType: text('service_type').notNull().default('film_only'),
  qty: integer('qty').notNull(),
  unitPriceInt: integer('unit_price_int').notNull(),
  lineTotalInt: integer('line_total_int').notNull(),
  frozenCostSnapshotJson: text('frozen_cost_snapshot_json').notNull(),
  inputPayloadJson: text('input_payload_json').notNull().default('{}')
})

export const lcMachines = sqliteTable('lc_machines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  machineType: text('machine_type').notNull(), // co2_laser | cutter_plotter
  name: text('name').notNull(),
  workWidthMm: integer('work_width_mm').notNull().default(1300),
  workHeightMm: integer('work_height_mm').notNull().default(900),
  laserPowerW: integer('laser_power_w').notNull().default(100),
  tubeLifeHours: integer('tube_life_hours').notNull().default(4000),
  tubeCostInt: integer('tube_cost_int').notNull().default(0),
  lensIntervalHours: integer('lens_interval_hours').notNull().default(500),
  lensCostInt: integer('lens_cost_int').notNull().default(0),
  bladeCostInt: integer('blade_cost_int').notNull().default(0),
  bladeLifeMeters: integer('blade_life_meters').notNull().default(1000),
  electricityKwX100: integer('electricity_kw_x100').notNull().default(200),
  electricityTariffInt: integer('electricity_tariff_int').notNull().default(25000),
  purchaseCostInt: integer('purchase_cost_int').notNull().default(0),
  lifeHours: integer('life_hours').notNull().default(10000),
  airAssistPerHourInt: integer('air_assist_per_hour_int').notNull().default(0),
  monthlyMaintInt: integer('monthly_maint_int').notNull().default(0),
  monthlyHours: integer('monthly_hours').notNull().default(160),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const lcMaterials = sqliteTable('lc_materials', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(), // acrylic | mdf | plywood | leather | fabric | cardboard | foam | rubber | vinyl_adhesive | htv | reflective | pvc | other
  itemId: integer('item_id').references(() => items.id),
  formatType: text('format_type').notNull().default('sheet'), // sheet | roll
  thicknessMmX10: integer('thickness_mm_x10').notNull().default(30), // 3.0 mm
  widthMm: integer('width_mm').notNull().default(1200),
  lengthMm: integer('length_mm').notNull().default(800),
  colorFinish: text('color_finish').notNull().default(''),
  fallbackUnitCostInt: integer('fallback_unit_cost_int').notNull().default(0), // per sheet or per meter
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const lcCompatibilityRules = sqliteTable('lc_compatibility_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  materialCategory: text('material_category').notNull(),
  machineType: text('machine_type').notNull(), // co2_laser | cutter_plotter
  status: text('status').notNull(), // allowed | allowed_with_warning | forbidden
  safetyNote: text('safety_note').notNull().default(''),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const lcProcessParams = sqliteTable('lc_process_params', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  machineId: integer('machine_id')
    .notNull()
    .references(() => lcMachines.id),
  materialId: integer('material_id')
    .notNull()
    .references(() => lcMaterials.id),
  operation: text('operation').notNull(), // cut | engrave | plotter_cut
  speedMmS: integer('speed_mm_s').notNull().default(20),
  powerPct: integer('power_pct').notNull().default(65),
  passes: integer('passes').notNull().default(1),
  lineIntervalMmX100: integer('line_interval_mm_x100').notNull().default(10), // 0.10 mm
  bladeForce: integer('blade_force').notNull().default(0),
  kerfMmX100: integer('kerf_mm_x100').notNull().default(20), // 0.20 mm
  pierceTimeSecX10: integer('pierce_time_sec_x10').notNull().default(5), // 0.5 sec
  source: text('source').notNull().default('default'),
  calibratedAt: text('calibrated_at').notNull(),
  notes: text('notes').notNull().default(''),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const lcRemnants = sqliteTable('lc_remnants', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  materialId: integer('material_id')
    .notNull()
    .references(() => lcMaterials.id),
  widthMm: integer('width_mm').notNull(),
  lengthMm: integer('length_mm').notNull(),
  isIrregular: integer('is_irregular', { mode: 'boolean' }).notNull().default(false),
  ownerType: text('owner_type').notNull().default('own'),
  ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
  location: text('location').notNull().default('LC'),
  isUsable: integer('is_usable', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull()
})

export const lcFinishingRates = sqliteTable('lc_finishing_rates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  stepCode: text('step_code').notNull().unique(),
  nameAr: text('name_ar').notNull(),
  basis: text('basis').notNull().default('per_piece'), // per_piece | per_m2
  minutesPerUnitX100: integer('minutes_per_unit_x100').notNull().default(50),
  consumableCostPerUnitInt: integer('consumable_cost_per_unit_int').notNull().default(0),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

// LC Part B: Orders, sheets, shopfloor, maintenance & calibration
export const lcOrderDetails = sqliteTable('lc_order_details', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .unique()
    .references(() => productionOrders.id),
  sourceType: text('source_type').notNull().default('external'), // internal | external
  sewingOrderId: integer('sewing_order_id'),
  jobName: text('job_name').notNull(),
  machineId: integer('machine_id').references(() => lcMachines.id),
  priority: text('priority').notNull().default('normal'), // normal | urgent | critical
  shiftName: text('shift_name').notNull().default('صباحي'),
  supervisorName: text('supervisor_name').notNull().default(''),
  designApproved: integer('design_approved', { mode: 'boolean' }).notNull().default(false),
  designApprovedLocked: integer('design_approved_locked', { mode: 'boolean' })
    .notNull()
    .default(false),
  materialIssued: integer('material_issued', { mode: 'boolean' }).notNull().default(false),
  cancelReason: text('cancel_reason').notNull().default(''),
  compatibilityOverrideBy: integer('compatibility_override_by').references(() => users.id),
  compatibilityOverrideReason: text('compatibility_override_reason').notNull().default(''),
  estTotalCostInt: integer('est_total_cost_int').notNull().default(0),
  estSnapshotJson: text('est_snapshot_json').notNull().default('{}'),
  approvedAt: text('approved_at'),
  approvedBy: integer('approved_by').references(() => users.id),
  printCount: integer('print_count').notNull().default(0),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const lcOrderLines = sqliteTable('lc_order_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  designName: text('design_name').notNull(),
  previewImagePath: text('preview_image_path').notNull().default(''),
  originalFilePath: text('original_file_path').notNull().default(''), // PDF/AI/DXF/SVG
  operation: text('operation').notNull().default('cut'), // cut | engrave | plotter_cut
  materialId: integer('material_id')
    .notNull()
    .references(() => lcMaterials.id),
  ownerType: text('owner_type').notNull().default('own'), // own | customer | remnant
  remnantId: integer('remnant_id').references(() => lcRemnants.id),
  widthMm: integer('width_mm').notNull(),
  heightMm: integer('height_mm').notNull(),
  qty: integer('qty').notNull().default(1),
  cutLengthMm: integer('cut_length_mm').notNull().default(0),
  engraveAreaCm2: integer('engrave_area_cm2').notNull().default(0),
  pierceCount: integer('pierce_count').notNull().default(1),
  allowRotation: integer('allow_rotation', { mode: 'boolean' }).notNull().default(true),
  finishingStepsJson: text('finishing_steps_json').notNull().default('[]'),
  garmentOwnerType: text('garment_owner_type').notNull().default('own'), // own | customer (for HTV)
  estCostInt: integer('est_cost_int').notNull().default(0),
  estMinutesX100: integer('est_minutes_x100').notNull().default(0),
  estMaterialQtyX100: integer('est_material_qty_x100').notNull().default(0),
  compatibilityStatus: text('compatibility_status').notNull().default('allowed'),
  safetyNote: text('safety_note').notNull().default(''),
  notes: text('notes').notNull().default('')
})

export const lcSheets = sqliteTable('lc_sheets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sheetNumber: text('sheet_number').notNull().unique(),
  machineId: integer('machine_id')
    .notNull()
    .references(() => lcMachines.id),
  materialId: integer('material_id')
    .notNull()
    .references(() => lcMaterials.id),
  ownerType: text('owner_type').notNull().default('own'),
  remnantId: integer('remnant_id').references(() => lcRemnants.id),
  status: text('status').notNull().default('planned'), // planned | cutting | finishing | done
  plannedQtyX100: integer('planned_qty_x100').notNull().default(0), // sheets or roll meters * 100
  issuedQtyX100: integer('issued_qty_x100').notNull().default(0),
  overIssueReason: text('over_issue_reason').notNull().default(''),
  packingEfficiencyPctX100: integer('packing_efficiency_pct_x100').notNull().default(0),
  layoutSvg: text('layout_svg').notNull().default(''),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const lcSheetShares = sqliteTable('lc_sheet_shares', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sheetId: integer('sheet_id')
    .notNull()
    .references(() => lcSheets.id),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  orderLineId: integer('order_line_id').references(() => lcOrderLines.id),
  designAreaCm2X100: integer('design_area_cm2_x100').notNull().default(0),
  areaSharePctX100: integer('area_share_pct_x100').notNull().default(0),
  allocatedCostInt: integer('allocated_cost_int').notNull().default(0)
})

export const lcShopfloorLogs = sqliteTable('lc_shopfloor_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sheetId: integer('sheet_id')
    .notNull()
    .references(() => lcSheets.id),
  productionOrderId: integer('production_order_id').references(() => productionOrders.id),
  machineId: integer('machine_id')
    .notNull()
    .references(() => lcMachines.id),
  /** الوردية على سطر التشغيل (الماكينة متسجّلة أصلاً بـ machine_id). */
  shiftName: text('shift_name').notNull().default(''),
  operatorName: text('operator_name').notNull().default(''),
  startedAt: text('started_at').notNull().default(''),
  endedAt: text('ended_at').notNull().default(''),
  actualMinutesX100: integer('actual_minutes_x100').notNull().default(0),
  finishingMinutesX100: integer('finishing_minutes_x100').notNull().default(0),
  goodPieces: integer('good_pieces').notNull().default(0),
  defectPieces: integer('defect_pieces').notNull().default(0),
  spoiledPieces: integer('spoiled_pieces').notNull().default(0),
  spoilReason: text('spoil_reason').notNull().default(''),
  usedQtyX100: integer('used_qty_x100').notNull().default(0),
  spoiledQtyX100: integer('spoiled_qty_x100').notNull().default(0),
  remnantReturnedAreaCm2X100: integer('remnant_returned_area_cm2_x100').notNull().default(0),
  remnantWidthMm: integer('remnant_width_mm').notNull().default(0),
  remnantLengthMm: integer('remnant_length_mm').notNull().default(0),
  actualSpeedMmS: integer('actual_speed_mm_s'),
  actualPowerPct: integer('actual_power_pct'),
  actualCutMetersX100: integer('actual_cut_meters_x100').notNull().default(0),
  actualCostInt: integer('actual_cost_int').notNull().default(0),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const lcMaintenanceLogs = sqliteTable('lc_maintenance_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  machineId: integer('machine_id')
    .notNull()
    .references(() => lcMachines.id),
  eventType: text('event_type').notNull(), // tube_replacement | lens_cleaning | blade_change | general
  costInt: integer('cost_int').notNull().default(0),
  hoursAtEventX100: integer('hours_at_event_x100').notNull().default(0),
  metersAtEventX100: integer('meters_at_event_x100').notNull().default(0),
  notes: text('notes').notNull().default(''),
  performedAt: text('performed_at').notNull(),
  createdBy: integer('created_by').references(() => users.id)
})

export const lcCalibrationRuns = sqliteTable('lc_calibration_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  machineId: integer('machine_id')
    .notNull()
    .references(() => lcMachines.id),
  materialId: integer('material_id')
    .notNull()
    .references(() => lcMaterials.id),
  operation: text('operation').notNull(),
  sampleSize: integer('sample_size').notNull().default(0),
  avgEstMinutesX100: integer('avg_est_minutes_x100').notNull().default(0),
  avgActualMinutesX100: integer('avg_actual_minutes_x100').notNull().default(0),
  suggestedSpeedMmS: integer('suggested_speed_mm_s').notNull().default(0),
  actualDefectRatePctX100: integer('actual_defect_rate_pct_x100').notNull().default(0),
  actualNestingEfficiencyPctX100: integer('actual_nesting_efficiency_pct_x100').notNull().default(0),
  avgFinishingMinutesX100: integer('avg_finishing_minutes_x100').notNull().default(0),
  status: text('status').notNull().default('suggested'), // suggested | approved | rejected
  approvedBy: integer('approved_by').references(() => users.id),
  approvedAt: text('approved_at'),
  createdAt: text('created_at').notNull()
})

// LC Part C: Pricing tiers, customer overrides, quotations
export const lcPricingTiers = sqliteTable('lc_pricing_tiers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  pricingBasis: text('pricing_basis').notNull(), // per_minute | per_area_cm2 | per_piece | per_cut_meter
  name: text('name').notNull(),
  minQtyOrUnits: integer('min_qty_or_units').notNull().default(1),
  maxQtyOrUnits: integer('max_qty_or_units').notNull().default(999999),
  unitPriceInt: integer('unit_price_int').notNull(),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(false)
})

export const lcCustomerPricingOverrides = sqliteTable('lc_customer_pricing_overrides', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id),
  pricingBasis: text('pricing_basis').notNull(),
  unitPriceInt: integer('unit_price_int').notNull(),
  minOrderChargeInt: integer('min_order_charge_int').notNull().default(0),
  notes: text('notes').notNull().default('')
})

export const lcQuotations = sqliteTable('lc_quotations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  quoteNumber: text('quote_number').notNull().unique(),
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id),
  status: text('status').notNull().default('draft'), // draft | sent | accepted | converted | expired
  subtotalInt: integer('subtotal_int').notNull().default(0),
  vatAmountInt: integer('vat_amount_int').notNull().default(0),
  totalInt: integer('total_int').notNull().default(0),
  validUntil: text('valid_until').notNull(),
  convertedOrderId: integer('converted_order_id'),
  notes: text('notes').notNull().default(''),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const lcQuotationLines = sqliteTable('lc_quotation_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  quotationId: integer('quotation_id')
    .notNull()
    .references(() => lcQuotations.id),
  designName: text('design_name').notNull(),
  machineId: integer('machine_id')
    .notNull()
    .references(() => lcMachines.id),
  materialId: integer('material_id')
    .notNull()
    .references(() => lcMaterials.id),
  operation: text('operation').notNull().default('cut'),
  pricingBasis: text('pricing_basis').notNull().default('per_minute'),
  widthMm: integer('width_mm').notNull(),
  heightMm: integer('height_mm').notNull(),
  qty: integer('qty').notNull(),
  cutLengthMm: integer('cut_length_mm').notNull().default(0),
  engraveAreaCm2: integer('engrave_area_cm2').notNull().default(0),
  unitPriceInt: integer('unit_price_int').notNull(),
  lineTotalInt: integer('line_total_int').notNull(),
  frozenCostSnapshotJson: text('frozen_cost_snapshot_json').notNull(),
  frozenEstimatedCostInt: integer('frozen_estimated_cost_int').notNull().default(0)
})

// CUS Part A: Unified party master, contacts, addresses, specs & price overrides
export const parties = sqliteTable('parties', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyRole: text('party_role').notNull().default('customer'), // customer | supplier | both
  code: text('code').notNull().unique(), // CUS-NNNN / SUP-NNNN
  partyType: text('party_type').notNull().default('company'), // individual | company | factory_cmt | internal_dept
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull().default(''),
  tradeName: text('trade_name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  taxRegNo: text('tax_reg_no').notNull().default(''),
  commRegNo: text('comm_reg_no').notNull().default(''),
  status: text('status').notNull().default('active'), // active | on_hold | blocked | archived
  sourceNotes: text('source_notes').notNull().default(''),
  tagsJson: text('tags_json').notNull().default('[]'),
  defaultSalesperson: text('default_salesperson').notNull().default(''),
  preferredContactMethod: text('preferred_contact_method').notNull().default('phone'),
  paymentTermsDays: integer('payment_terms_days').notNull().default(0),
  creditLimitInt: integer('credit_limit_int').notNull().default(0),
  openingBalanceInt: integer('opening_balance_int').notNull().default(0),
  openingBalanceType: text('opening_balance_type').notNull().default('debit'), // debit | credit
  openingBalanceDate: text('opening_balance_date').notNull().default(''),
  balanceInt: integer('balance_int').notNull().default(0),
  defaultPriceTier: text('default_price_tier').notNull().default('standard'),
  defaultDiscountPctX100: integer('default_discount_pct_x100').notNull().default(0),
  defaultVatTreatment: text('default_vat_treatment').notNull().default('taxable'), // taxable | exempt | zero_rated
  preferredPaymentMethod: text('preferred_payment_method').notNull().default('cash'),
  legacyCustomerId: integer('legacy_customer_id').references(() => customers.id),
  legacySupplierId: integer('legacy_supplier_id').references(() => suppliers.id),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull()
})

export const partyContacts = sqliteTable('party_contacts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyId: integer('party_id')
    .notNull()
    .references(() => parties.id),
  name: text('name').notNull(),
  role: text('role').notNull().default(''),
  phone: text('phone').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),
  email: text('email').notNull().default(''),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  notes: text('notes').notNull().default('')
})

export const partyAddresses = sqliteTable('party_addresses', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyId: integer('party_id')
    .notNull()
    .references(() => parties.id),
  addressType: text('address_type').notNull().default('delivery'), // billing | delivery | factory
  governorate: text('governorate').notNull().default(''),
  city: text('city').notNull().default(''),
  addressLine: text('address_line').notNull(),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false)
})

export const partySpecs = sqliteTable('party_specs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyId: integer('party_id')
    .notNull()
    .references(() => parties.id),
  department: text('department').notNull(), // sewing | silkscreen | dtf_lc | general
  specKey: text('spec_key').notNull(),
  specValue: text('spec_value').notNull().default('')
})

export const partyPriceOverrides = sqliteTable('party_price_overrides', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyId: integer('party_id')
    .notNull()
    .references(() => parties.id),
  department: text('department').notNull(), // sewing | silkscreen | dtf | lc
  serviceOrItemCode: text('service_or_item_code').notNull(),
  overrideMode: text('override_mode').notNull().default('fixed'), // fixed | discount_pct
  valueInt: integer('value_int').notNull().default(0), // money * 10000 or pct * 100
  validFrom: text('valid_from').notNull().default(''),
  validTo: text('valid_to').notNull().default(''),
  notes: text('notes').notNull().default('')
})

// CUS Part B: Activity logs & local documents
export const partyActivityLogs = sqliteTable('party_activity_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyId: integer('party_id')
    .notNull()
    .references(() => parties.id),
  activityType: text('activity_type').notNull(), // call | visit | complaint | note
  summary: text('summary').notNull(),
  followUpDate: text('follow_up_date').notNull().default(''),
  status: text('status').notNull().default('open'), // open | done
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const partyDocuments = sqliteTable('party_documents', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyId: integer('party_id')
    .notNull()
    .references(() => parties.id),
  title: text('title').notNull(),
  filePath: text('file_path').notNull(),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

// INV-2 Part A: Categories, units, lots, receipts, inspection, landed cost, reservations & POs
export const invCategories = sqliteTable('inv_categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  parentId: integer('parent_id'),
  createdAt: text('created_at').notNull()
})

export const invItemUnits = sqliteTable('inv_item_units', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  unitName: text('unit_name').notNull(),
  unitRole: text('unit_role').notNull().default('purchase'), // purchase | issue | both
  factorToBaseX1000: integer('factor_to_base_x1000').notNull().default(1000)
})

export const invLots = sqliteTable('inv_lots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  lotNo: text('lot_no').notNull().unique(),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  locationId: integer('location_id')
    .notNull()
    .references(() => stockLocations.id),
  ownerType: text('owner_type').notNull().default('own'),
  ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
  supplierLot: text('supplier_lot').notNull().default(''),
  receivedDate: text('received_date').notNull(),
  expiryDate: text('expiry_date'),
  qtyInt: integer('qty_int').notNull().default(0),
  createdAt: text('created_at').notNull()
})

export const invReceipts = sqliteTable('inv_receipts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  receiptNumber: text('receipt_number').notNull().unique(),
  poId: integer('po_id'),
  supplierId: integer('supplier_id').references(() => suppliers.id),
  ownerType: text('owner_type').notNull().default('own'), // own | customer
  ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
  deliveryNoteNo: text('delivery_note_no').notNull().default(''),
  status: text('status').notNull().default('draft'), // draft | inspected | posted
  landedCostMethod: text('landed_cost_method').notNull().default('value'), // value | weight | qty
  landedCostTotalInt: integer('landed_cost_total_int').notNull().default(0),
  notes: text('notes').notNull().default(''),
  postedAt: text('posted_at'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const invReceiptLines = sqliteTable('inv_receipt_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  receiptId: integer('receipt_id')
    .notNull()
    .references(() => invReceipts.id),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  unitName: text('unit_name').notNull(),
  factorToBaseX1000: integer('factor_to_base_x1000').notNull().default(1000),
  receivedQtyInt: integer('received_qty_int').notNull(), // in chosen unit * 1000
  acceptedQtyInt: integer('accepted_qty_int').notNull().default(0),
  rejectedQtyInt: integer('rejected_qty_int').notNull().default(0),
  rejectReason: text('reject_reason').notNull().default(''),
  unitPriceInt: integer('unit_price_int').notNull().default(0), // per chosen unit
  weightKgInt: integer('weight_kg_int').notNull().default(0),
  allocatedLandedCostInt: integer('allocated_landed_cost_int').notNull().default(0),
  lotNo: text('lot_no').notNull().default(''),
  supplierLot: text('supplier_lot').notNull().default(''),
  expiryDate: text('expiry_date'),
  fabricActualWidthCm: integer('fabric_actual_width_cm'),
  fabricActualLengthM: integer('fabric_actual_length_m'),
  fabricDefectsCount: integer('fabric_defects_count'),
  fabricShrinkagePctX100: integer('fabric_shrinkage_pct_x100'),
  shadeCheckPassed: integer('shade_check_passed', { mode: 'boolean' })
})

export const invSupplierReturns = sqliteTable('inv_supplier_returns', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  returnNumber: text('return_number').notNull().unique(),
  receiptId: integer('receipt_id')
    .notNull()
    .references(() => invReceipts.id),
  supplierId: integer('supplier_id').references(() => suppliers.id),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  qtyBaseInt: integer('qty_base_int').notNull(),
  reason: text('reason').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const invReservations = sqliteTable('inv_reservations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  locationId: integer('location_id')
    .notNull()
    .references(() => stockLocations.id),
  ownerType: text('owner_type').notNull().default('own'),
  ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
  reservedQtyInt: integer('reserved_qty_int').notNull(),
  status: text('status').notNull().default('active'), // active | issued | released | cancelled
  createdAt: text('created_at').notNull()
})

export const invPurchaseOrders = sqliteTable('inv_purchase_orders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  poNumber: text('po_number').notNull().unique(),
  supplierId: integer('supplier_id').references(() => suppliers.id),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  orderedQtyBaseInt: integer('ordered_qty_base_int').notNull(),
  receivedQtyBaseInt: integer('received_qty_base_int').notNull().default(0),
  status: text('status').notNull().default('open'), // open | closed | cancelled
  createdAt: text('created_at').notNull()
})

// INV-2 Part B: Bins, count sessions, offcuts
export const invBins = sqliteTable('inv_bins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  locationId: integer('location_id')
    .notNull()
    .references(() => stockLocations.id),
  binCode: text('bin_code').notNull(), // e.g. A-03-2
  description: text('description').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true)
})

export const invCountSessions = sqliteTable('inv_count_sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sessionNumber: text('session_number').notNull().unique(),
  locationId: integer('location_id')
    .notNull()
    .references(() => stockLocations.id),
  ownerType: text('owner_type').notNull().default('own'),
  binId: integer('bin_id').references(() => invBins.id),
  isBlind: integer('is_blind', { mode: 'boolean' }).notNull().default(true),
  status: text('status').notNull().default('open'), // open | approved | locked
  approvedBy: integer('approved_by').references(() => users.id),
  approvedAt: text('approved_at'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const invCountLines = sqliteTable('inv_count_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sessionId: integer('session_id')
    .notNull()
    .references(() => invCountSessions.id),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  binId: integer('bin_id').references(() => invBins.id),
  systemQtyInt: integer('system_qty_int').notNull().default(0),
  countedQtyInt: integer('counted_qty_int'),
  varianceQtyInt: integer('variance_qty_int').notNull().default(0),
  varianceReason: text('variance_reason').notNull().default('')
})

export const invOffcuts = sqliteTable('inv_offcuts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id),
  locationId: integer('location_id')
    .notNull()
    .references(() => stockLocations.id),
  ownerType: text('owner_type').notNull().default('own'),
  ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
  widthMm: integer('width_mm').notNull(),
  lengthMm: integer('length_mm').notNull(),
  isUsable: integer('is_usable', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull()
})

// ACC Part A: Account mapping, fiscal years/periods, treasury, cheques, AR/AP, accruals, WHT & fixed assets
export const accountMapping = sqliteTable('account_mapping', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  mappingKey: text('mapping_key').notNull().unique(),
  accountCode: text('account_code').notNull(),
  description: text('description').notNull().default('')
})

export const accFiscalYears = sqliteTable('acc_fiscal_years', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  yearCode: integer('year_code').notNull().unique(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  status: text('status').notNull().default('open') // open | closed | locked
})

export const accFiscalPeriods = sqliteTable('acc_fiscal_periods', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fiscalYearId: integer('fiscal_year_id')
    .notNull()
    .references(() => accFiscalYears.id),
  periodNumber: integer('period_number').notNull(), // 1..12
  nameAr: text('name_ar').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  status: text('status').notNull().default('open'), // open | closed | locked
  reopenReason: text('reopen_reason').notNull().default('')
})

export const accRecurringTemplates = sqliteTable('acc_recurring_templates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  linesJson: text('lines_json').notNull(),
  dayOfMonth: integer('day_of_month').notNull().default(1),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  lastGeneratedMonth: text('last_generated_month').notNull().default('')
})

export const accCashBoxes = sqliteTable('acc_cash_boxes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  boxType: text('box_type').notNull().default('cash'), // cash | bank
  accountCode: text('account_code').notNull(),
  balanceInt: integer('balance_int').notNull().default(0),
  custodianName: text('custodian_name').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true)
})

export const accVouchers = sqliteTable('acc_vouchers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  voucherNumber: text('voucher_number').notNull().unique(),
  voucherType: text('voucher_type').notNull(), // receipt | payment | transfer | petty_settle
  cashBoxId: integer('cash_box_id')
    .notNull()
    .references(() => accCashBoxes.id),
  toCashBoxId: integer('to_cash_box_id').references(() => accCashBoxes.id),
  partyType: text('party_type').notNull().default('none'), // customer | supplier | employee | none
  partyId: integer('party_id'),
  amountInt: integer('amount_int').notNull(),
  whtAmountInt: integer('wht_amount_int').notNull().default(0),
  whtCertNo: text('wht_cert_no').notNull().default(''),
  paymentMethod: text('payment_method').notNull().default('cash'), // cash | bank | cheque | transfer
  voucherDate: text('voucher_date').notNull(),
  notes: text('notes').notNull().default(''),
  journalEntryId: integer('journal_entry_id'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const accCheques = sqliteTable('acc_cheques', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chequeNumber: text('cheque_number').notNull(),
  direction: text('direction').notNull(), // received | issued
  bankName: text('bank_name').notNull(),
  dueDate: text('due_date').notNull(),
  drawerName: text('drawer_name').notNull().default(''),
  customerId: integer('customer_id').references(() => customers.id),
  supplierId: integer('supplier_id').references(() => suppliers.id),
  amountInt: integer('amount_int').notNull(),
  status: text('status').notNull().default('under_collection'), // under_collection | deposited | collected | bounced | endorsed | issued | cleared | returned
  bounceFeeInt: integer('bounce_fee_int').notNull().default(0),
  bankAccountCode: text('bank_account_code').notNull().default('1110'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const accSupplierBills = sqliteTable('acc_supplier_bills', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  billNumber: text('bill_number').notNull().unique(),
  supplierId: integer('supplier_id')
    .notNull()
    .references(() => suppliers.id),
  billType: text('bill_type').notNull().default('bill'), // bill | debit_note
  subtotalInt: integer('subtotal_int').notNull(),
  vatAmountInt: integer('vat_amount_int').notNull().default(0),
  vatTreatment: text('vat_treatment').notNull().default('taxable'), // taxable | exempt | zero_rated | non_deductible
  totalAmountInt: integer('total_amount_int').notNull(),
  paidAmountInt: integer('paid_amount_int').notNull().default(0),
  billDate: text('bill_date').notNull(),
  dueDate: text('due_date').notNull(),
  status: text('status').notNull().default('open'), // open | partial | paid
  createdAt: text('created_at').notNull()
})

export const accAllocations = sqliteTable('acc_allocations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  voucherId: integer('voucher_id')
    .notNull()
    .references(() => accVouchers.id),
  targetType: text('target_type').notNull(), // customer_invoice | supplier_bill
  targetId: integer('target_id').notNull(),
  amountInt: integer('amount_int').notNull(),
  createdAt: text('created_at').notNull()
})

export const accAccruals = sqliteTable('acc_accruals', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  accrualType: text('accrual_type').notNull().default('prepaid'), // prepaid | accrued
  totalAmountInt: integer('total_amount_int').notNull(),
  monthsTotal: integer('months_total').notNull(),
  monthsAmortized: integer('months_amortized').notNull().default(0),
  expenseAccountCode: text('expense_account_code').notNull().default('5260'),
  balanceAccountCode: text('balance_account_code').notNull().default('1400'),
  department: text('department').notNull().default(''),
  startDate: text('start_date').notNull()
})

export const accWhtRates = sqliteTable('acc_wht_rates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  categoryCode: text('category_code').notNull().unique(),
  categoryNameAr: text('category_name_ar').notNull(),
  ratePctX100: integer('rate_pct_x100').notNull().default(100), // 1.00%
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(true)
})

export const accFixedAssets = sqliteTable('acc_fixed_assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  assetCode: text('asset_code').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  costInt: integer('cost_int').notNull(),
  residualValueInt: integer('residual_value_int').notNull().default(0),
  usefulLifeMonths: integer('useful_life_months').notNull().default(60),
  accumDeprInt: integer('accum_depr_int').notNull().default(0),
  purchaseDate: text('purchase_date').notNull(),
  department: text('department').notNull().default(''),
  location: text('location').notNull().default(''),
  serialNo: text('serial_no').notNull().default(''),
  status: text('status').notNull().default('active'), // active | disposed
  assetAccountCode: text('asset_account_code').notNull().default('1500'),
  accumAccountCode: text('accum_account_code').notNull().default('1590'),
  deprExpenseAccountCode: text('depr_expense_account_code').notNull().default('5270')
})

// ACC Part B: Bank reconciliations & budgets
export const accBankReconciliations = sqliteTable('acc_bank_reconciliations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  bankAccountCode: text('bank_account_code').notNull().default('1110'),
  statementDate: text('statement_date').notNull(),
  statementClosingInt: integer('statement_closing_int').notNull().default(0),
  ledgerBalanceInt: integer('ledger_balance_int').notNull().default(0),
  differenceInt: integer('difference_int').notNull().default(0),
  status: text('status').notNull().default('draft'), // draft | locked
  createdBy: integer('created_by').references(() => users.id),
  createdAt: text('created_at').notNull()
})

export const accBankStatementLines = sqliteTable('acc_bank_statement_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  reconciliationId: integer('reconciliation_id')
    .notNull()
    .references(() => accBankReconciliations.id),
  txDate: text('tx_date').notNull(),
  reference: text('reference').notNull().default(''),
  description: text('description').notNull().default(''),
  amountInt: integer('amount_int').notNull(), // + deposit, - withdrawal
  matchedJournalEntryId: integer('matched_journal_entry_id'),
  isCleared: integer('is_cleared', { mode: 'boolean' }).notNull().default(false)
})

// مراكز التكلفة: التعريف هنا، والربط ببنود القيود عبر journal_lines.department
export const accCostCenters = sqliteTable('acc_cost_centers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  nameAr: text('name_ar').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const accBudgets = sqliteTable('acc_budgets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fiscalYear: integer('fiscal_year').notNull(),
  month: integer('month').notNull(),
  department: text('department').notNull().default(''),
  accountCode: text('account_code').notNull(),
  budgetAmountInt: integer('budget_amount_int').notNull().default(0)
})

export const expRecurringRules = sqliteTable('exp_recurring_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  category: text('category').notNull(),
  amountInt: integer('amount_int').notNull(),
  vatTreatment: text('vat_treatment').notNull().default('exempt'),
  department: text('department').notNull().default(''),
  paymentMethod: text('payment_method').notNull().default('cash'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  lastGeneratedMonth: text('last_generated_month').notNull().default('')
})

export const hrShifts = sqliteTable('hr_shifts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  startTime: text('start_time').notNull().default('08:00'),
  endTime: text('end_time').notNull().default('16:00'),
  graceMinutes: integer('grace_minutes').notNull().default(15),
  lateDeductionPerMinInt: integer('late_deduction_per_min_int').notNull().default(0),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false)
})

export const hrLoans = sqliteTable('hr_loans', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  amountInt: integer('amount_int').notNull(),
  installmentCount: integer('installment_count').notNull().default(1),
  installmentAmountInt: integer('installment_amount_int').notNull(),
  remainingInt: integer('remaining_int').notNull(),
  startMonth: text('start_month').notNull(), // YYYY-MM
  status: text('status').notNull().default('active'), // active | settled | cancelled
  cashBoxId: integer('cash_box_id'),
  journalEntryId: integer('journal_entry_id'),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const hrLoanInstallments = sqliteTable('hr_loan_installments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  loanId: integer('loan_id')
    .notNull()
    .references(() => hrLoans.id),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  month: text('month').notNull(), // YYYY-MM
  amountInt: integer('amount_int').notNull(),
  status: text('status').notNull().default('pending'), // pending | deducted | cancelled
  payrollRunId: integer('payroll_run_id')
})

export const hrLeaveRequests = sqliteTable('hr_leave_requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  leaveType: text('leave_type').notNull(), // annual | sick | unpaid | emergency
  fromDate: text('from_date').notNull(),
  toDate: text('to_date').notNull(),
  daysCount: integer('days_count').notNull(),
  reason: text('reason').notNull().default(''),
  status: text('status').notNull().default('pending'), // pending | approved | rejected
  approvedBy: integer('approved_by'),
  createdAt: text('created_at').notNull()
})

export const hrBonusesPenalties = sqliteTable('hr_bonuses_penalties', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  month: text('month').notNull(), // YYYY-MM
  entryType: text('entry_type').notNull(), // bonus | penalty
  amountInt: integer('amount_int').notNull(),
  reason: text('reason').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const rolePermissions = sqliteTable('role_permissions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  roleName: text('role_name').notNull(),
  moduleKey: text('module_key').notNull(),
  canView: integer('can_view', { mode: 'boolean' }).notNull().default(true),
  canCreate: integer('can_create', { mode: 'boolean' }).notNull().default(false),
  canEdit: integer('can_edit', { mode: 'boolean' }).notNull().default(false),
  canDelete: integer('can_delete', { mode: 'boolean' }).notNull().default(false),
  canApprove: integer('can_approve', { mode: 'boolean' }).notNull().default(false),
  canExport: integer('can_export', { mode: 'boolean' }).notNull().default(true)
})

export const silkOrderPayments = sqliteTable('silk_order_payments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  cashBoxId: integer('cash_box_id').notNull(),
  amountInt: integer('amount_int').notNull(),
  paymentMethod: text('payment_method').notNull().default('cash'),
  paymentDate: text('payment_date').notNull(),
  notes: text('notes').notNull().default(''),
  journalEntryId: integer('journal_entry_id'),
  createdBy: integer('created_by'),
  createdAt: text('created_at').notNull()
})

// ---------------------------------------------------------------------------
// HR attendance tables.
// These two tables were created only by the raw SQL bootstrap in client.ts, which
// kept them outside the typed schema, outside Drizzle queries and outside any
// future migration. They are defined here additively so schema.ts is the single
// source of truth for the database shape.
// The bootstrap DDL also carries UNIQUE(employee_id, month) and
// UNIQUE(employee_id, work_date) plus the indexes below; those constraints are
// left in the DDL so this addition stays additive.
// ---------------------------------------------------------------------------
export const hrAttendanceAdvances = sqliteTable(
  'hr_attendance_advances',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    month: text('month').notNull(), // YYYY-MM
    absentDays: integer('absent_days').notNull().default(0),
    advanceAmountInt: integer('advance_amount_int').notNull().default(0),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    monthIdx: index('idx_hr_adj_month').on(table.month)
  })
)

export const hrPayrollDebts = sqliteTable(
  'hr_payroll_debts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    originMonth: text('origin_month').notNull(), // YYYY-MM اللي اتولدت فيه المديونية
    amountInt: integer('amount_int').notNull(),
    status: text('status').notNull().default('pending'), // pending | settled
    settledInMonth: text('settled_in_month'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    empIdx: index('idx_hr_payroll_debts_emp').on(table.employeeId, table.status)
  })
)

export const hrEmployeeShifts = sqliteTable(
  'hr_employee_shifts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    shiftId: integer('shift_id')
      .notNull()
      .references(() => hrShifts.id),
    effectiveFrom: text('effective_from').notNull().default(''),
    effectiveTo: text('effective_to').notNull().default(''),
    weekdays: text('weekdays').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    empIdx: index('idx_hr_emp_shifts_emp').on(table.employeeId)
  })
)

export const hrHolidays = sqliteTable('hr_holidays', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  holidayDate: text('holiday_date').notNull().unique(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull()
})

export const hrLeaveLedger = sqliteTable(
  'hr_leave_ledger',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    entryType: text('entry_type').notNull(),
    entryDate: text('entry_date').notNull(),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    daysX100: integer('days_x100').notNull().default(0),
    ref: text('ref').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    empIdx: index('idx_hr_leave_ledger_emp').on(table.employeeId)
  })
)

export const hrEndOfService = sqliteTable('hr_end_of_service', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  employeeId: integer('employee_id')
    .notNull()
    .references(() => employees.id),
  lastWorkDate: text('last_work_date').notNull(),
  serviceYearsX100: integer('service_years_x100').notNull().default(0),
  wageInt: integer('wage_int').notNull().default(0),
  amountInt: integer('amount_int').notNull().default(0),
  breakdownJson: text('breakdown_json').notNull().default('[]'),
  notes: text('notes').notNull().default(''),
  createdBy: integer('created_by'),
  createdAt: text('created_at').notNull()
})

export const hrDevices = sqliteTable('hr_devices', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  kind: text('kind').notNull().default('lan'),
  ip: text('ip').notNull().default(''),
  port: integer('port').notNull().default(4370),
  commPassword: text('comm_password').notNull().default(''),
  serialNo: text('serial_no').notNull().default(''),
  model: text('model').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  lastSyncAt: text('last_sync_at'),
  lastSyncStatus: text('last_sync_status').notNull().default(''),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull()
})

export const hrDeviceUsers = sqliteTable(
  'hr_device_users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: integer('device_id')
      .notNull()
      .references(() => hrDevices.id),
    deviceUserId: text('device_user_id').notNull(),
    deviceName: text('device_name').notNull().default(''),
    employeeId: integer('employee_id').references(() => employees.id),
    lastSeenAt: text('last_seen_at').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    empIdx: index('idx_hr_device_users_emp').on(table.employeeId)
  })
)

export const hrPunches = sqliteTable(
  'hr_punches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: integer('device_id').references(() => hrDevices.id),
    deviceSerial: text('device_serial').notNull().default(''),
    deviceUserId: text('device_user_id').notNull(),
    employeeId: integer('employee_id').references(() => employees.id),
    punchAt: text('punch_at').notNull(),
    punchKind: text('punch_kind').notNull().default('unknown'),
    source: text('source').notNull().default('lan'),
    dedupeKey: text('dedupe_key').notNull().unique(),
    raw: text('raw').notNull().default(''),
    appliedAttendanceId: integer('applied_attendance_id'),
    importedAt: text('imported_at').notNull()
  },
  (table) => ({
    empDayIdx: index('idx_hr_punches_emp_day').on(table.employeeId, table.punchAt)
  })
)

export const hrDeviceSyncLog = sqliteTable('hr_device_sync_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  deviceId: integer('device_id').references(() => hrDevices.id),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
  status: text('status').notNull().default('running'),
  usersCount: integer('users_count').notNull().default(0),
  punchesNew: integer('punches_new').notNull().default(0),
  punchesDup: integer('punches_dup').notNull().default(0),
  message: text('message').notNull().default('')
})

export const hrDailyAttendance = sqliteTable(
  'hr_daily_attendance',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    workDate: text('work_date').notNull(),
    status: text('status').notNull().default('present'),
    checkIn: text('check_in').notNull().default(''),
    checkOut: text('check_out').notNull().default(''),
    lateMinutes: integer('late_minutes').notNull().default(0),
    // REAL in the bootstrap DDL; stored as a number here.
    overtimeHours: integer('overtime_hours').notNull().default(0),
    deductionAmountInt: integer('deduction_amount_int').notNull().default(0),
    appliedFromDevice: integer('applied_from_device', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    dateIdx: index('idx_hr_daily_date').on(table.workDate),
    empDateIdx: index('idx_hr_daily_emp_date').on(table.employeeId, table.workDate)
  })
)

// ---------------------------------------------------------------------------
// Document numbering + standalone credit notes (accounting batch 2).
// Created by the raw SQL bootstrap in client.ts; defined here additively so
// schema.ts stays the single source of truth for the database shape.
// ---------------------------------------------------------------------------
export const docSequences = sqliteTable(
  'doc_sequences',
  {
    docType: text('doc_type').notNull(),
    year: integer('year').notNull(),
    lastSeq: integer('last_seq').notNull().default(0)
  },
  (table) => ({
    pk: primaryKey({ columns: [table.docType, table.year] })
  })
)

export const creditNotes = sqliteTable(
  'credit_notes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    noteNumber: text('note_number').notNull().unique(),
    invoiceId: integer('invoice_id')
      .notNull()
      .references(() => invoices.id),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    issueDate: text('issue_date').notNull(),
    reason: text('reason').notNull().default(''),
    subtotalInt: integer('subtotal_int').notNull().default(0),
    vatInt: integer('vat_int').notNull().default(0),
    totalInt: integer('total_int').notNull().default(0),
    status: text('status').notNull().default('issued'),
    journalEntryId: integer('journal_entry_id'),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    invoiceIdx: index('idx_credit_notes_invoice').on(table.invoiceId),
    customerIdx: index('idx_credit_notes_customer').on(table.customerId)
  })
)

export const creditNoteLines = sqliteTable('credit_note_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creditNoteId: integer('credit_note_id')
    .notNull()
    .references(() => creditNotes.id),
  description: text('description').notNull().default(''),
  amountInt: integer('amount_int').notNull().default(0)
})

/** كتالوج الخامات وأسعارها لكل قسم (محرك التكلفة). */
export const costMaterials = sqliteTable(
  'cost_materials',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    department: text('department').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull().default(''),
    unit: text('unit').notNull(),
    unitPriceInt: integer('unit_price_int').notNull().default(0),
    supplier: text('supplier').notNull().default(''),
    note: text('note').notNull().default(''),
    isActive: integer('is_active').notNull().default(1),
    updatedAt: text('updated_at').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    deptIdx: index('idx_cost_materials_dept').on(table.department, table.isActive)
  })
)

/** وصفة الاستهلاك لكل نوع شغل: بنود الخامات + العمالة + الهالك + الثابت. */
export const costRecipes = sqliteTable(
  'cost_recipes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    department: text('department').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull().default(''),
    laborMinutesPerPieceX1000: integer('labor_minutes_per_piece_x1000').notNull().default(0),
    laborRatePerHourInt: integer('labor_rate_per_hour_int').notNull().default(0),
    wastePctX100: integer('waste_pct_x100').notNull().default(0),
    overheadPerPieceInt: integer('overhead_per_piece_int').notNull().default(0),
    overheadPerOrderInt: integer('overhead_per_order_int').notNull().default(0),
    marginPctX100: integer('margin_pct_x100').notNull().default(0),
    manualSellingPriceInt: integer('manual_selling_price_int'),
    /** مركز العمل الافتراضي للوصفة (اختياري): العمليات بتورّثه لو مش محدّد لها مركز. */
    workCenterId: integer('work_center_id').references(() => workCenters.id),
    isDefault: integer('is_default').notNull().default(0),
    isActive: integer('is_active').notNull().default(1),
    note: text('note').notNull().default(''),
    updatedAt: text('updated_at').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    deptIdx: index('idx_cost_recipes_dept').on(table.department, table.isActive)
  })
)

export const costRecipeLines = sqliteTable(
  'cost_recipe_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    recipeId: integer('recipe_id')
      .notNull()
      .references(() => costRecipes.id),
    materialId: integer('material_id')
      .notNull()
      .references(() => costMaterials.id),
    scope: text('scope').notNull().default('per_piece'),
    qtyX1000: integer('qty_x1000').notNull().default(0),
    unit: text('unit').notNull(),
    note: text('note').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (table) => ({
    recipeIdx: index('idx_cost_recipe_lines_recipe').on(table.recipeId)
  })
)

/** نسخة مجمّدة من تكلفة أمر/فاتورة وقت الإنشاء — التقارير القديمة ما تتغيرش. */
export const costSnapshots = sqliteTable(
  'cost_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    refType: text('ref_type').notNull(),
    refId: integer('ref_id').notNull(),
    department: text('department').notNull(),
    recipeId: integer('recipe_id'),
    recipeName: text('recipe_name').notNull().default(''),
    qty: integer('qty').notNull(),
    materialCostInt: integer('material_cost_int').notNull().default(0),
    laborCostInt: integer('labor_cost_int').notNull().default(0),
    wasteCostInt: integer('waste_cost_int').notNull().default(0),
    overheadCostInt: integer('overhead_cost_int').notNull().default(0),
    unitCostInt: integer('unit_cost_int').notNull().default(0),
    totalCostInt: integer('total_cost_int').notNull().default(0),
    unitSellingInt: integer('unit_selling_int').notNull().default(0),
    totalSellingInt: integer('total_selling_int').notNull().default(0),
    profitInt: integer('profit_int').notNull().default(0),
    marginPctInt: integer('margin_pct_int').notNull().default(0),
    payloadJson: text('payload_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
    createdBy: integer('created_by')
  },
  (table) => ({
    refIdx: index('idx_cost_snapshots_ref').on(table.refType, table.refId)
  })
)

/** ربط جدول أسعار قديم في قسم بخامة في الكتالوج الموحّد. */
export const costMaterialLinks = sqliteTable(
  'cost_material_links',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    department: text('department').notNull(),
    sourceTable: text('source_table').notNull(),
    sourceId: integer('source_id').notNull(),
    materialId: integer('material_id')
      .notNull()
      .references(() => costMaterials.id),
    createdAt: text('created_at').notNull()
  }
)


/**
 * مراكز العمل: كل قسم (سلك سكرين، DTF، ليزر، خياطة، تطريز، تشطيب) مركز له
 * تكاليفه الشهرية وساعاته القابلة للبيع، ومنهم بيتحسب سعر الساعة.
 * مفيش سعر ساعة مكتوب في الكود ولا في الإعدادات: السعر دايماً ناتج قسمة.
 */
export const workCenters = sqliteTable('work_centers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  department: text('department').notNull(),
  monthlyDirectLaborInt: integer('monthly_direct_labor_int').notNull().default(0),
  monthlyDepreciationInt: integer('monthly_depreciation_int').notNull().default(0),
  monthlyMaintenanceInt: integer('monthly_maintenance_int').notNull().default(0),
  monthlyConsumablesInt: integer('monthly_consumables_int').notNull().default(0),
  monthlySpaceInt: integer('monthly_space_int').notNull().default(0),
  billableHoursPerMonth: integer('billable_hours_per_month').notNull().default(0),
  /** فترة التكاليف: monthly أو annual — لازم تتوحد مع فترة الساعات. */
  costPeriod: text('cost_period').notNull().default('monthly'),
  notes: text('notes').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull()
})

/** سجل معدلات المركز: بيتكتب مرة عند كل تغيير في السعر، ومحدش بيعدّله. */
export const workCenterRates = sqliteTable('work_center_rates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  workCenterId: integer('work_center_id')
    .notNull()
    .references(() => workCenters.id),
  hourlyRateInt: integer('hourly_rate_int').notNull(),
  totalMonthlyCostInt: integer('total_monthly_cost_int').notNull(),
  billableHours: integer('billable_hours').notNull(),
  inputsJson: text('inputs_json').notNull().default('{}'),
  computedAt: text('computed_at').notNull(),
  computedByUserId: integer('computed_by_user_id')
})


/**
 * عمليات الوصفة: مسار التشغيل من التصميم للتغليف. كل عملية ليها مركز عمل
 * وزمن لكل قطعة أو لكل أمر، والتكلفة بتتحسب من سعر ساعة المركز.
 */
export const recipeOperations = sqliteTable('recipe_operations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  recipeId: integer('recipe_id')
    .notNull()
    .references(() => costRecipes.id),
  seq: integer('seq').notNull().default(0),
  name: text('name').notNull(),
  workCenterId: integer('work_center_id').references(() => workCenters.id),
  minutesPerPieceX1000: integer('minutes_per_piece_x1000').notNull().default(0),
  minutesPerOrderX1000: integer('minutes_per_order_x1000').notNull().default(0)
})

// ===== أرض الورشة: حالات الأمر، الموافقات، صرف المواد، تذاكر الوقت (الحلول 19–24) =====

export const productionStatusEvents = sqliteTable(
  'production_status_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    fromStatus: text('from_status').notNull(),
    toStatus: text('to_status').notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id),
    actorRole: text('actor_role').notNull().default(''),
    note: text('note').notNull().default(''),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    orderIdx: index('idx_prod_status_events_order').on(table.productionOrderId)
  })
)

export const productionOrderApprovals = sqliteTable(
  'production_order_approvals',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    approvalType: text('approval_type').notNull(), // customer | manager
    approverName: text('approver_name').notNull(),
    approverUserId: integer('approver_user_id').references(() => users.id),
    approvedAt: text('approved_at').notNull(),
    note: text('note').notNull().default(''),
    revokedAt: text('revoked_at'),
    revokedByUserId: integer('revoked_by_user_id').references(() => users.id)
  },
  (table) => ({
    orderIdx: index('idx_prod_approvals_order').on(table.productionOrderId)
  })
)

export const productionMaterialIssues = sqliteTable(
  'production_material_issues',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    issueNumber: text('issue_number').notNull().unique(),
    issueDate: text('issue_date').notNull(),
    status: text('status').notNull().default('draft'), // draft | posted | cancelled
    notes: text('notes').notNull().default(''),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: text('created_at').notNull(),
    postedAt: text('posted_at')
  },
  (table) => ({
    orderIdx: index('idx_prod_material_issues_order').on(table.productionOrderId)
  })
)

export const productionMaterialIssueLines = sqliteTable(
  'production_material_issue_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    issueId: integer('issue_id')
      .notNull()
      .references(() => productionMaterialIssues.id),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id),
    qtyInt: integer('qty_int').notNull(),
    estimatedCostInt: integer('estimated_cost_int').notNull().default(0),
    actualCostInt: integer('actual_cost_int').notNull().default(0),
    ownerType: text('owner_type').notNull().default('own'),
    ownerCustomerId: integer('owner_customer_id').references(() => customers.id),
    locationCode: text('location_code').notNull().default('MAIN'),
    note: text('note').notNull().default('')
  },
  (table) => ({
    issueIdx: index('idx_prod_material_issue_lines_issue').on(table.issueId)
  })
)

export const productionTimeTickets = sqliteTable(
  'production_time_tickets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    employeeId: integer('employee_id').references(() => employees.id),
    workerName: text('worker_name').notNull(),
    department: text('department').notNull(),
    stage: text('stage').notNull().default(''),
    workDate: text('work_date').notNull(),
    minutesInt: integer('minutes_int').notNull().default(0),
    qtyInt: integer('qty_int').notNull().default(0),
    hourlyCostInt: integer('hourly_cost_int').notNull().default(0),
    pieceRateInt: integer('piece_rate_int').notNull().default(0),
    laborCostInt: integer('labor_cost_int').notNull().default(0),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    orderIdx: index('idx_prod_time_tickets_order').on(table.productionOrderId),
    dateIdx: index('idx_prod_time_tickets_date').on(table.workDate)
  })
)

// ===== حدود الموافقة و Tech Pack (حلول 30 و18) =====

/** حدود الموافقة لكل دور: أقصى خصم مبلغًا ونسبةً. */
export const approvalLimits = sqliteTable('approval_limits', {
  role: text('role').primaryKey(),
  maxDiscountAmountInt: integer('max_discount_amount_int').notNull().default(0),
  maxDiscountPctBp: integer('max_discount_pct_bp').notNull().default(0),
  updatedAt: text('updated_at').notNull()
})

/** موافقة مسجّلة على نسخة Tech Pack: النوع، البصمة، مين وامتى. */
export const techPackApprovals = sqliteTable('tech_pack_approvals', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  productionOrderId: integer('production_order_id')
    .notNull()
    .references(() => productionOrders.id),
  kind: text('kind').notNull(),
  filePath: text('file_path').notNull().default(''),
  fileHash: text('file_hash').notNull().default(''),
  approvedBy: integer('approved_by').references(() => users.id),
  approvedByName: text('approved_by_name').notNull().default(''),
  approvedAt: text('approved_at').notNull(),
  note: text('note').notNull().default('')
})

/** معاملات الوحدات (حل 17): كام وحدة شراء في وحدة استهلاك واحدة. */
export const unitConversions = sqliteTable('unit_conversions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  materialUnit: text('material_unit').notNull(),
  recipeUnit: text('recipe_unit').notNull(),
  factorX1000000: integer('factor_x1000000').notNull(),
  note: text('note').notNull().default(''),
  updatedAt: text('updated_at').notNull()
})

/** مسودات الفورمات (حل 2): كل مستخدم له مسودة لكل نموذج على نفس الجهاز. */
export const formDrafts = sqliteTable('form_drafts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id),
  scope: text('scope').notNull(),
  payloadJson: text('payload_json').notNull(),
  updatedAt: text('updated_at').notNull()
})

/** أسباب عيوب السلك سكرين (حل 16): قائمة بكود واسم بدل نص حر. */
export const silkDefectReasons = sqliteTable('silk_defect_reasons', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  nameAr: text('name_ar').notNull(),
  isActive: integer('is_active').notNull().default(1)
})

/** نتيجة فحص سلامة قاعدة البيانات (quick_check أو integrity_check) في وقت معروف. */
export const integrityChecks = sqliteTable(
  'integrity_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    checkedAt: text('checked_at').notNull(),
    mode: text('mode').notNull(), // quick | full
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    message: text('message').notNull().default(''),
    source: text('source').notNull(), // startup | manual
    durationMs: integer('duration_ms').notNull().default(0)
  },
  (table) => ({
    checkedAtIdx: index('idx_integrity_checks_checked_at').on(table.checkedAt)
  })
)

/** الزمن القياسي لكل مرحلة — أساس حساب الكفاءة (حل 23). */
export const laborEfficiencyTargets = sqliteTable(
  'labor_efficiency_targets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    department: text('department').notNull(),
    stage: text('stage').notNull(),
    standardMinutesPerPieceX1000: integer('standard_minutes_per_piece_x1000').notNull().default(0),
    standardMinutesPerOrderX1000: integer('standard_minutes_per_order_x1000').notNull().default(0),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id),
    updatedAt: text('updated_at').notNull()
  },
  (table) => ({
    deptStage: uniqueIndex('labor_efficiency_targets_department_stage_unique').on(table.department, table.stage)
  })
)

/** سجل تغييرات الأسعار (حل 29). */
export const priceHistory = sqliteTable('price_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  entityType: text('entity_type').notNull(),
  entityId: integer('entity_id').notNull(),
  fieldName: text('field_name').notNull().default(''),
  oldValueInt: integer('old_value_int'),
  newValueInt: integer('new_value_int'),
  reason: text('reason').notNull().default(''),
  changedByUserId: integer('changed_by_user_id').references(() => users.id),
  changedAt: text('changed_at').notNull()
})

/** إصدارات عرض السعر (حل 29). */
export const silkQuotationVersions = sqliteTable(
  'silk_quotation_versions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    quotationId: integer('quotation_id').notNull(),
    versionNo: integer('version_no').notNull(),
    status: text('status').notNull().default(''),
    qty: integer('qty').notNull().default(0),
    unitPriceInt: integer('unit_price_int').notNull().default(0),
    totalInt: integer('total_int').notNull().default(0),
    note: text('note').notNull().default(''),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    quoteVersion: uniqueIndex('silk_quotation_versions_quotation_id_version_no_unique').on(
      table.quotationId,
      table.versionNo
    )
  })
)

// ===== أمر البيع من عرض السعر (بيع منتج جاهز أو خدمة) =====

/**
 * أمر بيع: مستند بيع مباشر (منتج جاهز أو خدمة) مش أمر تصنيع.
 * مالوش أي علاقة بـ production_orders، ومابيعملش أمر تشغيل ومابيحجزش ماكينة.
 */
export const salesOrders = sqliteTable(
  'sales_orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderNumber: text('order_number').notNull().unique(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    orderDate: text('order_date').notNull(),
    deliveryDate: text('delivery_date').notNull().default(''),
    status: text('status').notNull().default('draft'), // draft | confirmed | delivered | cancelled
    /** manual | quote — من عرض سعر ولا اتعمل بإيد المستخدم. */
    sourceType: text('source_type').notNull().default('manual'),
    /** silk | dtf | lc — نوع العرض اللي الأمر اتولد منه. */
    sourceQuoteKind: text('source_quote_kind').notNull().default(''),
    sourceQuoteId: integer('source_quote_id'),
    sourceQuoteNumber: text('source_quote_number').notNull().default(''),
    subtotalInt: integer('subtotal_int').notNull().default(0),
    discountKind: text('discount_kind').notNull().default('none'), // none | percent | amount
    discountValueInt: integer('discount_value_int').notNull().default(0),
    discountAmountInt: integer('discount_amount_int').notNull().default(0),
    vatInt: integer('vat_int').notNull().default(0),
    totalInt: integer('total_int').notNull().default(0),
    notes: text('notes').notNull().default(''),
    cancelReason: text('cancel_reason').notNull().default(''),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    customerIdx: index('idx_sales_orders_customer').on(table.customerId),
    statusDateIdx: index('idx_sales_orders_status_date').on(table.status, table.orderDate)
  })
)

export const salesOrderLines = sqliteTable(
  'sales_order_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    salesOrderId: integer('sales_order_id')
      .notNull()
      .references(() => salesOrders.id),
    lineNo: integer('line_no').notNull(),
    itemId: integer('item_id').references(() => items.id),
    description: text('description').notNull(),
    unit: text('unit').notNull().default(''),
    qtyX1000: integer('qty_x1000').notNull().default(0),
    unitPriceInt: integer('unit_price_int').notNull().default(0),
    discountInt: integer('discount_int').notNull().default(0),
    netInt: integer('net_int').notNull().default(0),
    vatRatePctInt: integer('vat_rate_pct_int').notNull().default(0),
    vatInt: integer('vat_int').notNull().default(0),
    totalInt: integer('total_int').notNull().default(0),
    note: text('note').notNull().default('')
  },
  (table) => ({
    orderIdx: index('idx_sales_order_lines_order').on(table.salesOrderId)
  })
)

// ===== جدولة الآلات (خط زمني للتخطيط بس — مش وعد ميعاد) =====

/**
 * ترتيب يدوي بيحفظه المستخدم من شاشة الجدولة: أي أمر على أي ماكينة وبأي ترتيب.
 * الجدولة كلها بتتحسب من الأوامر + الترتيب ده؛ مفيش أي تعديل على تواريخ التسليم.
 */
export const machineScheduleEntries = sqliteTable(
  'machine_schedule_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productionOrderId: integer('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    department: text('department').notNull(),
    stage: text('stage').notNull(),
    /** مفتاح الماكينة/القسم (work_center:<id> أو dept:<department>). */
    laneKey: text('lane_key').notNull(),
    /** ترتيب المرحلة على الماكينة — الأصغر يبدأ الأول. */
    seq: integer('seq').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id)
  },
  (table) => ({
    orderStage: uniqueIndex('machine_schedule_entries_order_stage_unique').on(
      table.productionOrderId,
      table.stage
    ),
    laneIdx: index('idx_machine_schedule_lane').on(table.laneKey, table.seq)
  })
)
