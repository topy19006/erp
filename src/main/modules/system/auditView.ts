import type Database from 'better-sqlite3'
import ExcelJS from 'exceljs'
import { formatMoney, formatQty } from '@shared/money'

/**
 * سجل التدقيق المرئي للمدير.
 *
 * الجدول الخام (audit_log) فيه كود إجراء واسم جدول و JSON — مفيد للمبرمج ومش
 * مفهوم للمدير. هنا بنحوّله لحدث مفهوم: نوع (سعر/فاتورة/مخزن/رواتب/صنف...)،
 * وصف بالعربي، وقائمة «الحقل: قبل ← بعد» بدل الـ JSON الخام.
 * وبنضم تغييرات الأسعار من price_history لأنها بتتسجل هناك مش في audit_log.
 */

export type AuditCategoryKey =
  | 'custody'
  | 'users'
  | 'payroll'
  | 'price'
  | 'invoice'
  | 'item'
  | 'stock'
  | 'orders'
  | 'settings'
  | 'other'

export interface AuditCategoryDto {
  key: AuditCategoryKey
  labelAr: string
  tone: 'danger' | 'warning' | 'info' | 'neutral'
  count: number
}

interface CategoryRule {
  key: AuditCategoryKey
  labelAr: string
  tone: 'danger' | 'warning' | 'info' | 'neutral'
  patterns: string[]
}

/** ترتيب القواعد مهم: أول قاعدة تطابق بتحدد النوع (نفس الترتيب في SQL وفي TS). */
const CATEGORY_RULES: CategoryRule[] = [
  { key: 'custody', labelAr: 'عهدة عملاء', tone: 'info', patterns: ['CUSTODY'] },
  {
    key: 'users',
    labelAr: 'مستخدمون وصلاحيات',
    tone: 'danger',
    patterns: [
      'USER',
      'ROLE_PERMISSION',
      'LOGIN',
      'LOGOUT',
      'LOCK_SESSION',
      'UNLOCK',
      'PASSWORD',
      'SESSION',
      'SWITCH_ROLE'
    ]
  },
  {
    key: 'payroll',
    labelAr: 'رواتب وموارد بشرية',
    tone: 'warning',
    patterns: [
      'PAYROLL',
      'SALARY',
      'WAGE',
      'ATTENDANCE',
      'BONUS',
      'PENALTY',
      'GRATUITY',
      'END_OF_SERVICE',
      'LOAN',
      'LEAVE',
      'HOLIDAY',
      'SHIFT',
      'EMPLOYEE',
      'HR_'
    ]
  },
  {
    key: 'price',
    labelAr: 'أسعار وخصومات',
    tone: 'warning',
    patterns: ['PRICE', 'REPRICE', 'PRICING', 'DISCOUNT', 'OVERRIDE']
  },
  {
    key: 'invoice',
    labelAr: 'فواتير ومالية',
    tone: 'danger',
    patterns: [
      'INVOICE',
      'CREDIT_NOTE',
      'PAYMENT',
      'TREASURY',
      'JOURNAL',
      'EXPENSE',
      'BANK_RECON',
      'COST_CENTER'
    ]
  },
  { key: 'item', labelAr: 'الأصناف', tone: 'neutral', patterns: ['ITEM', 'VARIANT'] },
  {
    key: 'stock',
    labelAr: 'حركة المخزن',
    tone: 'info',
    patterns: [
      'STOCK',
      'INVENTORY',
      'INV2',
      'MATERIAL',
      'WASTE',
      'TRANSFER',
      'OFFCUT',
      'BIN_',
      'RESERVE',
      'RELEASE_RESERVATIONS',
      'COUNT_VARIANCE',
      'ISSUE',
      'RECEIPT'
    ]
  },
  {
    key: 'orders',
    labelAr: 'أوامر التشغيل',
    tone: 'neutral',
    patterns: [
      'ORDER',
      'PRODUCTION',
      'SEWING',
      'SILK',
      'DTF',
      'LC_',
      'QUOTATION',
      'TECH_SHEET',
      'DESIGN',
      'CALIBRATION',
      'DOWNTIME',
      'DEFECT',
      'QUALITY',
      'PACKING',
      'CUTTING',
      'STAGE',
      'EFFICIENCY',
      'LABOR',
      'VARIANCE',
      'ARCHIVE',
      'BATCH'
    ]
  },
  {
    key: 'settings',
    labelAr: 'إعدادات ونظام',
    tone: 'neutral',
    patterns: [
      'SETTING',
      'BACKUP',
      'IMPORT',
      'EXPORT',
      'DB_',
      'UPDATE',
      'OFFLINE',
      'INTEGRITY',
      'RECYCLE',
      'RESTORE',
      'MAINTENANCE',
      'HEALTH'
    ]
  }
]

