import type Database from 'better-sqlite3'
import type { SmartAlertDto } from '@shared/contracts'
import { formatMoneyDisplay, fromMoneyInt } from '@shared/money'
import { getSilkMaintenanceStatus, SILK_MACHINE_LABELS } from '@main/modules/silkscreen/maintenance'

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

/** عدد الأيام اللي قبل الاستحقاق اللي بعدها يطلع تنبيه — من الإعدادات، مش من الكود. */
function readLeadDays(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const parsed = Number(row?.value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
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

  // شيكات مستحقة (حل 18): الوارد والصادر اللي ليهم تاريخ استحقاق ومحدش بيفكّر حد بيهم.
  // التنبيه بيطلع قبل الميعاد بعدد أيام من الإعدادات، وبيفضل ظاهر بعد ما يعدّي (متأخر).
  try {
    const chequeLeadDays = readLeadDays(sqlite, 'acc_cheque_due_lead_days', 7)
    const cheques = sqlite
      .prepare(
        `SELECT ch.id, ch.cheque_number AS chequeNumber, ch.direction, ch.due_date AS dueDate,
                ch.amount_int AS amountInt,
                COALESCE(NULLIF(c.name, ''), NULLIF(s.name, ''), ch.drawer_name, '') AS partyName,
                CAST(julianday(ch.due_date) - julianday(date('now', 'localtime')) AS INTEGER) AS daysLeft
         FROM acc_cheques ch
         LEFT JOIN customers c ON c.id = ch.customer_id
         LEFT JOIN suppliers s ON s.id = ch.supplier_id
         WHERE ch.status IN ('under_collection', 'deposited', 'issued')
           AND ch.due_date <= date('now', 'localtime', '+' || ? || ' days')
         ORDER BY ch.due_date ASC
         LIMIT 6`
      )
      .all(chequeLeadDays) as Array<{
      id: number
      chequeNumber: string
      direction: 'received' | 'issued'
      dueDate: string
      amountInt: number
      partyName: string
      daysLeft: number
    }>

    for (const ch of cheques) {
      const overdue = ch.daysLeft < 0
      const timing = overdue
        ? `متأخر ${Math.abs(ch.daysLeft)} يوم`
        : ch.daysLeft === 0
          ? 'استحقاق النهاردة'
          : `مستحق بعد ${ch.daysLeft} يوم`
      alerts.push({
        id: `cheque-due-${ch.id}`,
        type: 'cheque_due',
        severity: overdue ? 'danger' : 'warning',
        title: `شيك ${ch.direction === 'received' ? 'وارد' : 'صادر'} ${ch.chequeNumber}`,
        subtitle: `${ch.partyName ? `${ch.partyName} • ` : ''}${ch.dueDate} • ${formatMoneyDisplay(ch.amountInt)} ج · ${timing}`,
        route: '/accounting'
      })
    }
  } catch {
    // جدول الشيكات مش موجود في قاعدة قديمة — من غير ما نكسر التنبيهات التانية
  }

  // تحصيل متأخر على أوامر السلك سكرين (حل 18): الأمر اتسلّم/خلص والمتبقي عليه لسه.
  try {
    const collectionLeadDays = readLeadDays(sqlite, 'collection_due_lead_days', 7)
    const silkRows = sqlite
      .prepare(
        `SELECT po.id, po.order_number AS orderNumber, po.due_date AS dueDate, po.qty,
                po.selling_price_int AS sellingPriceInt, c.name AS customerName,
                COALESCE(pay.paidInt, 0) AS paidInt,
                COALESCE(st.printedQty, 0) AS printedQty
         FROM production_orders po
         JOIN customers c ON c.id = po.customer_id
         LEFT JOIN (
           SELECT production_order_id, SUM(amount_int) AS paidInt
           FROM silk_order_payments GROUP BY production_order_id
         ) pay ON pay.production_order_id = po.id
         LEFT JOIN (
           SELECT production_order_id, SUM(good_qty) AS printedQty
           FROM silk_stage_logs GROUP BY production_order_id
         ) st ON st.production_order_id = po.id
         WHERE po.department = 'silk_screen' AND po.deleted_at IS NULL
           AND po.status NOT IN ('draft', 'cancelled')
           AND po.due_date <= date('now', 'localtime', '+' || ? || ' days')
         ORDER BY po.due_date ASC
         LIMIT 40`
      )
      .all(collectionLeadDays) as Array<{
      id: number
      orderNumber: string
      dueDate: string
      qty: number
      sellingPriceInt: number
      customerName: string
      paidInt: number
      printedQty: number
    }>

    const today = sqlite.prepare(`SELECT date('now', 'localtime') AS d`).get() as { d: string }
    let pushed = 0
    for (const row of silkRows) {
      if (pushed >= 4) break
      const billableQty = row.printedQty > 0 ? row.printedQty : row.qty
      const unitPriceInt = row.qty > 0 ? Math.round(row.sellingPriceInt / row.qty) : row.sellingPriceInt
      const remainingInt = Math.max(0, unitPriceInt * billableQty - row.paidInt)
      if (remainingInt <= 0) continue
      pushed += 1
      alerts.push({
        id: `silk-collection-${row.id}`,
        type: 'collection_due',
        severity: row.dueDate < today.d ? 'danger' : 'warning',
        title: `${row.orderNumber} • ${row.customerName}`,
        subtitle: `متبقي ${formatMoneyDisplay(remainingInt)} ج · الميعاد ${row.dueDate}`,
        route: '/silk-screen'
      })
    }
  } catch {
    // نفس السبب: التنبيهات التانية تكمل
  }

  // صيانة ماكينات السلك سكرين (حل 23): القطع اللي اشتغلت من آخر صيانة عدّت الحد
  // اللي المستخدم محدده في الإعدادات.
  try {
    for (const status of getSilkMaintenanceStatus(sqlite)) {
      if (!status.due) continue
      alerts.push({
        id: `silk-maint-${status.machineType}`,
        type: 'maintenance_due',
        severity: 'warning',
        title: `صيانة ${SILK_MACHINE_LABELS[status.machineType]}`,
        subtitle: `اشتغلت ${status.piecesSinceInt} قطعة من آخر صيانة (الحد ${status.intervalPiecesInt})`,
        route: '/silk-screen'
      })
    }
  } catch {
    // جدول الصيانة مش موجود في قاعدة قديمة
  }

  return alerts
}
