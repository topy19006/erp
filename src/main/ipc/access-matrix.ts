import type { UserRole } from '@shared/constants'
import { rolesForPermission, type PermissionAction, type PermissionModule } from './permissions'

/** كيف يُحمى أمر IPC واحد. */
export type IpcAccess =
  | { readonly kind: 'public' }
  | { readonly kind: 'roles'; readonly roles: readonly UserRole[] }
  | {
      readonly kind: 'permission'
      readonly module: PermissionModule
      readonly action: PermissionAction
    }

/**
 * مصفوفة الوصول الصريحة: كل أمر IPC في النظام له سطر واحد هنا.
 * - public: يُستدعى قبل تسجيل الدخول (الدخول، الترخيص، جلسة التطبيق).
 * - roles: قائمة أدوار صريحة، محفوظة كما كانت في الكود الأصلي.
 * - permission: يُشتق من مصفوفة صلاحيات الوحدات في المشروع (permissions.ts).
 * أي أمر غير مذكور هنا يرفضه السجل عند الإقلاع، فلا يمكن إضافة أمر بدون دور.
 */
export const IPC_ACCESS: Record<string, IpcAccess> = {
  // التطبيق والجلسة
  'app:get-session': { kind: 'public' },
  'app:switch-role': { kind: 'roles', roles: ['admin'] },
  // شاشة الخطأ: فتح ملف السجل وتسجيل خطأ الواجهة قبل تسجيل الدخول كمان
  'app:open-log-file': { kind: 'public' },
  'app:log-renderer-error': { kind: 'public' },

  // تسجيل الدخول وكلمة المرور
  'auth:login': { kind: 'public' },
  'auth:logout': { kind: 'public' },
  'auth:change-password': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },
  // قفل الشاشة بعد خمول: متاح لكل مستخدم مسجل
  'auth:lock': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },
  'auth:unlock': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },

  // إدارة المستخدمين
  'users:list': { kind: 'roles', roles: ['admin'] },
  'users:create': { kind: 'roles', roles: ['admin'] },
  'users:delete': { kind: 'roles', roles: ['admin'] },
  'users:update': { kind: 'roles', roles: ['admin'] },
  'users:reset-password': { kind: 'roles', roles: ['admin'] },
  'users:unlock': { kind: 'roles', roles: ['admin'] },

  // الأدوار
  'roles:list': { kind: 'roles', roles: ['admin', 'manager'] },

  // محرك التكلفة: الخامات والوصفات والنسخ المجمّدة
  'costing:materials': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'costing:save-material': { kind: 'roles', roles: ['admin', 'manager'] },
  'costing:delete-material': { kind: 'roles', roles: ['admin'] },
  'costing:recipes': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'costing:save-recipe': { kind: 'roles', roles: ['admin', 'manager'] },
  'costing:delete-recipe': { kind: 'roles', roles: ['admin'] },
  'costing:compute': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'costing:snapshot': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'costing:create-approved-order': { kind: 'roles', roles: ['admin', 'manager'] },
  'pricing:quotes-followup': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'pricing:reprice-lc-quotation': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'pricing:unit-conversions': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'pricing:missing-conversions': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'pricing:save-unit-conversion': { kind: 'roles', roles: ['admin', 'manager'] },
  'pricing:delete-unit-conversion': { kind: 'roles', roles: ['admin'] },
  'pricing:price-levels': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'pricing:save-price-level': { kind: 'roles', roles: ['admin', 'manager'] },
  'pricing:delete-price-level': { kind: 'roles', roles: ['admin'] },
  'pricing:party-levels': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'pricing:assign-party-level': { kind: 'roles', roles: ['admin', 'manager'] },
  'costing:price-matrix': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'costing:recipe-operations': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'costing:save-recipe-operation': { kind: 'roles', roles: ['admin', 'manager'] },
  'costing:delete-recipe-operation': { kind: 'roles', roles: ['admin'] },
  'costing:price-history': { kind: 'permission', module: 'production', action: 'view' },

  // التصدير والطباعة
  'export:table-xlsx': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },

  // الاستيراد من Excel (معاينة + تنفيذ)
  'import:excel-preview': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'import:excel-commit': { kind: 'roles', roles: ['admin', 'manager'] },
  'export:table-doc': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'export:document': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'export:document-preview': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },

  // الإعدادات
  'work-centers:list': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'work-centers:save': { kind: 'roles', roles: ['admin', 'manager'] },
  'work-centers:rate-history': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'settings:list': { kind: 'roles', roles: ['admin', 'manager'] },
  'settings:update': { kind: 'roles', roles: ['admin'] },
  'settings:set-logo': { kind: 'roles', roles: ['admin', 'manager'] },
  'settings:mark-reviewed': { kind: 'roles', roles: ['admin'] },
  'settings:pick-backup-folder': { kind: 'roles', roles: ['admin'] },
  'settings:pick-secondary-backup-folder': { kind: 'roles', roles: ['admin'] },
  // ربط منظومة الفاتورة الإلكترونية (ETA): بيانات اعتماد نظام، للإدارة بس
  'eta:get-config': { kind: 'roles', roles: ['admin'] },
  'eta:save-config': { kind: 'roles', roles: ['admin'] },
  'eta:test-connection': { kind: 'roles', roles: ['admin'] },
  // حدود الموافقة على الخصم (حل 30): القراءة للإدارة، والتحديد للمالك بس
  'settings:approval-limits': { kind: 'roles', roles: ['admin', 'manager'] },
  'settings:set-approval-limit': { kind: 'roles', roles: ['admin'] },
  'settings:check-discount': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  // Tech Pack (حل 18): القراءة والرفع لفريق الإنتاج، والموافقة بيفحصها الخدمة بالدور
  'silkscreen:tech-pack-approvals': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:attach-tech-pack': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:approve-tech-pack': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },

  // النسخ الاحتياطي
  'backup:list': { kind: 'roles', roles: ['admin'] },
  'backup:create': { kind: 'roles', roles: ['admin'] },
  'backup:restore': { kind: 'roles', roles: ['admin'] },
  // حالة النسخ والتنبيهات (نسخة قديمة/فاشلة/نسخة تانية) — قراءة للإدارة
  'backup:health': { kind: 'roles', roles: ['admin', 'manager'] },
  'backup:export-key': { kind: 'roles', roles: ['admin'] },

  // النظام والتدقيق
  'system:audit-logs': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:export-audit': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:health': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:export-backup-to': { kind: 'roles', roles: ['admin'] },
  'system:role-permissions': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:save-role-permission': { kind: 'roles', roles: ['admin'] },
  'system:db-maintenance': { kind: 'roles', roles: ['admin'] },
  'system:login-history': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:branding': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },
  // فحص سلامة قاعدة البيانات وسلة المحذوفات
  'system:integrity-check': { kind: 'roles', roles: ['admin'] },
  'system:integrity-history': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:recycle-bin': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:restore-record': { kind: 'roles', roles: ['admin'] },

  // الأطراف والشركاء
  'parties:list': { kind: 'permission', module: 'customers', action: 'view' },
  'parties:save': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'parties:delete': { kind: 'roles', roles: ['admin', 'manager'] },
  'parties:master-list': { kind: 'permission', module: 'customers', action: 'view' },
  'parties:master-save': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'parties:find-duplicates': { kind: 'permission', module: 'customers', action: 'view' },
  'parties:check-credit': { kind: 'permission', module: 'customers', action: 'view' },
  'parties:archive': { kind: 'roles', roles: ['admin', 'manager'] },
  'parties:merge': { kind: 'roles', roles: ['admin', 'manager'] },
  'parties:list-specs': { kind: 'permission', module: 'customers', action: 'view' },
  'parties:save-spec': { kind: 'permission', module: 'customers', action: 'create' },
  'parties:save-price-override': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'parties:lookup-price-override': { kind: 'permission', module: 'customers', action: 'view' },
  'parties:import': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'parties:export-excel': { kind: 'permission', module: 'customers', action: 'export' },

  // العملاء
  'customers:search-directory': { kind: 'permission', module: 'customers', action: 'view' },
  'customers:get-360': { kind: 'permission', module: 'customers', action: 'view' },
  'customers:add-activity': { kind: 'permission', module: 'customers', action: 'create' },
  'customers:add-document': { kind: 'permission', module: 'customers', action: 'create' },
  'customers:reminders': { kind: 'permission', module: 'customers', action: 'view' },
  'customers:get-report': { kind: 'permission', module: 'customers', action: 'view' },
  'customers:export-report': { kind: 'permission', module: 'customers', action: 'export' },
  'customers:export-statement-pdf': { kind: 'permission', module: 'customers', action: 'export' },

  // المخزون (النسخة الثانية)
  'inv2:list-categories': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:save-category': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:list-items': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:save-item': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:archive-item': { kind: 'roles', roles: ['admin', 'manager'] },
  'inv2:list-purchase-orders': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:update-purchase-order': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:approve-purchase-order': { kind: 'roles', roles: ['admin', 'manager'] },
  'inv2:cancel-purchase-order': { kind: 'roles', roles: ['admin', 'manager'] },
  'inv2:generate-variants': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:create-receipt': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:post-receipt': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:item-availability': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:reorder-suggestions': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:create-po': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:export-reorder-excel': { kind: 'permission', module: 'inventory', action: 'export' },
  'inv2:list-bins': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:save-bin': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:create-count': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:get-count': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:record-count': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inv2:approve-count': { kind: 'roles', roles: ['admin', 'manager'] },
  'inv2:scan-barcode': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:stock-card': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:get-report': { kind: 'permission', module: 'inventory', action: 'view' },
  'inv2:export-report': { kind: 'permission', module: 'inventory', action: 'export' },
  'inv2:export-labels-pdf': { kind: 'permission', module: 'inventory', action: 'export' },
  'inv2:dashboard-widgets': { kind: 'permission', module: 'inventory', action: 'view' },

  // المحاسبة (الأوامر المتقدمة)
  'acc:list-account-tree': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:list-mapping': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:list-periods': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:set-period-status': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:reverse-journal': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:list-cash-boxes': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:create-voucher': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:create-cheque': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:transition-cheque': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:tax-summary': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:register-asset': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:run-depreciation': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:close-checklist': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:lock-period': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:year-end-close': { kind: 'roles', roles: ['admin', 'manager'] },
  'acc:full-trial-balance': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:income-statement': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:balance-sheet': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:integrity-check': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:controls-report': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:export-statements-pdf': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  // التدفقات النقدية ومراكز التكلفة ودفتر الأستاذ
  'acc:cash-flow': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:general-ledger': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:cost-centers': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:save-cost-center': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:archive-cost-center': { kind: 'roles', roles: ['admin', 'manager'] },
  'acc:cost-center-report': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:cost-center-lines': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  // المطابقة البنكية
  'acc:bank-pick-statement': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-import-statement': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-list-reconciliations': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-reconciliation-detail': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-auto-match': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-match-line': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-unmatch-line': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'acc:bank-post-adjustment': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },

  // المصروفات
  'expenses:list-v2': { kind: 'permission', module: 'expenses', action: 'view' },
  'expenses:create-v2': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'expenses:reverse-v2': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'expenses:analytics': { kind: 'permission', module: 'expenses', action: 'view' },
  'expenses:list-recurring': { kind: 'permission', module: 'expenses', action: 'view' },
  'expenses:save-recurring': { kind: 'permission', module: 'expenses', action: 'create' },
  'expenses:generate-recurring': { kind: 'permission', module: 'expenses', action: 'create' },
  'expenses:mom-comparison': { kind: 'permission', module: 'expenses', action: 'view' },
  'expenses:list-accruals': { kind: 'permission', module: 'expenses', action: 'view' },
  'expenses:amortize-accrual': { kind: 'permission', module: 'expenses', action: 'approve' },
  'expenses:export-file': { kind: 'permission', module: 'expenses', action: 'export' },
  'expenses:list': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'expenses:create': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'expenses:delete': { kind: 'roles', roles: ['admin', 'manager'] },

  // التقارير
  'reports:unified-executive': { kind: 'permission', module: 'reports', action: 'view' },
  'reports:export-unified': { kind: 'permission', module: 'reports', action: 'export' },
  'reports:department-drilldown': { kind: 'permission', module: 'reports', action: 'view' },
  'reports:export-executive-pack': { kind: 'permission', module: 'reports', action: 'export' },
  'reports:get': { kind: 'permission', module: 'reports', action: 'view' },
  'reports:waste': { kind: 'permission', module: 'reports', action: 'view' },
  'reports:export-waste': { kind: 'permission', module: 'reports', action: 'export' },
  'reports:daily-brief': { kind: 'permission', module: 'reports', action: 'view' },
  'reports:daily-brief-preview': { kind: 'permission', module: 'reports', action: 'view' },
  'reports:daily-brief-export': { kind: 'permission', module: 'reports', action: 'export' },
  'silkscreen:material-forecast': { kind: 'permission', module: 'production', action: 'view' },
  'network:status': { kind: 'roles', roles: ['admin', 'manager'] },
  'network:save-config': { kind: 'roles', roles: ['admin'] },
  'network:test': { kind: 'roles', roles: ['admin'] },
  'reports:export': { kind: 'permission', module: 'reports', action: 'export' },
  'production:entry-defaults': { kind: 'permission', module: 'production', action: 'view' },

  // المخزون
  'inventory:list-items': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:save-item': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inventory:delete-item': { kind: 'roles', roles: ['admin', 'manager'] },
  'inventory:list-movements': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:record-movement': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'inventory:list-locations': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:list-balances': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:item-detail': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:operation': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper', 'operator'] },
  'inventory:customer-custody': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:custody-reconciliation': { kind: 'permission', module: 'inventory', action: 'view' },
  'inventory:export-report': { kind: 'permission', module: 'inventory', action: 'export' },

  // الخياطة
  'sewing:preview-cost': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:create-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'sewing:list-styles': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:save-style': { kind: 'roles', roles: ['admin', 'manager'] },
  'sewing:pick-attachments': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:list-operations': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:save-operation': { kind: 'roles', roles: ['admin', 'manager'] },
  'sewing:preview-matrix-order': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:create-matrix-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'sewing:order-detail': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:issue-material': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper', 'operator'] },
  'sewing:transition-status': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'sewing:delete-order': { kind: 'roles', roles: ['admin', 'manager'] },
  'sewing:list-defect-reasons': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:save-defect-reason': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'sewing:get-shopfloor-snapshot': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:record-cutting-log': { kind: 'roles', roles: ['admin', 'manager', 'operator', 'storekeeper'] },
  'sewing:record-stage-entry': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'sewing:add-packing-carton': { kind: 'roles', roles: ['admin', 'manager', 'operator', 'storekeeper'] },
  'sewing:record-delivery': { kind: 'roles', roles: ['admin', 'manager', 'operator', 'storekeeper'] },
  'sewing:print-pdf': { kind: 'permission', module: 'production', action: 'export' },
  'sewing:export-report': { kind: 'permission', module: 'production', action: 'export' },
  'sewing:pipeline-flow': { kind: 'permission', module: 'production', action: 'view' },
  'sewing:employee-stage-rates': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'sewing:worker-cards': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'sewing:save-employee-stage-rate': { kind: 'roles', roles: ['admin', 'manager'] },
  'sewing:record-batch-five-stages': { kind: 'permission', module: 'production', action: 'create' },

  // أوامر الإنتاج
  'production:list-orders': { kind: 'permission', module: 'production', action: 'view' },
  'production:get-details': { kind: 'permission', module: 'production', action: 'view' },
  'production:update-actual-cost': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'production:print-job-card': { kind: 'permission', module: 'production', action: 'export' },
  'production:scan-order': { kind: 'permission', module: 'production', action: 'view' },
  'production:transition-status': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  // أرشفة الأوامر القديمة المُسلَّمة: المعاينة للإدارة، والتنفيذ والترجيع للمالك
  'production:log-output': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'production:list-logs': { kind: 'permission', module: 'production', action: 'view' },
  'production:archive-preview': { kind: 'roles', roles: ['admin', 'manager'] },
  'production:archive-orders': { kind: 'roles', roles: ['admin'] },
  'production:unarchive-order': { kind: 'roles', roles: ['admin'] },
  'production:labor-standards': { kind: 'permission', module: 'production', action: 'view' },
  'production:save-labor-standard': { kind: 'roles', roles: ['admin', 'manager'] },
  'production:labor-efficiency': { kind: 'permission', module: 'production', action: 'view' },

  // أرض الورشة: لوحة الإنتاج، الحالات، الموافقة، صرف المواد، تذاكر الوقت، الفعلي مقابل المقدّر
  'production-floor:board': { kind: 'permission', module: 'production', action: 'view' },
  // الربحية والتكاليف ممنوعة على مشرف التشغيل وأمين المخزن.
  'profitability:report': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  // تصدير جدول من أي شاشة إلى PDF/Excel/Word
  'export:dataset': { kind: 'permission', module: 'reports', action: 'export' },
  // 15 + 26: تسليم السلك سكرين (جزئي) وتوقف الماكينة
  'silkscreen:delivery-summary': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:create-delivery': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'silkscreen:list-stops': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:downtime-summary': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:start-stop': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:end-stop': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'production-floor:order-detail': { kind: 'permission', module: 'production', action: 'view' },
  'production-floor:list-issues': { kind: 'permission', module: 'production', action: 'view' },
  'production-floor:list-tickets': { kind: 'permission', module: 'production', action: 'view' },
  'production-floor:list-approvals': { kind: 'permission', module: 'production', action: 'view' },
  'production-floor:variance': { kind: 'permission', module: 'production', action: 'view' },
  'production-floor:transition': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'production-floor:record-approval': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'production-floor:revoke-approval': { kind: 'roles', roles: ['admin', 'manager'] },
  'production-floor:create-issue': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'production-floor:post-issue': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'production-floor:cancel-issue': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'production-floor:create-ticket': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'production-floor:delete-ticket': { kind: 'roles', roles: ['admin', 'manager'] },
  'production-floor:close-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'production-floor:print-variance': { kind: 'permission', module: 'production', action: 'export' },
  'production-floor:export-variance-xlsx': { kind: 'permission', module: 'production', action: 'export' },

  // الطباعة الحريرية
  'silkscreen:preview-cost': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:create-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silkscreen:list-ink-types': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:save-ink-type': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:list-ink-deposits': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:save-ink-deposit': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:list-press-rates': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:save-press-rate': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silkscreen:list-screens': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:save-screen': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:list-recipes': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:save-recipe': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:preview-v2': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:list-orders-v2': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:get-order-v2': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:create-order-v2': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silkscreen:transition-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:delete-order': { kind: 'roles', roles: ['admin', 'manager'] },
  'silkscreen:add-order-note': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:issue-material': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper', 'operator'] },
  'silkscreen:get-variance': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:get-shopfloor': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:record-stage-log': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:record-ink-batch': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:close-ink-batch': { kind: 'roles', roles: ['admin', 'manager', 'operator', 'storekeeper'] },
  'silkscreen:get-calibration': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:apply-calibration': { kind: 'roles', roles: ['admin', 'manager'] },
  'silkscreen:preview-tech-sheet': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:print-tech-sheet': { kind: 'permission', module: 'production', action: 'export' },
  'silkscreen:payment-receipt': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:payment-receipt-pdf': { kind: 'permission', module: 'production', action: 'export' },
  'silkscreen:pick-design-image': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:list-quotes': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:create-quote': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silkscreen:get-quote': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:set-quote-status': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:convert-quote': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silk:issue-invoice': { kind: 'permission', module: 'accounting', action: 'approve' },
  'pricing:quote-conversion-stats': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silkscreen:pick-design-file': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:attach-design-copy': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'silkscreen:verify-design-copy': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:list-defect-reasons': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:save-defect-reason': { kind: 'roles', roles: ['admin', 'manager'] },
  'silkscreen:defect-breakdown': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:search-orders': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:duplicate-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'silkscreen:list-maintenance': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:record-maintenance': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:share-order-message': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:share-order-whatsapp': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:daily-plan': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:print-daily-plan': { kind: 'permission', module: 'production', action: 'export' },
  'silkscreen:record-quality-issue': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'silkscreen:list-quality-issues': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:quality-summary': { kind: 'permission', module: 'production', action: 'view' },
  'silkscreen:quotation-versions': { kind: 'permission', module: 'production', action: 'view' },
  'drafts:save': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },
  'drafts:get': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },
  'drafts:list': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },
  'drafts:delete': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] },

  // DTF
  'dtf:preview-cost': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:create-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'dtf:list-printers': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:save-printer': { kind: 'roles', roles: ['admin', 'manager'] },
  'dtf:list-consumables': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:list-rates': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:save-rate': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'dtf:list-press-profiles': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:preview-v2': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:list-orders-v2': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:create-order-v2': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'dtf:transition-order': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'dtf:list-sheets': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:create-sheet': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'dtf:record-sheet-log': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'dtf:list-maintenance': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:record-maintenance': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'dtf:get-calibration': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:apply-calibration': { kind: 'roles', roles: ['admin', 'manager'] },
  'dtf:preview-tech-sheet': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:print-tech-sheet': { kind: 'permission', module: 'production', action: 'export' },
  'dtf:list-pricing-tiers': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:save-pricing-tier': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'dtf:preview-price': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:list-quotations': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:create-quotation': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'dtf:convert-quotation': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'dtf:print-quotation-pdf': { kind: 'permission', module: 'production', action: 'export' },
  'dtf:get-report': { kind: 'permission', module: 'production', action: 'view' },
  'dtf:export-report': { kind: 'permission', module: 'production', action: 'export' },

  // LC
  'lc:list-machines': { kind: 'permission', module: 'production', action: 'view' },
  'lc:list-materials': { kind: 'permission', module: 'production', action: 'view' },
  'lc:list-compatibility': { kind: 'permission', module: 'production', action: 'view' },
  'lc:save-compatibility': { kind: 'roles', roles: ['admin', 'manager'] },
  'lc:list-params': { kind: 'permission', module: 'production', action: 'view' },
  'lc:list-remnants': { kind: 'permission', module: 'production', action: 'view' },
  'lc:add-remnant': { kind: 'roles', roles: ['admin', 'manager', 'operator'] },
  'lc:list-finishing': { kind: 'permission', module: 'production', action: 'view' },
  'lc:preview-cost': { kind: 'permission', module: 'production', action: 'view' },
  'lc:list-orders': { kind: 'permission', module: 'production', action: 'view' },
  'lc:get-order-detail': { kind: 'permission', module: 'production', action: 'view' },
  'lc:create-order': { kind: 'permission', module: 'production', action: 'create' },
  'lc:transition-order': { kind: 'permission', module: 'production', action: 'edit' },
  'lc:delete-order': { kind: 'permission', module: 'production', action: 'delete' },
  'lc:set-design-approval': { kind: 'permission', module: 'production', action: 'approve' },
  'lc:issue-material': { kind: 'permission', module: 'production', action: 'create' },
  'lc:list-sheets': { kind: 'permission', module: 'production', action: 'view' },
  'lc:create-sheet': { kind: 'permission', module: 'production', action: 'create' },
  'lc:record-shopfloor': { kind: 'permission', module: 'production', action: 'create' },
  'lc:maintenance-status': { kind: 'permission', module: 'production', action: 'view' },
  'lc:record-maintenance': { kind: 'permission', module: 'production', action: 'create' },
  'lc:suggest-calibration': { kind: 'permission', module: 'production', action: 'view' },
  'lc:approve-calibration': { kind: 'roles', roles: ['admin', 'manager'] },
  'lc:preview-tech-sheet': { kind: 'permission', module: 'production', action: 'view' },
  'lc:print-tech-sheet': { kind: 'permission', module: 'production', action: 'export' },
  'lc:list-pricing-tiers': { kind: 'permission', module: 'production', action: 'view' },
  'lc:calculate-commercial-price': { kind: 'permission', module: 'production', action: 'view' },
  'lc:create-quotation': { kind: 'permission', module: 'production', action: 'create' },
  'lc:list-quotations': { kind: 'permission', module: 'production', action: 'view' },
  'lc:convert-quotation': { kind: 'permission', module: 'production', action: 'create' },
  'lc:export-quotation-pdf': { kind: 'permission', module: 'production', action: 'export' },
  'lc:get-report': { kind: 'permission', module: 'production', action: 'view' },
  'lc:export-report': { kind: 'permission', module: 'production', action: 'export' },

  // المحاسبة
  'accounting:list-accounts': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:list-invoices': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:create-invoice': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:record-payment': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:reverse-invoice': { kind: 'roles', roles: ['admin', 'accountant'] },
  'accounting:print-invoice': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:list-credit-notes': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:create-credit-note': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:print-credit-note': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:list-journals': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:list-journal-lines': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:create-manual-journal': { kind: 'roles', roles: ['admin', 'accountant'] },
  'accounting:get-ledger': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:trial-balance': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'accounting:summary': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },

  // الموارد البشرية
  'hr:list-employees': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-employee': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'hr:delete-employee': { kind: 'roles', roles: ['admin', 'manager'] },
  'hr:list-payroll': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:generate-payroll': { kind: 'roles', roles: ['admin', 'accountant'] },
  'hr:list-adjustments': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-adjustment': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'hr:list-daily-attendance': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-daily-attendance-batch': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'hr:monthly-attendance-summary': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:export-attendance': { kind: 'permission', module: 'hr', action: 'export' },
  'hr:export-payroll': { kind: 'permission', module: 'hr', action: 'export' },
  'hr:print-payslip': { kind: 'permission', module: 'hr', action: 'export' },
  'hr:list-shifts': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-shift': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:list-loans': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:create-loan': { kind: 'permission', module: 'hr', action: 'create' },
  'hr:cancel-loan': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:list-leave-requests': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:create-leave-request': { kind: 'permission', module: 'hr', action: 'create' },
  'hr:decide-leave-request': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:list-bonuses-penalties': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:create-bonus-penalty': { kind: 'permission', module: 'hr', action: 'create' },
  'hr:delete-bonus-penalty': { kind: 'permission', module: 'hr', action: 'delete' },
  'hr:mark-all-present': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:disburse-payroll': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:reverse-payroll': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:analytics': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:list-employee-shifts': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-employee-shift': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:delete-employee-shift': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:list-holidays': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-holiday': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:delete-holiday': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:run-leave-accrual': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:apply-leave-carryover': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:list-leave-ledger': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:preview-gratuity': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-end-of-service': { kind: 'permission', module: 'hr', action: 'create' },
  'hr:list-alerts': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:print-employment-contract': { kind: 'permission', module: 'hr', action: 'export' },
  'hr:list-devices': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:save-device': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:delete-device': { kind: 'permission', module: 'hr', action: 'delete' },
  'hr:test-device': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:sync-device': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:import-attendance-file': { kind: 'permission', module: 'hr', action: 'create' },
  'hr:list-device-users': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:map-device-user': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:auto-map-device-users': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:list-punches': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:propose-attendance': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:apply-device-attendance': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:apply-attendance-proposal': { kind: 'permission', module: 'hr', action: 'approve' },
  'hr:adms-status': { kind: 'permission', module: 'hr', action: 'view' },
  'hr:start-adms': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:stop-adms': { kind: 'permission', module: 'hr', action: 'edit' },
  'hr:test-adms-port': { kind: 'permission', module: 'hr', action: 'view' },

  // لوحة المعلومات
  'dashboard:get': { kind: 'permission', module: 'reports', action: 'view' },

  // التنبيهات
  'alerts:list': { kind: 'permission', module: 'reports', action: 'view' },

  // الترخيص
  'license:status': { kind: 'public' },
  'license:activate': { kind: 'public' },
  'license:activate-code': { kind: 'public' },
  'license:get-plans': { kind: 'public' },
  'license:diagnostics': { kind: 'public' },
  'license:select-file': { kind: 'public' },

  // التحديثات
  'updater:run': { kind: 'roles', roles: ['admin'] },

  // تحصيل الطباعة الحريرية
  'silk:settlement-summary': { kind: 'permission', module: 'accounting', action: 'view' },
  'silk:record-payment': { kind: 'permission', module: 'accounting', action: 'approve' },

  // إقرار ضريبة القيمة المضافة: شاشة وطباعة للمحاسب والإدارة
  'tax:vat-return': { kind: 'permission', module: 'accounting', action: 'view' },
  'tax:export-vat-return': { kind: 'permission', module: 'accounting', action: 'export' },

  // عهدة العملاء: كشف للكل، وتسجيل/صرف/إرجاع لأمين المخزن والإدارة
  'customers:custody-overview': { kind: 'permission', module: 'customers', action: 'view' },
  'customers:custody-receipt': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'customers:custody-issue': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },
  'customers:custody-return': { kind: 'roles', roles: ['admin', 'manager', 'storekeeper'] },

  // سجل التدقيق المرئي: المدير والمالك فقط
  'system:audit-view': { kind: 'roles', roles: ['admin', 'manager'] },
  'system:audit-view-export': { kind: 'roles', roles: ['admin', 'manager'] },
  // الشبكة: إعداد الجهاز وحالة الاتصال (حل 26) — أوامر محلية بتشتغل قبل الدخول
  'network:setup-state': { kind: 'public' },
  'network:setup-save': { kind: 'public' },
  'network:setup-test': { kind: 'public' },
  'network:connection-status': { kind: 'public' },
  'network:retry': { kind: 'public' },
  'app:relaunch': { kind: 'public' },

  // النسخ الاحتياطي المجدول والتحديث التلقائي
  'backup:schedule': { kind: 'roles', roles: ['admin', 'manager'] },
  'backup:save-schedule': { kind: 'roles', roles: ['admin'] },
  'backup:pick-destination': { kind: 'roles', roles: ['admin'] },
  'backup:test-destination': { kind: 'roles', roles: ['admin'] },
  'backup:detect-drive': { kind: 'roles', roles: ['admin'] },
  'update:state': {
    kind: 'roles',
    roles: ['admin', 'manager', 'accountant', 'storekeeper', 'operator']
  },
  'update:check': { kind: 'roles', roles: ['admin'] },
  'update:download': { kind: 'roles', roles: ['admin'] },
  'update:install': { kind: 'roles', roles: ['admin'] },
  'update:save-prefs': { kind: 'roles', roles: ['admin'] },

}

