import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type Department, type OrderStatus, type UserRole } from '@shared/constants'
import type {
  DashboardData,
  DepartmentOrderCount,
  LatestOrderRow,
  LowStockAlertRow,
  MonthlySalesPoint
} from '@shared/contracts'

export function getDashboardData(
  sqlite: Database.Database,
  role: UserRole,
  months = 6
): DashboardData {
  const t0 = performance.now()
  const showProfit = canViewCostAndProfit(role)
  const currentMonthPrefix = new Date().toISOString().slice(0, 7) // YYYY-MM

  // أوامر التشغيل الحقيقية: production_orders هي اللي البرنامج بيكتب فيها،
  // جدول orders القديم كان بيفضل بيانات البذرة بس.
  const kpiOrders = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM production_orders
       WHERE deleted_at IS NULL AND status IN ('draft', 'confirmed', 'new', 'in_progress')`
    )
    .get() as { cnt: number }

  const kpiMonthlySales = sqlite
    .prepare(
      `SELECT COALESCE(SUM(total_amount_int), 0) AS total
       FROM invoices
       WHERE status = 'issued' AND substr(issued_at, 1, 7) = ?`
    )
    .get(currentMonthPrefix) as { total: number }

  const kpiLowStock = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM items
       WHERE deleted_at IS NULL AND current_qty_int <= min_qty_int`
    )
    .get() as { cnt: number }

  const kpiReceivables = sqlite
    .prepare(
      `SELECT COALESCE(SUM(total_amount_int - paid_amount_int), 0) AS total
       FROM invoices
       WHERE status = 'issued' AND total_amount_int > paid_amount_int`
    )
    .get() as { total: number }

  const monthlySalesRows = sqlite
    .prepare(
      `SELECT substr(issued_at, 1, 7) AS month, COALESCE(SUM(total_amount_int), 0) AS salesInt
       FROM invoices
       WHERE status = 'issued'
       GROUP BY substr(issued_at, 1, 7)
       ORDER BY month DESC
       LIMIT ?`
    )
    .all(months) as MonthlySalesPoint[]

  const ordersByDeptRows = sqlite
    .prepare(
      `SELECT department, COUNT(*) AS count, COALESCE(SUM(selling_price_int), 0) AS revenueInt
       FROM production_orders
       WHERE deleted_at IS NULL AND status != 'cancelled'
       GROUP BY department`
    )
    .all() as { department: Department; count: number; revenueInt: number }[]

  const latestOrderRows = sqlite
    .prepare(
      `SELECT o.id, o.order_number AS orderNumber, c.name AS customerName,
              o.department, o.status, o.qty,
              o.selling_price_int AS totalAmountInt, o.profit_int AS profitInt,
              COALESCE((SELECT SUM(pl.pieces_completed) FROM production_logs pl
                         WHERE pl.order_id = o.id), 0) AS producedPieces,
              o.created_at AS createdAt
       FROM production_orders o
       INNER JOIN customers c ON c.id = o.customer_id
       WHERE o.deleted_at IS NULL
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT 8`
    )
    .all() as Array<{
    id: number
    orderNumber: string
    customerName: string
    department: Department
    status: OrderStatus
    totalAmountInt: number
    profitInt: number
    qty: number
    producedPieces: number
    createdAt: string
  }>

  const latestOrders: LatestOrderRow[] = latestOrderRows.map((row) => ({
    id: row.id,
    orderNumber: row.orderNumber,
    customerName: row.customerName,
    department: row.department,
    status: row.status,
    qty: row.qty,
    producedPieces: row.producedPieces,
    totalAmountInt: row.totalAmountInt,
    profitInt: showProfit ? row.profitInt : null,
    createdAt: row.createdAt
  }))

  const lowStockAlerts = sqlite
    .prepare(
      `SELECT id, sku, name, unit, current_qty_int AS currentQtyInt, min_qty_int AS minQtyInt
       FROM items
       WHERE deleted_at IS NULL AND current_qty_int <= min_qty_int
       ORDER BY (current_qty_int - min_qty_int) ASC
       LIMIT 10`
    )
    .all() as LowStockAlertRow[]

  const queryDurationMs = Math.round((performance.now() - t0) * 100) / 100

  return {
    kpis: {
      openOrdersCount: kpiOrders.cnt,
      monthlySalesInt: kpiMonthlySales.total,
      lowStockCount: kpiLowStock.cnt,
      customerReceivablesInt: kpiReceivables.total
    },
    monthlySales: monthlySalesRows.reverse(),
    ordersByDepartment: ordersByDeptRows as DepartmentOrderCount[],
    latestOrders,
    lowStockAlerts,
    queryDurationMs
  }
}
