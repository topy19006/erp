export const APP_NAME = 'ALLAM Textile ERP'
export const APP_ID = 'com.allam.textile.erp'
export const APP_VERSION = '1.0.0'

export const ROLES = ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] as const
export type UserRole = (typeof ROLES)[number]

/** Roles permitted to view cost prices and profit margins. */
export const COST_AND_PROFIT_ROLES: readonly UserRole[] = ['admin', 'manager', 'accountant']

export function canViewCostAndProfit(role: UserRole): boolean {
  return COST_AND_PROFIT_ROLES.includes(role)
}

export const DEPARTMENTS = ['silk_screen', 'dtf', 'sewing_own', 'sewing_cmt', 'lc'] as const
export type Department = (typeof DEPARTMENTS)[number]

export const ORDER_STATUSES = [
  'draft',
  'confirmed',
  'in_progress',
  'completed',
  'delivered',
  'cancelled'
] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const OPEN_ORDER_STATUSES: readonly OrderStatus[] = ['draft', 'confirmed', 'in_progress']

export const REPORT_TYPES = [
  'profit_by_order',
  'profit_by_department',
  'production_profitability',
  'cogs_summary',
  'financial_summary',
  'top_customers',
  'monthly_sales',
  'material_consumption',
  'inventory_valuation',
  'stock_by_location',
  'stock_by_owner',
  'custody_reconciliation',
  'receivables',
  'productivity',
  'piecework'
] as const
export type ReportType = (typeof REPORT_TYPES)[number]

export const STOCK_LOCATION_CODES = ['MAIN', 'SEWING', 'SILKSCREEN', 'DTF', 'LC'] as const
export type StockLocationCode = (typeof STOCK_LOCATION_CODES)[number]

export const OWNER_TYPES = ['own', 'customer'] as const
export type OwnerType = (typeof OWNER_TYPES)[number]

export const ROLL_STATUSES = ['in_stock', 'partially_used', 'finished'] as const
export type RollStatus = (typeof ROLL_STATUSES)[number]

export const INVENTORY_MOVEMENT_TYPES = [
  'purchase_receipt',
  'customer_receipt',
  'transfer',
  'issue_to_order',
  'return_from_order',
  'customer_return',
  'waste',
  'adjustment',
  'in',
  'out'
] as const
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number]

export const BOM_GROUPS = ['body', 'collar', 'sleeves', 'trims', 'packaging'] as const
export type BomGroup = (typeof BOM_GROUPS)[number]

export const SKILL_LEVELS = ['basic', 'skilled', 'master'] as const
export type SkillLevel = (typeof SKILL_LEVELS)[number]

export const SEWING_STAGES = ['cutting', 'sewing', 'finishing', 'ironing', 'packing'] as const
export type SewingStage = (typeof SEWING_STAGES)[number]

export const EXPENSE_CATEGORIES = [
  'rent',
  'electricity',
  'maintenance',
  'transport',
  'supplies',
  'other'
] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]

export const DEFAULT_GRACE_PERIOD_DAYS = 7