/** يعيد مدخل المصفوفة لأمر معيّن، أو يرفض الأمر إن لم يُعرّف له دور. */
export function getChannelAccess(channel: string): IpcAccess {
  const access = IPC_ACCESS[channel]
  if (!access) {
    throw new Error(`أمر غير مسجل في مصفوفة الصلاحيات: ${channel}`)
  }
  return access
}

/** الأدوار المسموح لها بتنفيذ أمر، بعد فك صلاحية الوحدة إلى أدوار. */
export function rolesForAccess(access: IpcAccess): readonly UserRole[] {
  if (access.kind === 'public') return []
  if (access.kind === 'roles') return access.roles
  return rolesForPermission(access.module, access.action)
}

// ===== أمر البيع (بيع مباشر) وجدولة الآلات =====
// أمر البيع مستند تجاري بسعر العرض: نفس صلاحيات عروض الأسعار (بيع وتحرير).
// الجدولة عرض وتخطيط: القراءة لكل الأدوار، والترتيب اليدوي لكل من يحرّك الأوامر،
// والمعدلات التقديرية للمدير والمسؤول.
const SALES_AND_SCHEDULE_ACCESS: Record<string, IpcAccess> = {
  'sales:list-orders': { kind: 'permission', module: 'production', action: 'view' },
  'sales:get-order': { kind: 'permission', module: 'production', action: 'view' },
  'sales:create-from-quote': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'sales:set-status': { kind: 'roles', roles: ['admin', 'manager', 'accountant'] },
  'schedule:get': { kind: 'permission', module: 'production', action: 'view' },
  'schedule:save-plan': { kind: 'roles', roles: ['admin', 'manager', 'accountant', 'operator'] },
  'schedule:save-config': { kind: 'roles', roles: ['admin', 'manager'] }
}
Object.assign(IPC_ACCESS, SALES_AND_SCHEDULE_ACCESS)
