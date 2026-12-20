import type Database from 'better-sqlite3'
import type {
  ProfitabilityKpiDto,
  ProfitabilityQuery,
  ProfitabilityReportDto,
  ProfitabilityRowDto
} from '@shared/profitabilityContracts'
import { readNumberSetting } from '@main/modules/production/materials'
import { ORDER_COST_SQL, ORDER_COST_SOURCE_SQL, type OrderCostSource } from './orderCost'

/** أقل هامش مقبول % — من الإعدادات، مش رقم في الكود. */
export const LOW_MARGIN_SETTING_KEY = 'profitability_low_margin_pct'
export const LOW_MARGIN_DEFAULT_PCT = 15

/** بعد كام يوم تأخير يبقى متأخر حرج — نفس الإعداد المستخدم في تنبيهات التأخير. */
export const OVERDUE_CRITICAL_SETTING_KEY = 'overdue_critical_days'
export const OVERDUE_CRITICAL_DEFAULT_DAYS = 7

/** الحالات اللي لسه شغل جاري (WIP) — الباقي خلص أو اتلغى. */
const WIP_STATUSES = ['draft', 'new', 'confirmed', 'in_progress']
/** الحالات المقفولة اللي مش بتتحسب متأخرة. */
const CLOSED_STATUSES = ['completed', 'delivered', 'cancelled']

interface OrderRow {
  id: number
  customerId: number
  customerName: string
  department: string
  status: string
  qty: number
  revenueInt: number
  costInt: number
  costSource: OrderCostSource
  dueDate: string
  productName: string
}

interface Accumulator {
  key: string
  name: string
  isDepartmentFallback: boolean
  ordersCount: number
  qty: number
  revenueInt: number
  costInt: number
  wipCount: number
  wipValueInt: number
  overdueCount: number
  overdueValueInt: number
  missingCostCount: number
}

function emptyAcc(key: string, name: string, isDept: boolean): Accumulator {
  return {
    key,
    name,
    isDepartmentFallback: isDept,
    ordersCount: 0,
    qty: 0,
    revenueInt: 0,
    costInt: 0,
    wipCount: 0,
    wipValueInt: 0,
    overdueCount: 0,
    overdueValueInt: 0,
    missingCostCount: 0
  }
}

/**
 * نسبة الهامش من الإيراد بنفس مقياس `profit_margin_pct_int` في البرنامج (100% = 1000000،
 * يعني النسبة ×10000) — قسمة صحيحة بتقريب لأقرب رقم، من غير كسور عائمة في التخزين.
 */
export function marginPctInt(marginInt: number, revenueInt: number): number {
  if (revenueInt <= 0) return marginInt < 0 ? -1000000 : 0
  return Math.round((marginInt * 100 * 10000) / revenueInt)
}

function isOverdue(dueDate: string, status: string, today: string): boolean {
  if (CLOSED_STATUSES.includes(status)) return false
  return dueDate < today
}

function addTo(acc: Accumulator, row: OrderRow, today: string): void {
  acc.ordersCount += 1
  acc.qty += row.qty
  acc.revenueInt += row.revenueInt
  acc.costInt += row.costInt
  if (WIP_STATUSES.includes(row.status)) {
    acc.wipCount += 1
    acc.wipValueInt += row.costInt
  }
  if (row.costSource === 'none') acc.missingCostCount += 1
  if (isOverdue(row.dueDate, row.status, today)) {
    acc.overdueCount += 1
    acc.overdueValueInt += row.revenueInt
  }
}

function toDto(acc: Accumulator, lowMarginPct: number): ProfitabilityRowDto {
  const marginInt = acc.revenueInt - acc.costInt
  const pct = marginPctInt(marginInt, acc.revenueInt)
  return {
    key: acc.key,
    name: acc.name,
    isDepartmentFallback: acc.isDepartmentFallback,
    ordersCount: acc.ordersCount,
    qty: acc.qty,
    revenueInt: acc.revenueInt,
    costInt: acc.costInt,
    marginInt,
    marginPctInt: pct,
    wipCount: acc.wipCount,
    wipValueInt: acc.wipValueInt,
    overdueCount: acc.overdueCount,
    overdueValueInt: acc.overdueValueInt,
    missingCostCount: acc.missingCostCount,
    lowMargin: acc.revenueInt > 0 && pct < lowMarginPct * 10000
  }
}