export const AUDIT_CATEGORY_KEYS = [
  'custody',
  'users',
  'payroll',
  'price',
  'invoice',
  'item',
  'stock',
  'orders',
  'settings',
  'other'
] as const

const OTHER_CATEGORY: AuditCategoryDto = {
  key: 'other',
  labelAr: 'أخرى',
  tone: 'neutral',
  count: 0
}

export function categorizeEvent(
  source: 'audit' | 'price',
  action: string,
  tableName: string
): AuditCategoryKey {
  if (source === 'price' || tableName.includes('price_history')) return 'price'
  for (const rule of CATEGORY_RULES) {
    if (rule.patterns.some((p) => action.includes(p))) return rule.key
  }
  return 'other'
}

/** أسماء الأفعال بالعربي. أي فعل غير مذكور بيتترجم كلمة كلمة من القاموس. */
const ACTION_LABELS: Record<string, string> = {
  CREATE: 'إنشاء سجل',
  UPDATE: 'تعديل سجل',
  DELETE: 'حذف سجل',
  UPSERT: 'حفظ سجل',
  CREATE_ITEM: 'إضافة صنف',
  UPDATE_ITEM: 'تعديل صنف',
  SOFT_DELETE_ITEM: 'حذف صنف',
  STOCK_MOVEMENT: 'حركة مخزن',
  CUSTODY_RECEIPT: 'استلام عهدة عميل',
  CUSTODY_ISSUE: 'صرف عهدة على أمر',
  CUSTODY_RETURN: 'إرجاع عهدة للعميل',
  UPDATE_PRICE_LEVEL: 'تعديل مستوى سعر',
  DELETE_PRICE_LEVEL: 'حذف مستوى سعر',
  PARTY_PRICE_OVERRIDE: 'سعر خاص لعميل',
  PARTY_CREDIT_OVERRIDE: 'تجاوز حد الائتمان',
  LC_QUOTATION_REPRICE: 'إعادة تسعير عرض',
  LC_CUSTOMER_OVERRIDE: 'تجاوز سعر عميل',
  ISSUE_INVOICE: 'إصدار فاتورة',
  REVERSE_INVOICE: 'إلغاء فاتورة',
  RECORD_PAYMENT: 'تسجيل دفعة',
  PRINT_PAYMENT_RECEIPT: 'طباعة إيصال دفع',
  SILK_ORDER_PAYMENT: 'تحصيل أمر سلك سكرين',
  SILK_CREDIT_WARNING: 'تنبيه مديونية عميل',
  GENERATE_PAYROLL: 'توليد مسير رواتب',
  DISBURSE_PAYROLL: 'صرف مسير رواتب',
  REVERSE_PAYROLL: 'إلغاء مسير رواتب',
  SAVE_HR_ADJUSTMENT: 'تعديل مسير (إضافة/خصم)',
  DELETE_BONUS_PENALTY: 'حذف مكافأة/جزاء',
  CREATE_BONUS_PENALTY: 'إضافة مكافأة/جزاء',
  SAVE_DAILY_ATTENDANCE: 'تعديل حضور يومي',
  CREATE_USER: 'إضافة مستخدم',
  UPDATE_USER: 'تعديل مستخدم',
  SOFT_DELETE_USER: 'حذف مستخدم',
  RESET_USER_PASSWORD: 'إعادة تعيين كلمة سر',
  UNLOCK_USER: 'فتح حساب مقفول',
  UNLOCK_LOCKED_OUT: 'فتح حساب بعد محاولات فاشلة',
  UPDATE_ROLE_PERMISSION: 'تعديل صلاحيات دور',
  LOGIN_SUCCESS: 'تسجيل دخول',
  LOGIN_LOCKED: 'محاولة دخول فاشلة',
  LOCK_SESSION: 'قفل الشاشة',
  UNLOCK_SESSION: 'فتح الشاشة',
  SWITCH_ROLE: 'تبديل الدور',
  ISSUE_SEWING_MATERIAL: 'صرف خامة لخياطة',
  POST_MATERIAL_ISSUE: 'ترحيل صرف خامة',
  LC_MATERIAL_ISSUE: 'صرف خامة لقسم القص',
  INV2_RECEIPT_POST: 'ترحيل استلام مخزني',
  INV2_RECEIPT_INSPECT: 'فحص استلام مخزني',
  INV2_BIN_TRANSFER: 'تحويل بين مواقع',
  INV2_COUNT_VARIANCE: 'فروق جرد',
  INV2_ITEM_ARCHIVE: 'أرشفة صنف',
  INV2_CANCEL_PO: 'إلغاء أمر شراء',
  INV2_APPROVE_PO: 'اعتماد أمر شراء',
  INV2_CREATE_PO: 'إنشاء أمر شراء',
  INV2_UPDATE_PO: 'تعديل أمر شراء',
  INV2_RESERVE_ORDER: 'حجز مخزون لأمر',
  INV2_RELEASE_RESERVATIONS: 'تحرير حجوزات',
  INV2_OFFCUT_ADD: 'تسجيل قصاصات',
  INV2_GENERATE_VARIANTS: 'توليد متغيرات صنف',
  TRANSITION_ORDER_STATUS: 'تغيير حالة أمر',
  TRANSITION_SEWING_ORDER: 'تغيير حالة أمر خياطة',
  STATUS_TRANSITION: 'تغيير حالة',
  DELETE_SEWING_ORDER: 'حذف أمر خياطة',
  CREATE_SEWING_MATRIX_ORDER: 'إنشاء أمر خياطة (مقاسات)',
  RECORD_ORDER_APPROVAL: 'اعتماد أمر',
  REVOKE_ORDER_APPROVAL: 'سحب اعتماد أمر',
  ARCHIVE_PRODUCTION_ORDER: 'أرشفة أمر تشغيل',
  UNARCHIVE_PRODUCTION_ORDER: 'ترجيع أمر من الأرشيف',
  LOG_PRODUCTION_OUTPUT: 'تسجيل إنتاج',
  RECORD_BATCH_FIVE_STAGES: 'تسجيل مراحل دفعة',
  PRINT_TECH_SHEET: 'طباعة تيك شيت',
  PRINT_DAILY_PLAN: 'طباعة خطة يومية',
  LC_ORDER_CREATE: 'إنشاء أمر قص ونقش',
  LC_ORDER_DELETE: 'حذف أمر قص ونقش',
  LC_SHEET_CREATE: 'إنشاء شيت قص',
  LC_SHOPFLOOR_LOG: 'تسجيل ورشة القص',
  LC_MAINTENANCE_LOG: 'تسجيل صيانة ماكينة',
  LC_CALIBRATION_APPROVE: 'اعتماد معايرة',
  LC_DESIGN_APPROVAL: 'اعتماد تصميم',
  UPDATE_SETTING: 'تعديل إعداد',
  MARK_SETTINGS_REVIEWED: 'تعليم الإعدادات كمراجعة',
  IMPORT_EXCEL: 'استيراد من Excel',
  EXPORT_REPORT: 'تصدير تقرير',
  EXPORT_EXCEL: 'تصدير Excel',
  EXPORT_DATASET: 'تصدير جدول',
  EXPORT_BACKUP: 'تصدير نسخة احتياطية',
  EXPORT_BACKUP_KEY: 'تصدير مفتاح النسخ',
  DB_MAINTENANCE: 'صيانة قاعدة البيانات',
  DB_INTEGRITY_CHECK: 'فحص سلامة البيانات',
  OFFLINE_UPDATE: 'تحديث البرنامج',
  RESTORE_RECORD: 'استرجاع سجل محذوف',
  SOFT_DELETE_EXPENSE: 'حذف مصروف',
  REVERSE_EXPENSE_V2: 'إلغاء مصروف',
  SOFT_DELETE_PARTY: 'حذف طرف',
  UPDATE_PARTY: 'تعديل بيانات طرف',
  PARTY_MERGE: 'دمج طرفين',
  PARTY_ARCHIVE: 'أرشفة طرف',
  PARTY_SPEC_SAVE: 'حفظ مواصفة عميل',
  PARTY_ACTIVITY_ADD: 'إضافة متابعة عميل',
  CREATE_QUOTATION_VERSION: 'إصدار عرض سعر',
  CONVERT_QUOTATION: 'تحويل عرض لأمر',
  SAVE_EMPLOYEE_STAGE_RATE: 'تعديل سعر مرحلة',
  CREATE_TIME_TICKET: 'فتح تذكرة وقت',
  DELETE_TIME_TICKET: 'حذف تذكرة وقت',
  CREATE_CREDIT_NOTE: 'إنشاء إشعار دائن'
}

