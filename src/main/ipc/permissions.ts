import type { UserRole } from '@shared/constants'

/** وحدات الصلاحيات — نفس وحدات جدول role_permissions الموجود في المشروع. */
export const PERMISSION_MODULES = [
  'accounting',
  'expenses',
  'hr',
  'inventory',
  'production',
  'customers',
  'reports',
  'system'
] as const
export type PermissionModule = (typeof PERMISSION_MODULES)[number]

export const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]

const ALL_ROLES: readonly UserRole[] = ['admin', 'manager', 'accountant', 'storekeeper', 'operator']
const ADMIN_ONLY: readonly UserRole[] = ['admin']
const EDITORS: readonly UserRole[] = ['admin', 'manager', 'accountant', 'storekeeper']
const APPROVERS: readonly UserRole[] = ['admin', 'manager', 'accountant']
const NON_OPERATOR: readonly UserRole[] = ['admin', 'manager', 'accountant', 'storekeeper']

/**
 * مصفوفة الوحدات × الأدوار × الأفعال.
 *
 * منسوخة حرفياً من البذرة في src/main/db/client.ts:
 *   admin       (1,1,1,1,1,1)
 *   manager     (1,1,1,0,1,1)
 *   accountant  (1,1,1,0,1,1)
 *   storekeeper (1,1,1,0,0,1)
 *   operator    (1,1,0,0,0,0)
 * ووحدة system محجوزة للمدير فقط في البذرة.
 * هذه المصفوفة هي المرجع الملزم لأوامر IPC؛ جدول role_permissions يبقى لواجهة الإدارة.
 */
const MODULE_MATRIX: Record<PermissionModule, Record<PermissionAction, readonly UserRole[]>> = {
  accounting: {
    view: ALL_ROLES,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  expenses: {
    view: ALL_ROLES,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  hr: {
    // الرواتب والحضور والسلف مش من حق مشرف التشغيل (صنايعي) — بيشوف ورديته بس من شاشة الورشة.
    view: NON_OPERATOR,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  inventory: {
    view: ALL_ROLES,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  production: {
    view: ALL_ROLES,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  customers: {
    view: ALL_ROLES,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  reports: {
    view: ALL_ROLES,
    create: ALL_ROLES,
    edit: EDITORS,
    delete: ADMIN_ONLY,
    approve: APPROVERS,
    export: NON_OPERATOR
  },
  system: {
    view: ADMIN_ONLY,
    create: ADMIN_ONLY,
    edit: ADMIN_ONLY,
    delete: ADMIN_ONLY,
    approve: ADMIN_ONLY,
    export: ADMIN_ONLY
  }
}

/** الأدوار المسموح لها بفعل معيّن داخل وحدة معيّنة. */
export function rolesForPermission(
  module: PermissionModule,
  action: PermissionAction
): readonly UserRole[] {
  return MODULE_MATRIX[module][action]
}

/** للاختبارات ولواجهة المراجعة: المصفوفة كاملة. */
export function permissionMatrix(): typeof MODULE_MATRIX {
  return MODULE_MATRIX
}
