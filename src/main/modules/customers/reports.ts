import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { fromMoneyInt, fromQtyInt } from '@shared/money'

export type CustomerReportKind =
  | 'top_customers'
  | 'customer_ranking_over_time'
  | 'receivables_by_customer'
  | 'dormant_customers'
  | 'sales_by_department'
  | 'custody_held_by_customer'
  | 'payment_behavior'
  | 'receivables_aging'

export interface CustomerReportPayload {
  title: string
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, string | number>>
  chartSeries?: Array<{ name: string; value: number }>
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function getCustomerReportData(
  sqlite: Database.Database,
  role: UserRole,
  kind: CustomerReportKind
): CustomerReportPayload {
  const showCost = canViewCostAndProfit(role)

  if (kind === 'top_customers') {
    const rows = sqlite
      .prepare(
        `SELECT p.code, p.name,
                COALESCE(SUM(i.total_amount_int), 0) AS salesInt,
                COALESCE(
                  (SELECT SUM(po.profit_int) FROM production_orders po
                   WHERE po.customer_id = p.legacy_customer_id AND po.deleted_at IS NULL),
                  0
                ) AS profitInt
         FROM parties p
         LEFT JOIN invoices i ON i.customer_id = p.legacy_customer_id AND i.status != 'reversed'
         WHERE p.deleted_at IS NULL AND p.party_role IN ('customer', 'both')
         GROUP BY p.id
         ORDER BY salesInt DESC`
      )
      .all() as Array<{ code: string; name: string; salesInt: number; profitInt: number }>

    return {
      title: 'أعلى العملاء مبيعاً وربحية',
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'العميل' },
        { key: 'salesEgp', label: 'إجمالي المبيعات (ج.م)' },
        { key: 'profitEgp', label: 'إجمالي الربح (ج.م)' }
      ],
      rows: rows.map((r) => ({
        code: r.code,
        name: r.name,
        salesEgp: fromMoneyInt(r.salesInt).toNumber(),
        profitEgp: showCost ? fromMoneyInt(r.profitInt).toNumber() : '—'
      })),
      chartSeries: rows.slice(0, 10).map((r) => ({
        name: r.name,
        value: fromMoneyInt(r.salesInt).toNumber()
      }))
    }
  }

  if (kind === 'customer_ranking_over_time') {
    const rows = sqlite
      .prepare(
        `SELECT substr(i.issued_at, 1, 7) AS month, c.name AS customerName,
                COALESCE(SUM(i.total_amount_int), 0) AS salesInt
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         WHERE i.status != 'reversed'
         GROUP BY month, c.id
         ORDER BY month DESC, salesInt DESC`
      )
      .all() as Array<{ month: string; customerName: string; salesInt: number }>
    return {
      title: 'ترتيب العملاء عبر الزمن',
      columns: [
        { key: 'month', label: 'الشهر' },
        { key: 'customerName', label: 'العميل' },
        { key: 'salesEgp', label: 'المبيعات (ج.م)' }
      ],
      rows: rows.map((r) => ({
        month: r.month,
        customerName: r.customerName,
        salesEgp: fromMoneyInt(r.salesInt).toNumber()
      }))
    }
  }

  if (kind === 'receivables_by_customer') {
    const rows = sqlite
      .prepare(
        `SELECT p.code, p.name, p.balance_int AS balanceInt,
                COALESCE(SUM(i.total_amount_int - i.paid_amount_int), 0) AS openInvInt
         FROM parties p
         LEFT JOIN invoices i ON i.customer_id = p.legacy_customer_id AND i.status != 'reversed'
         WHERE p.deleted_at IS NULL AND p.party_role IN ('customer', 'both')
         GROUP BY p.id
         ORDER BY balanceInt DESC`
      )
      .all() as Array<{ code: string; name: string; balanceInt: number; openInvInt: number }>
    return {
      title: 'المستحقات حسب العميل',
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'العميل' },
        { key: 'balanceEgp', label: 'الرصيد (ج.م)' },
        { key: 'openInvEgp', label: 'متبقي الفواتير (ج.م)' }
      ],
      rows: rows.map((r) => ({
        code: r.code,
        name: r.name,
        balanceEgp: showCost ? fromMoneyInt(r.balanceInt).toNumber() : '—',
        openInvEgp: showCost ? fromMoneyInt(r.openInvInt).toNumber() : '—'
      }))
    }
  }

  if (kind === 'dormant_customers') {
    const dormantDays = getSettingNum(sqlite, 'cus_dormant_days', 60)
    const rows = sqlite
      .prepare(
        `SELECT p.code, p.name, p.phone,
                MAX(po.start_date) AS lastOrderDate
         FROM parties p
         LEFT JOIN production_orders po ON po.customer_id = p.legacy_customer_id AND po.deleted_at IS NULL
         WHERE p.deleted_at IS NULL AND p.party_role IN ('customer', 'both')
         GROUP BY p.id
         HAVING lastOrderDate IS NULL OR julianday('now') - julianday(lastOrderDate) >= ?`
      )
      .all(dormantDays) as Array<{
      code: string
      name: string
      phone: string
      lastOrderDate: string | null
    }>
    return {
      title: `العملاء الخاملون (بدون أوامر خلال ${dormantDays} يوم)`,
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'العميل' },
        { key: 'phone', label: 'الهاتف' },
        { key: 'lastOrderDate', label: 'آخر أمر' }
      ],
      rows: rows.map((r) => ({
        code: r.code,
        name: r.name,
        phone: r.phone || '—',
        lastOrderDate: r.lastOrderDate ?? 'لا يوجد'
      }))
    }
  }

  if (kind === 'sales_by_department') {
    const rows = sqlite
      .prepare(
        `SELECT c.name AS customerName, po.department, COUNT(*) AS orderCount,
                COALESCE(SUM(po.selling_price_int), 0) AS salesInt
         FROM production_orders po
         JOIN customers c ON c.id = po.customer_id
         WHERE po.deleted_at IS NULL
         GROUP BY c.id, po.department`
      )
      .all() as Array<{
      customerName: string
      department: string
      orderCount: number
      salesInt: number
    }>
    return {
      title: 'المبيعات حسب القسم لكل عميل',
      columns: [
        { key: 'customerName', label: 'العميل' },
        { key: 'department', label: 'القسم' },
        { key: 'orderCount', label: 'عدد الأوامر' },
        { key: 'salesEgp', label: 'قيمة المبيعات (ج.م)' }
      ],
      rows: rows.map((r) => ({
        customerName: r.customerName,
        department: r.department,
        orderCount: r.orderCount,
        salesEgp: fromMoneyInt(r.salesInt).toNumber()
      }))
    }
  }

  if (kind === 'custody_held_by_customer') {
    const rows = sqlite
      .prepare(
        `SELECT c.name AS customerName, i.name AS itemName, i.unit,
                COALESCE(SUM(sb.qty_int), 0) AS qtyInt
         FROM stock_balances sb
         JOIN customers c ON c.id = sb.owner_customer_id
         JOIN items i ON i.id = sb.item_id
         WHERE sb.owner_type = 'customer' AND sb.qty_int > 0
         GROUP BY c.id, i.id`
      )
      .all() as Array<{ customerName: string; itemName: string; unit: string; qtyInt: number }>
    return {
      title: 'العهدة المحتفظ بها لكل عميل',
      columns: [
        { key: 'customerName', label: 'العميل' },
        { key: 'itemName', label: 'الصنف' },
        { key: 'unit', label: 'الوحدة' },
        { key: 'qty', label: 'الكمية المتبقية' }
      ],
      rows: rows.map((r) => ({
        customerName: r.customerName,
        itemName: r.itemName,
        unit: r.unit,
        qty: fromQtyInt(r.qtyInt).toNumber()
      }))
    }
  }

  if (kind === 'receivables_aging') {
    // تقادم المديونيات مجمّع لكل العملاء (حل 21): الفواتير المفتوحة بس، مقسومة
    // على أعمار الاستحقاق من تاريخ الاستحقاق، مش من تاريخ الإصدار.
    const today = new Date().toISOString().slice(0, 10)
    const invoices = sqlite
      .prepare(
        `SELECT COALESCE(
                  (SELECT p.code FROM parties p WHERE p.legacy_customer_id = c.id AND p.deleted_at IS NULL LIMIT 1),
                  c.code
                ) AS code,
                c.name AS name, i.due_date AS dueDate,
                i.total_amount_int - i.paid_amount_int AS openInt
         FROM invoices i
         JOIN customers c ON c.id = i.customer_id
         WHERE i.status != 'reversed' AND i.total_amount_int > i.paid_amount_int`
      )
      .all() as Array<{ code: string; name: string; dueDate: string; openInt: number }>

    const todayMs = new Date(`${today}T00:00:00Z`).getTime()
    const bucketTotals = { current: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 }
    const byCustomer = new Map<
      string,
      { code: string; name: string; current: number; d0_30: number; d31_60: number; d61_90: number; d90_plus: number }
    >()

    for (const invoice of invoices) {
      const dueMs = new Date(`${invoice.dueDate.slice(0, 10)}T00:00:00Z`).getTime()
      const daysOverdue = Math.floor((todayMs - dueMs) / 86400000)
      const key =
        daysOverdue <= 0 ? 'current' : daysOverdue <= 30 ? 'd0_30' : daysOverdue <= 60 ? 'd31_60' : daysOverdue <= 90 ? 'd61_90' : 'd90_plus'
      bucketTotals[key] += invoice.openInt
      const entry =
        byCustomer.get(invoice.name) ??
        { code: invoice.code, name: invoice.name, current: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 }
      entry[key] += invoice.openInt
      byCustomer.set(invoice.name, entry)
    }

    const rows = [...byCustomer.values()]
      .map((r) => ({
        code: r.code,
        name: r.name,
        currentEgp: fromMoneyInt(r.current).toNumber(),
        d0_30Egp: fromMoneyInt(r.d0_30).toNumber(),
        d31_60Egp: fromMoneyInt(r.d31_60).toNumber(),
        d61_90Egp: fromMoneyInt(r.d61_90).toNumber(),
        d90PlusEgp: fromMoneyInt(r.d90_plus).toNumber(),
        totalEgp: fromMoneyInt(r.current + r.d0_30 + r.d31_60 + r.d61_90 + r.d90_plus).toNumber()
      }))
      .sort((a, b) => b.totalEgp - a.totalEgp)

    return {
      title: 'تقادم مديونيات العملاء (0-30، 31-60، 61-90، أكثر من 90)',
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'العميل' },
        { key: 'currentEgp', label: 'غير مستحق (ج.م)' },
        { key: 'd0_30Egp', label: '0-30 يوم (ج.م)' },
        { key: 'd31_60Egp', label: '31-60 يوم (ج.م)' },
        { key: 'd61_90Egp', label: '61-90 يوم (ج.م)' },
        { key: 'd90PlusEgp', label: 'أكثر من 90 (ج.م)' },
        { key: 'totalEgp', label: 'الإجمالي (ج.م)' }
      ],
      rows,
      chartSeries: [
        { name: 'غير مستحق', value: fromMoneyInt(bucketTotals.current).toNumber() },
        { name: '0-30', value: fromMoneyInt(bucketTotals.d0_30).toNumber() },
        { name: '31-60', value: fromMoneyInt(bucketTotals.d31_60).toNumber() },
        { name: '61-90', value: fromMoneyInt(bucketTotals.d61_90).toNumber() },
        { name: 'أكثر من 90', value: fromMoneyInt(bucketTotals.d90_plus).toNumber() }
      ].filter((bucket) => bucket.value > 0)
    }
  }

  // payment_behavior
  const rows = sqlite
    .prepare(
      `SELECT c.name AS customerName, COUNT(ip.id) AS paymentCount,
              AVG(MAX(0, julianday(ip.paid_at) - julianday(i.issued_at))) AS avgDays
       FROM invoice_payments ip
       JOIN invoices i ON i.id = ip.invoice_id
       JOIN customers c ON c.id = i.customer_id
       GROUP BY c.id`
    )
    .all() as Array<{ customerName: string; paymentCount: number; avgDays: number }>
  return {
    title: 'سلوك السداد (متوسط أيام السداد)',
    columns: [
      { key: 'customerName', label: 'العميل' },
      { key: 'paymentCount', label: 'عدد الدفعات' },
      { key: 'avgDays', label: 'متوسط أيام السداد' }
    ],
    rows: rows.map((r) => ({
      customerName: r.customerName,
      paymentCount: r.paymentCount,
      avgDays: Number((r.avgDays ?? 0).toFixed(1))
    }))
  }
}