const WORD_LABELS: Record<string, string> = {
  UPDATE: 'تعديل',
  CREATE: 'إنشاء',
  DELETE: 'حذف',
  SOFT: 'حذف',
  UPSERT: 'حفظ',
  SAVE: 'حفظ',
  ISSUE: 'صرف',
  POST: 'ترحيل',
  RECORD: 'تسجيل',
  REVERSE: 'إلغاء',
  CANCEL: 'إلغاء',
  APPROVE: 'اعتماد',
  REVOKE: 'سحب اعتماد',
  TRANSITION: 'تغيير حالة',
  STATUS: 'حالة',
  PRINT: 'طباعة',
  EXPORT: 'تصدير',
  IMPORT: 'استيراد',
  RESTORE: 'استرجاع',
  ARCHIVE: 'أرشفة',
  UNARCHIVE: 'ترجيع من الأرشيف',
  GENERATE: 'توليد',
  DISBURSE: 'صرف',
  LOCK: 'قفل',
  UNLOCK: 'فتح',
  LOGIN: 'تسجيل دخول',
  LOGOUT: 'تسجيل خروج',
  RESET: 'إعادة تعيين',
  MERGE: 'دمج',
  ASSIGN: 'إسناد',
  APPLY: 'تطبيق',
  RUN: 'تشغيل',
  MARK: 'تعليم',
  SWITCH: 'تبديل',
  CONVERT: 'تحويل',
  REPRICE: 'إعادة تسعير',
  OVERRIDE: 'تجاوز',
  ADD: 'إضافة',
  LOG: 'تسجيل',
  MAINTENANCE: 'صيانة',
  CALIBRATION: 'معايرة',
  COUNT: 'جرد',
  VARIANCE: 'فروق',
  TRANSFER: 'تحويل',
  RECEIPT: 'استلام',
  RELEASE: 'تحرير',
  RESERVE: 'حجز',
  OFFCUT: 'قصاصات',
  INSPECT: 'فحص',
  PRINT_DAILY: 'طباعة خطة',
  CHANGE: 'تغيير',
  PRICE: 'سعر',
  LEVEL: 'مستوى',
  ITEM: 'صنف',
  ITEMS: 'أصناف',
  INVOICE: 'فاتورة',
  STOCK: 'مخزن',
  PAYROLL: 'مسير رواتب',
  EMPLOYEE: 'موظف',
  USER: 'مستخدم',
  USERS: 'مستخدم',
  ORDER: 'أمر',
  ORDERS: 'أوامر',
  SEWING: 'خياطة',
  SILK: 'سلك سكرين',
  DTF: 'DTF',
  LC: 'قص ونقش',
  QUOTATION: 'عرض سعر',
  MATERIAL: 'خامة',
  EXPENSE: 'مصروف',
  SETTING: 'إعداد',
  SETTINGS: 'إعدادات',
  BACKUP: 'نسخة احتياطية',
  PARTY: 'طرف',
  CUSTOMER: 'عميل',
  PERMISSION: 'صلاحية',
  ROLE: 'دور',
  DESIGN: 'تصميم',
  BATCH: 'دفعة',
  STAGE: 'مرحلة',
  ATTENDANCE: 'حضور',
  BONUS: 'مكافأة',
  PENALTY: 'جزاء',
  LOAN: 'سلفة',
  LEAVE: 'إجازة',
  HOLIDAY: 'عطلة',
  SHIFT: 'وردية',
  TIME: 'وقت',
  TICKET: 'تذكرة',
  SESSION: 'جلسة',
  CUSTODY: 'عهدة',
  JOURNAL: 'قيد',
  ENTRY: 'قيد',
  TREASURY: 'خزينة',
  CREDIT: 'آجل',
  NOTE: 'إشعار',
  VERSION: 'إصدار',
  COST: 'تكلفة',
  LABOR: 'عمالة',
  EFFICIENCY: 'كفاءة',
  CENTER: 'مركز',
  RATE: 'سعر',
  UNIT: 'وحدة',
  CONVERSION: 'تحويل',
  WASTE: 'هالك',
  VARIANT: 'متغير',
  BIN: 'موقع',
  QUALITY: 'جودة',
  DEFECT: 'عيب',
  PACKING: 'تغليف',
  CUTTING: 'قص',
  DOWNTIME: 'توقف',
  BIN_TRANSFER: 'تحويل بين مواقع',
  DATASET: 'جدول',
  HEALTH: 'حالة النظام',
  INTEGRITY: 'سلامة البيانات',
  MAINTENANCE_LOG: 'سجل صيانة',
  OFFLINE: 'أوفلاين',
  UPDATE_SETTING: 'تعديل إعداد'
}