/**
 * ربحية العميل والمنتج للفترة: إيراد كل أمر من سعر البيع، والتكلفة الفعلية لو اتسجلت
 * وإلا المقدّرة. الـWIP = أوامر لسه شغالة (قيمة تكلفتها)، والمتأخر = أمر فات ميعاده
 * ولسه مش مقفول (بقيمة إيراده).
 */
export function getProfitabilityReport(
  sqlite: Database.Database,
  input: ProfitabilityQuery,
  today: string
): ProfitabilityReportDto {
  const lowMarginPct = readNumberSetting(sqlite, LOW_MARGIN_SETTING_KEY, LOW_MARGIN_DEFAULT_PCT)
  const overdueCriticalDays = readNumberSetting(
    sqlite,
    OVERDUE_CRITICAL_SETTING_KEY,
    OVERDUE_CRITICAL_DEFAULT_DAYS
  )

  const department = input.department ?? null
  const rows = sqlite
    .prepare(
      `SELECT po.id AS id,
              po.customer_id AS customerId,
              c.name AS customerName,
              po.department AS department,
              po.status AS status,
              po.qty AS qty,
              po.selling_price_int AS revenueInt,
              ${ORDER_COST_SQL} AS costInt,
              ${ORDER_COST_SOURCE_SQL} AS costSource,
              po.due_date AS dueDate,
              COALESCE(
                NULLIF(sod.garment_model, ''),
                NULLIF(silk.product_name, ''),
                NULLIF(silk.design_name, ''),
                NULLIF(dtf.job_name, ''),
                NULLIF(lc.job_name, ''),
                ''
              ) AS productName
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       LEFT JOIN sewing_order_details sod ON sod.production_order_id = po.id
       LEFT JOIN silkscreen_order_details silk ON silk.production_order_id = po.id
       LEFT JOIN dtf_order_details dtf ON dtf.production_order_id = po.id
       LEFT JOIN lc_order_details lc ON lc.production_order_id = po.id
       WHERE po.deleted_at IS NULL
         AND po.start_date BETWEEN ? AND ?
         AND (? IS NULL OR po.department = ?)
       ORDER BY po.id ASC`
    )
    .all(input.fromDate, input.toDate, department, department) as OrderRow[]

  const customerMap = new Map<string, Accumulator>()
  const productMap = new Map<string, Accumulator>()
  const totals = emptyAcc('total', '', false)

  for (const row of rows) {
    addTo(totals, row, today)

    const custKey = `customer:${row.customerId}`
    const cust = customerMap.get(custKey) ?? emptyAcc(custKey, row.customerName, false)
    addTo(cust, row, today)
    customerMap.set(custKey, cust)

    const name = row.productName.trim()
    const prodKey = name ? `product:${name}` : `dept:${row.department}`
    const prod =
      productMap.get(prodKey) ?? emptyAcc(prodKey, name || row.department, !name)
    addTo(prod, row, today)
    productMap.set(prodKey, prod)
  }

  const customers = [...customerMap.values()]
    .map((acc) => toDto(acc, lowMarginPct))
    .sort((a, b) => b.marginInt - a.marginInt)
  const products = [...productMap.values()]
    .map((acc) => toDto(acc, lowMarginPct))
    .sort((a, b) => b.marginInt - a.marginInt)

  const marginInt = totals.revenueInt - totals.costInt
  const kpis: ProfitabilityKpiDto = {
    ordersCount: totals.ordersCount,
    qty: totals.qty,
    revenueInt: totals.revenueInt,
    costInt: totals.costInt,
    marginInt,
    avgMarginPctInt: marginPctInt(marginInt, totals.revenueInt),
    wipCount: totals.wipCount,
    wipValueInt: totals.wipValueInt,
    overdueCount: totals.overdueCount,
    overdueValueInt: totals.overdueValueInt,
    missingCostCount: totals.missingCostCount,
    lowMarginCustomers: customers.filter((c) => c.lowMargin).length
  }

  return {
    fromDate: input.fromDate,
    toDate: input.toDate,
    department,
    kpis,
    customers,
    products,
    thresholds: { lowMarginPct, overdueCriticalDays }
  }
}
