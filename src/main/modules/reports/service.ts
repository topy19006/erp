import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { buildCogsReport } from './cogs'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import type { ReportCellValue, ReportColumn, ReportRequest, ReportResult } from '@shared/contracts'
import { MONEY_SCALE, fromMoneyInt, multiplyQtyByMoney, sumScaled } from '@shared/money'
import {
  getCustodyReconciliation,
  listStockBalances
} from '@main/modules/inventory/service'
import {
  getInventoryCostMethod,
  getLayerBalancesMap,
  getOwnStockValueInt
} from '@main/modules/inventory/costLayers'

function calcMarginPctInt(profitInt: number, revenueInt: number): number {
  if (revenueInt <= 0) return profitInt < 0 ? -100 * MONEY_SCALE : 0
  return fromMoneyInt(profitInt)
    .div(fromMoneyInt(revenueInt))
    .times(100)
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
}

export function generateReport(
  sqlite: Database.Database,
  role: UserRole,
  req: ReportRequest
): ReportResult {
  const showCost = canViewCostAndProfit(role)
  const deptFilter = req.department ? ' AND o.department = @department ' : ''

  switch (req.reportType) {
    case 'profit_by_order': {
      const rows = sqlite
        .prepare(
          `SELECT o.order_number AS orderNumber, c.name AS customerName, o.department,
                  o.total_amount_int AS revenueInt, o.total_cost_int AS costInt, o.created_at AS createdAt
           FROM orders o
           INNER JOIN customers c ON c.id = o.customer_id
           WHERE o.deleted_at IS NULL AND o.status != 'cancelled'
             AND o.created_at BETWEEN @from AND @to ${deptFilter}
           ORDER BY o.created_at DESC`
        )
        .all({ from: req.from, to: req.to, department: req.department }) as Array<{
        orderNumber: string
        customerName: string
        department: string
        revenueInt: number
        costInt: number
        createdAt: string
      }>

      const columns: ReportColumn[] = [
        { key: 'orderNumber', labelKey: 'reports.col.orderNumber', type: 'text' },
        { key: 'customerName', labelKey: 'reports.col.customer', type: 'text' },
        { key: 'department', labelKey: 'reports.col.department', type: 'text' },
        { key: 'revenueInt', labelKey: 'reports.col.revenue', type: 'money' },
        { key: 'costInt', labelKey: 'reports.col.cost', type: 'money' },
        { key: 'profitInt', labelKey: 'reports.col.profit', type: 'money' },
        { key: 'marginPctInt', labelKey: 'reports.col.marginPct', type: 'percent' },
        { key: 'createdAt', labelKey: 'reports.col.date', type: 'date' }
      ]

      const mapped = rows.map((r) => {
        const profit = r.revenueInt - r.costInt
        return {
          orderNumber: r.orderNumber,
          customerName: r.customerName,
          department: r.department,
          revenueInt: r.revenueInt,
          costInt: showCost ? r.costInt : null,
          profitInt: showCost ? profit : null,
          marginPctInt: showCost ? calcMarginPctInt(profit, r.revenueInt) : null,
          createdAt: r.createdAt
        }
      })

      const totalRev = sumScaled(rows.map((r) => r.revenueInt))
      const totalCost = sumScaled(rows.map((r) => r.costInt))
      const totalProfit = totalRev - totalCost

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        totals: {
          revenueInt: totalRev,
          costInt: showCost ? totalCost : null,
          profitInt: showCost ? totalProfit : null,
          marginPctInt: showCost ? calcMarginPctInt(totalProfit, totalRev) : null
        },
        redactedCostFields: !showCost
      }
    }

    case 'profit_by_department': {
      const rows = sqlite
        .prepare(
          `SELECT o.department, COUNT(*) AS ordersCount,
                  COALESCE(SUM(o.total_amount_int), 0) AS revenueInt,
                  COALESCE(SUM(o.total_cost_int), 0) AS costInt
           FROM orders o
           WHERE o.deleted_at IS NULL AND o.status != 'cancelled'
             AND o.created_at BETWEEN @from AND @to ${deptFilter}
           GROUP BY o.department`
        )
        .all({ from: req.from, to: req.to, department: req.department }) as Array<{
        department: string
        ordersCount: number
        revenueInt: number
        costInt: number
      }>

      const columns: ReportColumn[] = [
        { key: 'department', labelKey: 'reports.col.department', type: 'text' },
        { key: 'ordersCount', labelKey: 'reports.col.ordersCount', type: 'number' },
        { key: 'revenueInt', labelKey: 'reports.col.revenue', type: 'money' },
        { key: 'costInt', labelKey: 'reports.col.cost', type: 'money' },
        { key: 'profitInt', labelKey: 'reports.col.profit', type: 'money' },
        { key: 'marginPctInt', labelKey: 'reports.col.marginPct', type: 'percent' }
      ]

      const mapped = rows.map((r) => {
        const profit = r.revenueInt - r.costInt
        return {
          department: r.department,
          ordersCount: r.ordersCount,
          revenueInt: r.revenueInt,
          costInt: showCost ? r.costInt : null,
          profitInt: showCost ? profit : null,
          marginPctInt: showCost ? calcMarginPctInt(profit, r.revenueInt) : null
        }
      })

      const deptRev = sumScaled(rows.map((r) => r.revenueInt))
      const deptCost = sumScaled(rows.map((r) => r.costInt))
      const deptProfit = deptRev - deptCost

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        totals: {
          revenueInt: deptRev,
          costInt: showCost ? deptCost : null,
          profitInt: showCost ? deptProfit : null,
          marginPctInt: showCost ? calcMarginPctInt(deptProfit, deptRev) : null
        },
        redactedCostFields: !showCost
      }
    }

    case 'production_profitability': {
      const poDeptFilter = req.department ? ' AND po.department = @department ' : ''
      const rows = sqlite
        .prepare(
          `SELECT po.order_number AS orderNumber, c.name AS customerName, po.department,
                  po.status, po.qty,
                  po.estimated_cost_int AS costInt,
                  po.selling_price_int AS revenueInt,
                  po.profit_int AS profitInt,
                  po.profit_margin_pct_int AS marginPctInt,
                  substr(po.created_at, 1, 10) AS createdAt
           FROM production_orders po
           INNER JOIN customers c ON c.id = po.customer_id
           WHERE po.deleted_at IS NULL AND po.status != 'cancelled'
             AND substr(po.created_at, 1, 10) BETWEEN @from AND @to ${poDeptFilter}
           ORDER BY po.id DESC`
        )
        .all({ from: req.from, to: req.to, department: req.department }) as Array<{
        orderNumber: string
        customerName: string
        department: string
        status: string
        qty: number
        costInt: number
        revenueInt: number
        profitInt: number
        marginPctInt: number
        createdAt: string
      }>

      const columns: ReportColumn[] = [
        { key: 'orderNumber', labelKey: 'reports.col.orderNumber', type: 'text' },
        { key: 'customerName', labelKey: 'reports.col.customer', type: 'text' },
        { key: 'department', labelKey: 'reports.col.department', type: 'text' },
        { key: 'qty', labelKey: 'reports.col.qty', type: 'number' },
        { key: 'unitCostInt', labelKey: 'reports.col.unitCostSingle', type: 'money' },
        { key: 'revenueInt', labelKey: 'reports.col.revenue', type: 'money' },
        { key: 'costInt', labelKey: 'reports.col.cost', type: 'money' },
        { key: 'profitInt', labelKey: 'reports.col.profit', type: 'money' },
        { key: 'marginPctInt', labelKey: 'reports.col.marginPct', type: 'percent' },
        { key: 'createdAt', labelKey: 'reports.col.date', type: 'date' }
      ]

      const mapped = rows.map((r) => ({
        orderNumber: r.orderNumber,
        customerName: r.customerName,
        department: r.department,
        qty: r.qty,
        unitCostInt: showCost && r.qty > 0 ? Math.round(r.costInt / r.qty) : null,
        revenueInt: r.revenueInt,
        costInt: showCost ? r.costInt : null,
        profitInt: showCost ? r.profitInt : null,
        marginPctInt: showCost ? r.marginPctInt : null,
        createdAt: r.createdAt
      }))

      const totalRev = sumScaled(rows.map((r) => r.revenueInt))
      const totalCost = sumScaled(rows.map((r) => r.costInt))
      const totalProfit = totalRev - totalCost

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        totals: {
          revenueInt: totalRev,
          costInt: showCost ? totalCost : null,
          profitInt: showCost ? totalProfit : null,
          marginPctInt: showCost ? calcMarginPctInt(totalProfit, totalRev) : null
        },
        redactedCostFields: !showCost
      }
    }

    case 'cogs_summary': {
      return buildCogsReport(sqlite, role, req.from, req.to, req.department)
    }
    case 'financial_summary': {
      const invSummary = sqlite
        .prepare(
          `SELECT COALESCE(SUM(total_amount_int), 0) AS invoicedInt,
                  COALESCE(SUM(paid_amount_int), 0) AS collectedInt,
                  COALESCE(SUM(total_amount_int - paid_amount_int), 0) AS receivablesInt
           FROM invoices
           WHERE status = 'issued' AND substr(issued_at, 1, 10) BETWEEN @from AND @to`
        )
        .get({ from: req.from, to: req.to }) as {
        invoicedInt: number
        collectedInt: number
        receivablesInt: number
      }

      const ordersSummary = sqlite
        .prepare(
          `SELECT COALESCE(SUM(total_amount_int), 0) AS ordersRevenueInt,
                  COALESCE(SUM(total_cost_int), 0) AS ordersCostInt
           FROM orders
           WHERE deleted_at IS NULL AND status != 'cancelled'
             AND substr(created_at, 1, 10) BETWEEN @from AND @to ${deptFilter}`
        )
        .get({ from: req.from, to: req.to, department: req.department }) as {
        ordersRevenueInt: number
        ordersCostInt: number
      }

      const payrollSummary = sqlite
        .prepare(
          `SELECT COALESCE(SUM(net_pay_int), 0) AS payrollInt
           FROM payroll_runs
           WHERE substr(created_at, 1, 10) BETWEEN @from AND @to`
        )
        .get({ from: req.from, to: req.to }) as { payrollInt: number }

      const expensesSummary = sqlite
        .prepare(
          `SELECT COALESCE(SUM(amount_int), 0) AS expensesInt
           FROM expenses
           WHERE deleted_at IS NULL AND expense_date BETWEEN @from AND @to`
        )
        .get({ from: req.from, to: req.to }) as { expensesInt: number }

      const operatingProfitInt = ordersSummary.ordersRevenueInt - ordersSummary.ordersCostInt
      const netCashflowInt =
        invSummary.collectedInt -
        ordersSummary.ordersCostInt -
        payrollSummary.payrollInt -
        expensesSummary.expensesInt

      const columns: ReportColumn[] = [
        { key: 'metric', labelKey: 'reports.col.metric', type: 'text' },
        { key: 'amountInt', labelKey: 'reports.col.amount', type: 'money' },
        { key: 'notes', labelKey: 'reports.col.notes', type: 'text' }
      ]

      const rows: Record<string, ReportCellValue>[] = [
        {
          metric: 'إجمالي الإيرادات المفوترة',
          amountInt: invSummary.invoicedInt,
          notes: 'مجموع الفواتير المصدرة خلال الفترة'
        },
        {
          metric: 'التحصيل النقدي الفعلي',
          amountInt: invSummary.collectedInt,
          notes: 'المدفوعات المستلمة نقداً وبنكياً'
        },
        {
          metric: 'مديونيات العملاء المتبقية',
          amountInt: invSummary.receivablesInt,
          notes: 'فواتير مفتوحة قيد التحصيل'
        },
        {
          metric: 'إجمالي تكاليف الأوامر',
          amountInt: showCost ? ordersSummary.ordersCostInt : null,
          notes: 'تكاليف التشغيل والخامات للأوامر غير الملغاة'
        },
        {
          metric: 'صافي الأرباح التشغيلية',
          amountInt: showCost ? operatingProfitInt : null,
          notes: 'إيرادات الأوامر مطروحاً منها التكاليف'
        },
        {
          metric: 'إجمالي الرواتب والأجور المصروفة',
          amountInt: showCost ? payrollSummary.payrollInt : null,
          notes: 'صافي مسيّر الرواتب المعتمد'
        },
        {
          metric: 'المصروفات التشغيلية العمومية',
          amountInt: showCost ? expensesSummary.expensesInt : null,
          notes: 'إيجار، كهرباء، صيانة، ومستلزمات'
        },
        {
          metric: 'صافي التدفق النقدي',
          amountInt: showCost ? netCashflowInt : null,
          notes: 'التحصيل الفعلي مطروحاً منه التكاليف والرواتب والمصروفات'
        }
      ]

      return {
        reportType: req.reportType,
        columns,
        rows,
        totals: {
          revenueInt: invSummary.invoicedInt,
          costInt: showCost ? ordersSummary.ordersCostInt + expensesSummary.expensesInt : null,
          profitInt: showCost ? operatingProfitInt - expensesSummary.expensesInt : null,
          remainingInt: invSummary.receivablesInt
        },
        redactedCostFields: !showCost
      }
    }

    case 'top_customers': {
      const rows = sqlite
        .prepare(
          `SELECT c.name AS customerName, COUNT(o.id) AS ordersCount,
                  COALESCE(SUM(o.total_amount_int), 0) AS revenueInt,
                  COALESCE(SUM(o.total_cost_int), 0) AS costInt
           FROM orders o
           INNER JOIN customers c ON c.id = o.customer_id
           WHERE o.deleted_at IS NULL AND o.status != 'cancelled'
             AND substr(o.created_at, 1, 10) BETWEEN @from AND @to ${deptFilter}
           GROUP BY c.id
           ORDER BY revenueInt DESC`
        )
        .all({ from: req.from, to: req.to, department: req.department }) as Array<{
        customerName: string
        ordersCount: number
        revenueInt: number
        costInt: number
      }>

      const columns: ReportColumn[] = [
        { key: 'customerName', labelKey: 'reports.col.customer', type: 'text' },
        { key: 'ordersCount', labelKey: 'reports.col.ordersCount', type: 'number' },
        { key: 'revenueInt', labelKey: 'reports.col.revenue', type: 'money' },
        { key: 'costInt', labelKey: 'reports.col.cost', type: 'money' },
        { key: 'profitInt', labelKey: 'reports.col.profit', type: 'money' },
        { key: 'marginPctInt', labelKey: 'reports.col.marginPct', type: 'percent' }
      ]

      const mapped = rows.map((r) => {
        const profit = r.revenueInt - r.costInt
        return {
          customerName: r.customerName,
          ordersCount: r.ordersCount,
          revenueInt: r.revenueInt,
          costInt: showCost ? r.costInt : null,
          profitInt: showCost ? profit : null,
          marginPctInt: showCost ? calcMarginPctInt(profit, r.revenueInt) : null
        }
      })

      const totalRev = sumScaled(rows.map((r) => r.revenueInt))
      const totalCost = sumScaled(rows.map((r) => r.costInt))
      const totalProfit = totalRev - totalCost

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        totals: {
          revenueInt: totalRev,
          costInt: showCost ? totalCost : null,
          profitInt: showCost ? totalProfit : null,
          marginPctInt: showCost ? calcMarginPctInt(totalProfit, totalRev) : null
        },
        redactedCostFields: !showCost
      }
    }

    case 'monthly_sales': {
      const rows = sqlite
        .prepare(
          `SELECT substr(o.created_at, 1, 7) AS month, COUNT(*) AS ordersCount,
                  COALESCE(SUM(o.total_amount_int), 0) AS revenueInt,
                  COALESCE(SUM(o.total_cost_int), 0) AS costInt
           FROM orders o
           WHERE o.deleted_at IS NULL AND o.status != 'cancelled'
             AND substr(o.created_at, 1, 10) BETWEEN @from AND @to ${deptFilter}
           GROUP BY substr(o.created_at, 1, 7)
           ORDER BY month DESC`
        )
        .all({ from: req.from, to: req.to, department: req.department }) as Array<{
        month: string
        ordersCount: number
        revenueInt: number
        costInt: number
      }>

      const columns: ReportColumn[] = [
        { key: 'month', labelKey: 'reports.col.month', type: 'text' },
        { key: 'ordersCount', labelKey: 'reports.col.ordersCount', type: 'number' },
        { key: 'revenueInt', labelKey: 'reports.col.revenue', type: 'money' },
        { key: 'costInt', labelKey: 'reports.col.cost', type: 'money' },
        { key: 'profitInt', labelKey: 'reports.col.profit', type: 'money' },
        { key: 'marginPctInt', labelKey: 'reports.col.marginPct', type: 'percent' }
      ]

      const mapped = rows.map((r) => {
        const profit = r.revenueInt - r.costInt
        return {
          month: r.month,
          ordersCount: r.ordersCount,
          revenueInt: r.revenueInt,
          costInt: showCost ? r.costInt : null,
          profitInt: showCost ? profit : null,
          marginPctInt: showCost ? calcMarginPctInt(profit, r.revenueInt) : null
        }
      })

      const totalRev = sumScaled(rows.map((r) => r.revenueInt))
      const totalCost = sumScaled(rows.map((r) => r.costInt))
      const totalProfit = totalRev - totalCost

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        totals: {
          revenueInt: totalRev,
          costInt: showCost ? totalCost : null,
          profitInt: showCost ? totalProfit : null,
          marginPctInt: showCost ? calcMarginPctInt(totalProfit, totalRev) : null
        },
        redactedCostFields: !showCost
      }
    }

    case 'material_consumption': {
      const rows = sqlite
        .prepare(
          `SELECT i.sku, i.name, i.unit,
                  COALESCE(SUM(sm.qty_int), 0) AS consumedQtyInt,
                  COALESCE(AVG(sm.unit_cost_int), i.avg_cost_int) AS avgUnitCostInt
           FROM stock_movements sm
           INNER JOIN items i ON i.id = sm.item_id
           -- 'issue_to_order' هو نوع الصرف اللي التطبيق بيسجله فعلاً، و'out' نوع قديم
           -- لسه موجود في بيانات التنصيبات القديمة. الاعتماد على 'out' لوحده كان بيخلي
           -- تقرير الاستهلاك فاضي على أي بيانات جديدة.
           WHERE sm.movement_type IN ('issue_to_order', 'out')
             AND sm.created_at BETWEEN @from AND @to
           GROUP BY i.id
           ORDER BY consumedQtyInt DESC`
        )
        .all({ from: req.from, to: req.to }) as Array<{
        sku: string
        name: string
        unit: string
        consumedQtyInt: number
        avgUnitCostInt: number
      }>

      const columns: ReportColumn[] = [
        { key: 'sku', labelKey: 'reports.col.sku', type: 'text' },
        { key: 'name', labelKey: 'reports.col.itemName', type: 'text' },
        { key: 'unit', labelKey: 'reports.col.unit', type: 'text' },
        { key: 'consumedQtyInt', labelKey: 'reports.col.consumedQty', type: 'qty' },
        { key: 'totalCostInt', labelKey: 'reports.col.totalCost', type: 'money' }
      ]

      const mapped = rows.map((r) => ({
        sku: r.sku,
        name: r.name,
        unit: r.unit,
        consumedQtyInt: r.consumedQtyInt,
        totalCostInt: showCost ? multiplyQtyByMoney(r.consumedQtyInt, Math.round(r.avgUnitCostInt)) : null
      }))

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        redactedCostFields: !showCost
      }
    }

    case 'inventory_valuation': {
      const costMethod = getInventoryCostMethod(sqlite)
      const layerBalances = costMethod === 'fifo' ? getLayerBalancesMap(sqlite) : undefined
      const rows = sqlite
        .prepare(
          `SELECT i.id AS itemId, i.sku, i.name, i.unit,
                  COALESCE(SUM(CASE WHEN sb.owner_type = 'own' THEN sb.qty_int ELSE 0 END), 0) AS currentQtyInt,
                  i.avg_cost_int AS avgCostInt
           FROM items i
           LEFT JOIN stock_balances sb ON sb.item_id = i.id
           WHERE i.deleted_at IS NULL
           GROUP BY i.id
           HAVING currentQtyInt != 0
           ORDER BY i.name ASC`
        )
        .all() as Array<{
        itemId: number
        sku: string
        name: string
        unit: string
        currentQtyInt: number
        avgCostInt: number
      }>

      const columns: ReportColumn[] = [
        { key: 'sku', labelKey: 'reports.col.sku', type: 'text' },
        { key: 'name', labelKey: 'reports.col.itemName', type: 'text' },
        { key: 'unit', labelKey: 'reports.col.unit', type: 'text' },
        { key: 'currentQtyInt', labelKey: 'reports.col.currentQty', type: 'qty' },
        { key: 'avgCostInt', labelKey: 'reports.col.unitCost', type: 'money' },
        { key: 'valuationInt', labelKey: 'reports.col.valuation', type: 'money' }
      ]

      const valueInts = rows.map((r) =>
        getOwnStockValueInt(
          sqlite,
          costMethod,
          r.itemId,
          r.currentQtyInt,
          r.avgCostInt,
          layerBalances
        )
      )
      const mapped = rows.map((r, idx) => {
        const valueInt = valueInts[idx] ?? 0
        return {
          sku: r.sku,
          name: r.name,
          unit: r.unit,
          currentQtyInt: r.currentQtyInt,
          avgCostInt: showCost
            ? r.currentQtyInt !== 0
              ? valueInt / (r.currentQtyInt / 1000)
              : r.avgCostInt
            : null,
          valuationInt: showCost ? valueInt : null
        }
      })

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        totals: {
          valuationInt: showCost ? sumScaled(valueInts) : null
        },
        redactedCostFields: !showCost
      }
    }

    case 'receivables': {
      const rows = sqlite
        .prepare(
          `SELECT inv.invoice_number AS invoiceNumber, c.name AS customerName,
                  inv.total_amount_int AS totalAmountInt, inv.paid_amount_int AS paidAmountInt,
                  (inv.total_amount_int - inv.paid_amount_int) AS remainingInt,
                  inv.issued_at AS issuedAt, inv.due_date AS dueDate
           FROM invoices inv
           INNER JOIN customers c ON c.id = inv.customer_id
           WHERE inv.status = 'issued' AND inv.total_amount_int > inv.paid_amount_int
             AND inv.issued_at BETWEEN @from AND @to
           ORDER BY inv.due_date ASC`
        )
        .all({ from: req.from, to: req.to }) as Array<{
        invoiceNumber: string
        customerName: string
        totalAmountInt: number
        paidAmountInt: number
        remainingInt: number
        issuedAt: string
        dueDate: string
      }>

      const columns: ReportColumn[] = [
        { key: 'invoiceNumber', labelKey: 'reports.col.invoiceNumber', type: 'text' },
        { key: 'customerName', labelKey: 'reports.col.customer', type: 'text' },
        { key: 'totalAmountInt', labelKey: 'reports.col.total', type: 'money' },
        { key: 'paidAmountInt', labelKey: 'reports.col.paid', type: 'money' },
        { key: 'remainingInt', labelKey: 'reports.col.remaining', type: 'money' },
        { key: 'dueDate', labelKey: 'reports.col.dueDate', type: 'date' }
      ]

      return {
        reportType: req.reportType,
        columns,
        rows: rows as Record<string, ReportCellValue>[],
        totals: {
          remainingInt: sumScaled(rows.map((r) => r.remainingInt))
        },
        redactedCostFields: false
      }
    }

    case 'productivity': {
      const rows = sqlite
        .prepare(
          `SELECT worker_name AS workerName, department,
                  COALESCE(SUM(pieces_completed), 0) AS totalPieces,
                  COALESCE(SUM(hours_worked_int), 0) AS totalHoursInt
           FROM production_logs
           WHERE work_date BETWEEN @from AND @to
           GROUP BY worker_name, department
           ORDER BY totalPieces DESC`
        )
        .all({ from: req.from, to: req.to }) as Array<{
        workerName: string
        department: string
        totalPieces: number
        totalHoursInt: number
      }>

      const columns: ReportColumn[] = [
        { key: 'workerName', labelKey: 'reports.col.worker', type: 'text' },
        { key: 'department', labelKey: 'reports.col.department', type: 'text' },
        { key: 'totalPieces', labelKey: 'reports.col.pieces', type: 'number' },
        { key: 'totalHoursInt', labelKey: 'reports.col.hours', type: 'qty' }
      ]

      return {
        reportType: req.reportType,
        columns,
        rows: rows as Record<string, ReportCellValue>[],
        redactedCostFields: false
      }
    }

    case 'piecework': {
      const rows = sqlite
        .prepare(
          `SELECT pl.worker_name AS workerName, o.order_number AS orderNumber,
                  pl.pieces_completed AS piecesCompleted,
                  pl.piece_rate_int AS pieceRateInt,
                  (pl.pieces_completed * pl.piece_rate_int) AS earnedInt,
                  pl.work_date AS workDate
           FROM production_logs pl
           INNER JOIN orders o ON o.id = pl.order_id
           WHERE pl.work_date BETWEEN @from AND @to
           ORDER BY pl.work_date DESC`
        )
        .all({ from: req.from, to: req.to }) as Array<{
        workerName: string
        orderNumber: string
        piecesCompleted: number
        pieceRateInt: number
        earnedInt: number
        workDate: string
      }>

      const columns: ReportColumn[] = [
        { key: 'workerName', labelKey: 'reports.col.worker', type: 'text' },
        { key: 'orderNumber', labelKey: 'reports.col.orderNumber', type: 'text' },
        { key: 'piecesCompleted', labelKey: 'reports.col.pieces', type: 'number' },
        { key: 'pieceRateInt', labelKey: 'reports.col.pieceRate', type: 'money' },
        { key: 'earnedInt', labelKey: 'reports.col.earned', type: 'money' },
        { key: 'workDate', labelKey: 'reports.col.date', type: 'date' }
      ]

      // Note: piecework wage/rate is hidden from non-authorized roles if needed
      const mapped = rows.map((r) => ({
        workerName: r.workerName,
        orderNumber: r.orderNumber,
        piecesCompleted: r.piecesCompleted,
        pieceRateInt: showCost ? r.pieceRateInt : null,
        earnedInt: showCost ? r.earnedInt : null,
        workDate: r.workDate
      }))

      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        redactedCostFields: !showCost
      }
    }

    case 'stock_by_location':
    case 'stock_by_owner': {
      const balances = listStockBalances(sqlite, role)
      const columns: ReportColumn[] = [
        { key: 'sku', labelKey: 'reports.col.sku', type: 'text' },
        { key: 'itemName', labelKey: 'reports.col.itemName', type: 'text' },
        { key: 'locationName', labelKey: 'inventory.location', type: 'text' },
        { key: 'ownerLabel', labelKey: 'inventory.owner', type: 'text' },
        { key: 'unit', labelKey: 'reports.col.unit', type: 'text' },
        { key: 'qtyInt', labelKey: 'reports.col.currentQty', type: 'qty' },
        { key: 'valueInt', labelKey: 'reports.col.valuation', type: 'money' }
      ]
      const mapped = balances.map((b) => ({
        sku: b.sku,
        itemName: b.itemName,
        locationName: b.locationName,
        ownerLabel: b.ownerType === 'own' ? 'ملك المصنع' : `أمانة: ${b.ownerCustomerName ?? ''}`,
        unit: b.unit,
        qtyInt: b.qtyInt,
        valueInt: b.ownerType === 'own' ? b.valueInt : null
      }))
      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        redactedCostFields: !showCost
      }
    }

    case 'custody_reconciliation': {
      const recon = getCustodyReconciliation(sqlite)
      const columns: ReportColumn[] = [
        { key: 'customerName', labelKey: 'reports.col.customer', type: 'text' },
        { key: 'itemName', labelKey: 'reports.col.itemName', type: 'text' },
        { key: 'unit', labelKey: 'reports.col.unit', type: 'text' },
        { key: 'receivedInt', labelKey: 'inventory.received', type: 'qty' },
        { key: 'usedInt', labelKey: 'inventory.used', type: 'qty' },
        { key: 'returnedInt', labelKey: 'inventory.returned', type: 'qty' },
        { key: 'wasteInt', labelKey: 'inventory.waste', type: 'qty' },
        { key: 'remainingInt', labelKey: 'inventory.remaining', type: 'qty' },
        { key: 'diffInt', labelKey: 'inventory.diff', type: 'qty' }
      ]
      const mapped = recon.map((r) => ({
        customerName: r.customerName,
        itemName: r.itemName,
        unit: r.unit,
        receivedInt: r.receivedInt,
        usedInt: r.usedInt,
        returnedInt: r.returnedInt,
        wasteInt: r.wasteInt,
        remainingInt: r.remainingInt,
        diffInt: r.diffInt
      }))
      return {
        reportType: req.reportType,
        columns,
        rows: mapped,
        redactedCostFields: false
      }
    }
  }
}