/** اسم عربي لفعل التدقيق، مع بديل مفهوم لو الفعل مش في القاموس. */
export function describeAuditAction(action: string): string {
  const direct = ACTION_LABELS[action]
  if (direct) return direct
  const words = action
    .split('_')
    .filter(Boolean)
    .map((w) => WORD_LABELS[w] ?? '')
    .filter(Boolean)
  if (words.length === 0) return action
  return words.join(' ')
}

const TABLE_LABELS: Record<string, string> = {
  items: 'صنف',
  stock_movements: 'حركة مخزن',
  stock_balances: 'رصيد مخزن',
  invoices: 'فاتورة',
  credit_notes: 'إشعار دائن',
  journal_entries: 'قيد يومية',
  production_orders: 'أمر تشغيل',
  parties: 'طرف (عميل/مورد)',
  users: 'مستخدم',
  app_settings: 'إعداد',
  payroll_runs: 'مسير رواتب',
  employees: 'موظف',
  expenses: 'مصروف',
  quotations: 'عرض سعر',
  price_levels: 'مستوى سعر',
  party_price_overrides: 'سعر خاص',
  hr_adjustments: 'تعديل مسير',
  audit_log: 'سجل التدقيق',
  backup_log: 'نسخة احتياطية',
  price_history: 'سجل أسعار',
  production_logs: 'سجل إنتاج',
  time_tickets: 'تذكرة وقت',
  fabric_rolls: 'رول قماش',
  purchase_orders: 'أمر شراء',
  roles: 'دور',
  role_permissions: 'صلاحيات دور',
  party_activity_logs: 'متابعة عميل',
  party_documents: 'مستند عميل',
  shift_entries: 'وردية',
  hr_loans: 'سلفة',
  hr_leave_requests: 'طلب إجازة'
}

