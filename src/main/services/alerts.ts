import type Database from 'better-sqlite3'
import type { SmartAlertDto } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'

interface OverdueOrderRow {
  id: number
  orderNumber: string
  dueDate: string
  customerName: string
  daysLate: number
}

interface LowStockRow {
  id: number
  name: string
  unit: string
  currentQtyInt: number
  minQtyInt: number
}

interface OverdueInvoiceRow {
  id: number
  invoiceNumber: string
  dueDate: string
  customerName: string
}

/**
 * Queries real-time operational alerts (overdue production orders, low-stock items,
 * and overdue unpaid invoices) using indexed SQLite queries.
 */
/** حد التأخير اللي بعده بيطلع تنبيه تصعيدي (من الإعدادات، افتراضي 7 أيام). */
export const CRITICAL_OVERDUE_DEFAULT_DAYS = 7

function readCriticalOverdueDays(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'overdue_critical_days'`)
    .get() as { value: string } | undefined
  const parsed = Number(row?.value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : CRITICAL_OVERDUE_DEFAULT_DAYS
}

export function getSmartAlerts(sqlite: Database.Database): SmartAlertDto[] {
  const alerts: SmartAlertDto[] = []

  const overdueOrders = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.due_date AS dueDate, c.name AS customerName,
              CAST(julianday(date('now', 'localtime')) - julianday(po.due_date) AS INTEGER) AS daysLate
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL
         AND po.status NOT IN ('delivered', 'cancelled')
         AND po.due_date < date('now', 'localtime')
       ORDER BY po.due_date ASC
       LIMIT 6`
    )
    .all() as OverdueOrderRow[]

  for (const row of overdueOrders) {
    alerts.push({
      id: `overdue-order-${row.id}`,
      type: 'overdue_order',
      severity: 'danger',
      title: row.orderNumber,
      subtitle: `${row.customerName} • ${row.dueDate} · متأخر ${row.daysLate} يوم`,
      route: '/workshop-floor'
    })
  }

  // تنبيه تصعيدي: أمر عدّى حد التأخير المسموح (من الإعدادات، افتراضي 7 أيام)
  const criticalDays = readCriticalOverdueDays(sqlite)
  const critical = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt,
              COALESCE(MAX(CAST(julianday(date('now', 'localtime')) - julianday(po.due_date) AS INTEGER)), 0) AS maxDays
       FROM production_orders po
       WHERE po.deleted_at IS NULL
         AND po.status NOT IN ('delivered', 'cancelled')
         AND CAST(julianday(date('now', 'localtime')) - julianday(po.due_date) AS INTEGER) >= ?`
    )
    .get(criticalDays) as { cnt: number; maxDays: number }

  if (critical.cnt > 0) {
    alerts.unshift({
      id: 'overdue-critical-summary',
      type: 'overdue_order',
      severity: 'danger',
      title: `${critical.cnt} أمر متأخر أكتر من ${criticalDays} أيام`,
      subtitle: `أطول تأخير ${critical.maxDays} يوم — راجع أرض الورشة`,
      route: '/workshop-floor'
    })
  }

  const lowStock = sqlite
    .prepare(
      `SELECT id, name, unit, current_qty_int AS currentQtyInt, min_qty_int AS minQtyInt
       FROM items
       WHERE deleted_at IS NULL
         AND min_qty_int > 0
         AND current_qty_int <= min_qty_int
       ORDER BY (current_qty_int - min_qty_int) ASC
       LIMIT 6`
    )
    .all() as LowStockRow[]

  for (const item of lowStock) {
    const qty = fromMoneyInt(item.currentQtyInt)
    const min = fromMoneyInt(item.minQtyInt)
    alerts.push({
      id: `low-stock-${item.id}`,
      type: 'low_stock',
      severity: item.currentQtyInt <= 0 ? 'danger' : 'warning',
      title: item.name,
      subtitle: `${qty} / ${min} ${item.unit}`,
      route: '/inventory'
    })
  }

  const overdueInvoices = sqlite
    .prepare(
      `SELECT i.id, i.invoice_number AS invoiceNumber, i.due_date AS dueDate, c.name AS customerName
       FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       WHERE i.status IN ('issued', 'partial')
         AND i.paid_amount_int < i.total_amount_int
         AND i.due_date < date('now', 'localtime')
       ORDER BY i.due_date ASC
       LIMIT 4`
    )
    .all() as OverdueInvoiceRow[]

  for (const inv of overdueInvoices) {
    alerts.push({
      id: `overdue-invoice-${inv.id}`,
      type: 'unpaid_invoice',
      severity: 'warning',
      title: inv.invoiceNumber,
      subtitle: `${inv.customerName} • ${inv.dueDate}`,
      route: '/accounting'
    })
  }

  try {
    const intervalRow = sqlite
      .prepare(`SELECT value FROM app_settings WHERE key = 'dtf_maint_interval_meters'`)
      .get() as { value: string } | undefined
    const intervalM = Number(intervalRow?.value ?? 500)
    const printers = sqlite
      .prepare(`SELECT id, name FROM dtf_printers`)
      .all() as Array<{ id: number; name: string }>
    for (const pr of printers) {
      const lastMaint = sqlite
        .prepare(
          `SELECT maint_date AS maintDate FROM dtf_maintenance_logs
           WHERE printer_id = ? ORDER BY id DESC LIMIT 1`
        )
        .get(pr.id) as { maintDate: string } | undefined
      const metersRow = sqlite
        .prepare(
          `SELECT COALESCE(SUM(sl.meters_printed_int), 0) AS mInt
           FROM dtf_sheet_logs sl
           JOIN dtf_sheets s ON s.id = sl.sheet_id
           WHERE s.printer_id = ? AND sl.work_date >= ?`
        )
        .get(pr.id, lastMaint?.maintDate ?? '1970-01-01') as { mInt: number }
      const meters = metersRow.mInt / 1000
      if (meters >= intervalM) {
        alerts.push({
          id: `dtf-maint-${pr.id}`,
          type: 'low_stock',
          severity: 'warning',
          title: `صيانة طابعة DTF: ${pr.name}`,
          subtitle: `تمت طباعة ${meters.toFixed(1)} م (الحد: ${intervalM} م)`,
          route: '/dtf'
        })
      }
    }
  } catch {
    // ignore if DTF tables are not yet initialized
  }

  return alerts
}