export function describeAuditTable(tableName: string): string {
  return TABLE_LABELS[tableName] ?? ''
}

/**
 * قيم الحقول اللي بتتخزن إنجليزي (enums): بتتعرض عربي دايمًا.
 * أي قيمة مش موجودة هنا بتفضل زي ما هي بدل ما تختفي.
 */
const VALUE_LABELS: Record<string, string> = {
  issue_to_order: 'صرف على أمر تشغيل',
  receipt: 'استلام',
  issue: 'صرف',
  return_from_order: 'إرجاع من أمر',
  customer_receipt: 'استلام عهدة عميل',
  customer_return: 'إرجاع للعميل',
  transfer: 'تحويل بين مخازن',
  adjustment: 'تسوية',
  waste: 'هالك',
  count_variance: 'فرق جرد',
  purchase_receipt: 'استلام مشتريات',
  sale_issue: 'صرف بيع',
  issued: 'مصدرة',
  reversed: 'معكوسة',
  draft: 'مسودة',
  confirmed: 'مؤكد',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
  paid: 'مدفوعة',
  partially_paid: 'مدفوعة جزئيًا',
  unpaid: 'غير مدفوعة',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  own: 'ملك المصنع',
  customer: 'عهدة عميل',
  admin: 'مدير النظام',
  manager: 'مدير',
  accountant: 'محاسب',
  storekeeper: 'أمين مخزن',
  operator: 'مشغل'
}

const FIELD_LABELS: Record<string, string> = {
  qtyInt: 'الكمية',
  qty: 'الكمية',
  priceInt: 'السعر',
  unitPriceInt: 'سعر الوحدة',
  totalInt: 'الإجمالي',
  totalAmountInt: 'إجمالي الفاتورة',
  sellingPriceInt: 'سعر البيع',
  costInt: 'التكلفة',
  avgCostInt: 'متوسط التكلفة',
  amountInt: 'المبلغ',
  paidAmountInt: 'المدفوع',
  balanceInt: 'الرصيد',
  creditLimitInt: 'حد الائتمان',
  oldValueInt: 'القيمة القديمة',
  newValueInt: 'القيمة الجديدة',
  discountPctX100: 'نسبة الخصم',
  status: 'الحالة',
  name: 'الاسم',
  sku: 'الكود',
  phone: 'الهاتف',
  reason: 'السبب',
  reasonText: 'السبب',
  description: 'البيان',
  notes: 'ملاحظات',
  department: 'القسم',
  role: 'الدور',
  username: 'اسم المستخدم',
  fullName: 'الاسم',
  itemId: 'الصنف',
  customerId: 'العميل',
  partyId: 'الطرف',
  ownerCustomerId: 'العميل',
  productionOrderId: 'أمر التشغيل',
  orderNumber: 'رقم الأمر',
  invoiceNumber: 'رقم الفاتورة',
  locationCode: 'المخزن',
  toLocationCode: 'المخزن الوجهة',
  date: 'التاريخ',
  dueDate: 'تاريخ الاستحقاق',
  paymentMethod: 'طريقة الدفع',
  operation: 'نوع العملية',
  deletedAt: 'تاريخ الحذف',
  mustChangePassword: 'تغيير كلمة السر',
  field: 'الحقل',
  entityType: 'نوع السجل',
  value: 'القيمة',
  unitCostInt: 'تكلفة الوحدة',
  unitCost: 'تكلفة الوحدة',
  minQtyInt: 'أقل كمية',
  trackedByRoll: 'يتتبع بالرول',
  colorLot: 'لون/لوط',
  rollNo: 'رقم الرول',
  weightKg: 'الوزن (كجم)',
  isActive: 'مُفعّل',
  isExample: 'إعداد افتراضي',
  valueText: 'القيمة',
  newStatus: 'الحالة الجديدة',
  oldStatus: 'الحالة القديمة'
}

/**
 * النسبة مخزّنة بنفس مقياس الفلوس ×10000 (14% = 140000)، فبنعرضها بـformatMoney
 * وبعدها علامة النسبة — من غير تقريب زيادة.
 */
function formatPercent(scaled: number): string {
  return `${formatMoney(scaled)}%`
}

function formatAuditValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا'
  if (typeof value === 'number') {
    if (/password/i.test(key)) return '••••'
    if (/qtyInt$/i.test(key)) return formatQty(value)
    if (/pct/i.test(key)) return formatPercent(value)
    if (/Int$/.test(key)) return formatMoney(value)
    return String(value)
  }
  if (typeof value === 'object') {
    const text = JSON.stringify(value)
    return text.length > 120 ? `${text.slice(0, 117)}...` : text
  }
  const text = String(value)
  if (/password/i.test(key)) return '••••'
  if (VALUE_LABELS[text]) return VALUE_LABELS[text]
  return text.length > 160 ? `${text.slice(0, 157)}...` : text
}

export interface AuditChangeDto {
  field: string
  fieldLabel: string
  oldValue: string
  newValue: string
}

export interface AuditEventDto {
  id: string
  source: 'audit' | 'price'
  at: string
  userId: number | null
  userName: string
  userRole: string | null
  action: string
  actionLabel: string
  category: AuditCategoryKey
  categoryLabel: string
  tableName: string
  entityLabel: string
  recordId: string
  summary: string
  changes: AuditChangeDto[]
  changeCount: number
  severity: 'high' | 'normal'
}

export interface AuditViewFilters {
  fromDate?: string
  toDate?: string
  userId?: number
  category?: AuditCategoryKey
  search?: string
  limit?: number
  offset?: number
}

export interface AuditUserFacetDto {
  id: number
  name: string
  username: string
  role: string
}

export interface AuditViewResultDto {
  rows: AuditEventDto[]
  total: number
  limit: number
  offset: number
  categories: AuditCategoryDto[]
  users: AuditUserFacetDto[]
  range: { from: string | null; to: string | null }
}

interface RawEventRow {
  id: string
  source: 'audit' | 'price'
  at: string
  userId: number | null
  action: string
  tableName: string
  recordId: string
  oldJson: string | null
  newJson: string | null
  priceOldInt: number | null
  priceNewInt: number | null
  priceField: string | null
  priceEntity: string | null
  priceReason: string | null
  userName: string | null
  userRole: string | null
}

/** تعبير SQL لنوع الحدث — مبني من نفس القواعد المستخدمة في TS. */
function categoryCaseSql(params: string[]): string {
  const branches = [`WHEN e.source = 'price' THEN 'price'`]
  for (const rule of CATEGORY_RULES) {
    const conds = rule.patterns.map((p) => {
      params.push(p)
      return 'instr(e.action, ?) > 0'
    })
    branches.push(`WHEN (${conds.join(' OR ')}) THEN '${rule.key}'`)
  }
  return `CASE ${branches.join(' ')} ELSE 'other' END`
}

const EVENTS_CTE = `
  WITH events AS (
    SELECT 'a-' || a.id AS id, 'audit' AS source, a.created_at AS at, a.user_id AS userId,
           a.action AS action, a.table_name AS tableName, a.record_id AS recordId,
           a.old_json AS oldJson, a.new_json AS newJson,
           NULL AS priceOldInt, NULL AS priceNewInt, NULL AS priceField,
           NULL AS priceEntity, NULL AS priceReason
    FROM audit_log a
    WHERE a.created_at >= ? AND a.created_at <= ?
    UNION ALL
    SELECT 'p-' || h.id, 'price', h.changed_at, h.changed_by_user_id,
           'PRICE_CHANGE', 'price_history', CAST(h.entity_id AS TEXT),
           NULL, NULL,
           h.old_value_int, h.new_value_int, h.field_name, h.entity_type, h.reason
    FROM price_history h
    WHERE h.changed_at >= ? AND h.changed_at <= ?
  )`

function buildWhere(filters: AuditViewFilters, params: unknown[]): string {
  const where: string[] = []
  if (filters.userId) {
    where.push('e.userId = ?')
    params.push(filters.userId)
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`
    where.push(
      `(e.action LIKE ? OR e.tableName LIKE ? OR e.recordId LIKE ? OR e.oldJson LIKE ?
        OR e.newJson LIKE ? OR e.priceField LIKE ? OR e.priceReason LIKE ?)`
    )
    params.push(q, q, q, q, q, q, q)
  }
  return where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
}

/** قيمة فاضية = null/undefined/نص فاضي (أو '—' اللي بيرجّعه المنسّق). */
function isBlankValue(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

/** ملخص الحدث من محتوى السجل: بيفضل مفهوم حتى لو مفيش «قبل/بعد». */
function summarizeFromPayload(
  actionLabel: string,
  newObj: Record<string, unknown>
): string {
  const parts: string[] = []
  const operation = newObj.operation
  if (typeof operation === 'string' && operation) {
    parts.push(VALUE_LABELS[operation] ?? operation)
  }
  const qty = newObj.qtyInt ?? newObj.qty
  if (typeof qty === 'number' && qty !== 0) parts.push(`${formatQty(qty)} قطعة`)
  const location = newObj.locationCode
  if (typeof location === 'string' && location) parts.push(`المخزن ${location}`)
  const toLocation = newObj.toLocationCode
  if (typeof toLocation === 'string' && toLocation) parts.push(`إلى ${toLocation}`)
  const name = newObj.name ?? newObj.description
  if (typeof name === 'string' && name.trim()) parts.push(name.trim())
  const status = newObj.status
  if (typeof status === 'string' && status) parts.push(VALUE_LABELS[status] ?? status)
  return parts.length > 0 ? `${actionLabel}: ${parts.join(' — ')}` : actionLabel
}

/** بيمنع تكرار نفس الجزء في الملخص (زي «حركة مخزن … حركة مخزن #12»). */
function uniqueParts(parts: string[]): string[] {
  const out: string[] = []
  for (const part of parts) {
    const text = part.trim()
    if (!text) continue
    if (out.some((existing) => existing.includes(text))) continue
    out.push(text)
  }
  return out
}

/** قراءة JSON السجل بأمان — بيرجّع كائن فاضي لو النص مش JSON. */
function parseJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed }
  } catch {
    return {}
  }
}

function toChangeList(row: RawEventRow): AuditChangeDto[] {
  if (row.source === 'price') {
    const field = row.priceField ?? ''
    const fmt = (value: number | null): string =>
      value === null || value === undefined ? '—' : formatMoney(value)
    return [
      {
        field: field || 'value',
        fieldLabel: FIELD_LABELS[field] ?? (field || 'السعر'),
        oldValue: fmt(row.priceOldInt),
        newValue: fmt(row.priceNewInt)
      }
    ]
  }

  const parse = (raw: string | null): Record<string, unknown> => {
    if (!raw) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : { value: parsed }
    } catch {
      return {}
    }
  }
  const oldObj = parse(row.oldJson)
  const newObj = parse(row.newJson)
  const keys = Array.from(new Set([...Object.keys(oldObj), ...Object.keys(newObj)]))
  const changes: AuditChangeDto[] = []
  for (const key of keys) {
    if (/password/i.test(key)) {
      changes.push({
        field: key,
        fieldLabel: FIELD_LABELS[key] ?? key,
        oldValue: '••••',
        newValue: '••••'
      })
      continue
    }
    const before = oldObj[key]
    const after = newObj[key]
    // حقل طرفه فاضي (إنشاء أو حذف سجل) مش «تغيير من — إلى قيمة»؛
    // بيتوصف في ملخص الحدث بدل سهم ورا سهم فاضي.
    if (isBlankValue(before) || isBlankValue(after)) continue
    const beforeText = formatAuditValue(key, before)
    const afterText = formatAuditValue(key, after)
    if (beforeText === afterText) continue
    changes.push({
      field: key,
      fieldLabel: FIELD_LABELS[key] ?? key,
      oldValue: beforeText,
      newValue: afterText
    })
  }
  return changes
}

function isHighSeverity(category: AuditCategoryKey, action: string): boolean {
  if (category === 'users') return true
  return /(REVERSE|DELETE|CANCEL|REVOKE|OVERRIDE|SOFT_DELETE|REPRICE)/.test(action)
}

/** بحث سجل التدقيق بالفلترة والتقسيم، مع أنواع الأحداث والمستخدمين للفلترة. */
export function queryAuditView(
  sqlite: Database.Database,
  filters: AuditViewFilters = {}
): AuditViewResultDto {
  const fromIso = filters.fromDate ? `${filters.fromDate}T00:00:00.000Z` : '0000-01-01T00:00:00.000Z'
  const toIso = filters.toDate ? `${filters.toDate}T23:59:59.999Z` : '9999-12-31T23:59:59.999Z'
  const limit = Math.min(500, Math.max(1, filters.limit ?? 150))
  const offset = Math.max(0, filters.offset ?? 0)

  const caseParams: string[] = []
  const categorySql = categoryCaseSql(caseParams)

  const whereParams: unknown[] = []
  const whereSql = buildWhere(filters, whereParams)

  const rows = sqlite
    .prepare(
      `${EVENTS_CTE}
       SELECT * FROM (
         SELECT e.*, u.full_name AS userName, u.role AS userRole, ${categorySql} AS cat
         FROM events e
         LEFT JOIN users u ON u.id = e.userId
         ${whereSql}
       ) sub
       ${filters.category ? 'WHERE sub.cat = ?' : ''}
       ORDER BY sub.at DESC, sub.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(
      fromIso,
      toIso,
      fromIso,
      toIso,
      ...caseParams,
      ...whereParams,
      ...(filters.category ? [filters.category] : []),
      limit,
      offset
    ) as Array<RawEventRow & { cat: AuditCategoryKey }>

  const totalRow = sqlite
    .prepare(
      `${EVENTS_CTE}
       SELECT COUNT(*) AS cnt FROM (
         SELECT ${categorySql} AS cat
         FROM events e
         ${whereSql}
       ) sub
       ${filters.category ? 'WHERE sub.cat = ?' : ''}`
    )
    .get(
      fromIso,
      toIso,
      fromIso,
      toIso,
      ...caseParams,
      ...whereParams,
      ...(filters.category ? [filters.category] : [])
    ) as { cnt: number } | undefined

  const categoryCounts = sqlite
    .prepare(
      `${EVENTS_CTE}
       SELECT cat, COUNT(*) AS cnt FROM (
         SELECT ${categorySql} AS cat FROM events e ${whereSql}
       ) sub
       GROUP BY cat`
    )
    .all(fromIso, toIso, fromIso, toIso, ...caseParams, ...whereParams) as Array<{
    cat: AuditCategoryKey
    cnt: number
  }>

  const users = sqlite
    .prepare(
      `SELECT id, full_name AS name, username, role
       FROM users
       ORDER BY full_name ASC`
    )
    .all() as AuditUserFacetDto[]

  const range = sqlite
    .prepare(
      `SELECT MIN(at) AS fromAt, MAX(at) AS toAt FROM (
         SELECT created_at AS at FROM audit_log
         UNION ALL SELECT changed_at FROM price_history
       ) sub`
    )
    .get() as { fromAt: string | null; toAt: string | null } | undefined

  const counts = new Map(categoryCounts.map((c) => [c.cat, c.cnt] as const))
  const categories: AuditCategoryDto[] = [
    ...CATEGORY_RULES.map((rule) => ({
      key: rule.key,
      labelAr: rule.labelAr,
      tone: rule.tone,
      count: counts.get(rule.key) ?? 0
    })),
    { ...OTHER_CATEGORY, count: counts.get('other') ?? 0 }
  ].filter((c) => c.count > 0 || c.key !== 'other')

  return {
    rows: rows.map((row): AuditEventDto => {
      const changes = toChangeList(row)
      const category = row.cat
      const categoryLabel =
        categories.find((c) => c.key === category)?.labelAr ??
        CATEGORY_RULES.find((r) => r.key === category)?.labelAr ??
        OTHER_CATEGORY.labelAr
      const actionLabel =
        row.source === 'price' ? 'تعديل سعر' : describeAuditAction(row.action)
      const entityLabel = describeAuditTable(row.tableName)
      // الملخص لازم يبقى مفهوم دايمًا: لو مفيش «قبل/بعد» بنوصف الحدث من محتواه،
      // ولو مفيش محتوى برضه بنكتب وصف عام بدل شرطة فاضية.
      const summary =
        row.source === 'price'
          ? `تعديل سعر: ${changes[0]?.fieldLabel ?? 'السعر'} من ${changes[0]?.oldValue ?? '—'} إلى ${changes[0]?.newValue ?? '—'}`
          : uniqueParts([
              changes.length > 0 ? actionLabel : summarizeFromPayload(actionLabel, parseJsonObject(row.newJson)),
              entityLabel,
              row.recordId ? `#${row.recordId}` : ''
            ]).join(' — ') || 'حدث في النظام'
      return {
        id: row.id,
        source: row.source,
        at: row.at,
        userId: row.userId,
        userName: row.userName ?? 'النظام',
        userRole: row.userRole,
        action: row.action,
        actionLabel,
        category,
        categoryLabel,
        tableName: row.tableName,
        entityLabel,
        recordId: row.recordId,
        summary,
        changes: changes.slice(0, 12),
        changeCount: changes.length,
        severity: isHighSeverity(category, row.action) ? 'high' : 'normal'
      }
    }),
    total: totalRow?.cnt ?? 0,
    limit,
    offset,
    categories,
    users,
    range: { from: range?.fromAt ?? null, to: range?.toAt ?? null }
  }
}

/** تصدير نفس العرض المفهوم إلى Excel (عناوين عربية و«قبل ← بعد»). */
export async function exportAuditViewExcel(
  sqlite: Database.Database,
  filters: AuditViewFilters,
  filePath: string
): Promise<number> {
  const result = queryAuditView(sqlite, { ...filters, limit: 500, offset: 0 })
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('سجل التدقيق')
  ws.views = [{ rightToLeft: true }]
  ws.columns = [
    { header: 'الوقت', key: 'at', width: 20 },
    { header: 'المستخدم', key: 'user', width: 18 },
    { header: 'النوع', key: 'category', width: 16 },
    { header: 'الحدث', key: 'summary', width: 46 },
    { header: 'التفاصيل', key: 'changes', width: 52 }
  ]
  ws.getRow(1).font = { bold: true }
  for (const row of result.rows) {
    ws.addRow({
      at: row.at.replace('T', ' ').slice(0, 19),
      user: row.userName,
      category: row.categoryLabel,
      summary: row.summary,
      changes: row.changes
        .map((c) => `${c.fieldLabel}: ${c.oldValue} ← ${c.newValue}`)
        .join(' | ')
    })
  }
  await wb.xlsx.writeFile(filePath)
  return result.rows.length
}
