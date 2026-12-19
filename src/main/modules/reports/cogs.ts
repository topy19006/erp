import type Database from 'better-sqlite3'
import type { ReportColumn, ReportResult, ReportCellValue } from '@shared/contracts'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'

/**
 * أوضاع تكلفة البضاعة المبيعة (COGS):
 * - estimated: التكلفة التقديرية المسجلة على الأمر وقت الموافقة
 * - actual: التكلفة الفعلية (بعد صرف الخامات وتسجيل الإنتاج)
 * - hybrid: الفعلي لو الأمر عليه تكلفة فعلية، وإلا التقديري
 */
export type CogsMode = 'estimated' | 'actual' | 'hybrid'

export const COGS_MODES: readonly CogsMode[] = ['estimated', 'actual', 'hybrid']

export const COGS_MODE_LABELS: Record<CogsMode, string> = {
  estimated: 'تقديري',
  actual: 'فعلي',
  hybrid: 'هجين (فعلي لو موجود وإلا تقديري)'
}

export function normalizeCogsMode(raw: string | null | undefined): CogsMode {
  const v = (raw ?? '').trim().toLowerCase()
  return (COGS_MODES as readonly string[]).includes(v) ? (v as CogsMode) : 'hybrid'
}

export function readCogsMode(sqlite: Database.Database): CogsMode {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'cogs_mode'`).get() as
    | { value: string }
    | undefined
  return normalizeCogsMode(row?.value)
}

/** بيختار التكلفة اللي تدخل في التقرير حسب الوضع. */
export function pickCogsCostInt(
  mode: CogsMode,
  row: { estimatedCostInt: number; actualCostInt: number; hasActualConsumption: boolean }
): number {
  const estimated = Math.max(0, row.estimatedCostInt)
  const actual = Math.max(0, row.actualCostInt)
  if (mode === 'estimated') return estimated
  if (mode === 'actual') return actual
  return row.hasActualConsumption && actual > 0 ? actual : estimated
}

export interface CogsRow {
  orderNumber: string
  customerName: string
  department: string
  qty: number
  revenueInt: number
  estimatedCostInt: number
  actualCostInt: number
  cogsInt: number
  profitInt: number
  marginPctInt: number
  costSource: string
}

export function getCogsRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  mode: CogsMode,
  department?: string | null
): CogsRow[] {
  const deptFilter = department ? ' AND po.department = @department ' : ''
  const rows = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, COALESCE(c.name, '') AS customerName,
              po.department, po.qty,
              COALESCE(po.selling_price_int, 0) AS revenueInt,
              COALESCE(po.estimated_cost_int, 0) AS estimatedCostInt,
              COALESCE(po.actual_cost_int, 0) AS actualCostInt,
              (SELECT COUNT(*) FROM order_cost_lines l
                WHERE l.production_order_id = po.id AND COALESCE(l.actual_int, 0) > 0) AS actualLineCount,
              (SELECT COUNT(*) FROM stock_movements m
                WHERE m.production_order_id = po.id AND m.movement_type IN ('issue', 'out')
                  AND m.qty_int < 0) AS consumptionCount
       FROM production_orders po
       LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL AND po.status != 'cancelled'
         AND substr(po.created_at, 1, 10) BETWEEN @from AND @to ${deptFilter}
       ORDER BY po.created_at DESC`
    )
    .all({ from, to, department }) as Array<{
    orderNumber: string
    customerName: string
    department: string
    qty: number
    revenueInt: number
    estimatedCostInt: number
    actualCostInt: number
    actualLineCount: number
    consumptionCount: number
  }>

  return rows.map((r) => {
    const hasActualConsumption = r.actualLineCount > 0 || r.consumptionCount > 0
    const cogsInt = pickCogsCostInt(mode, {
      estimatedCostInt: r.estimatedCostInt,
      actualCostInt: r.actualCostInt,
      hasActualConsumption
    })
    const profitInt = r.revenueInt - cogsInt
    const marginPctInt =
      r.revenueInt > 0 ? Math.round((profitInt / r.revenueInt) * 100 * 10000) : 0
    const costSource =
      mode === 'estimated'
        ? 'تقديري'
        : mode === 'actual'
          ? 'فعلي'
          : hasActualConsumption && r.actualCostInt > 0
            ? 'فعلي'
            : 'تقديري (لا يوجد فعلي)'
    return {
      orderNumber: r.orderNumber,
      customerName: r.customerName,
      department: r.department,
      qty: r.qty,
      revenueInt: r.revenueInt,
      estimatedCostInt: r.estimatedCostInt,
      actualCostInt: r.actualCostInt,
      cogsInt,
      profitInt,
      marginPctInt,
      costSource
    }
  })
}

export function buildCogsReport(
  sqlite: Database.Database,
  role: UserRole,
  from: string,
  to: string,
  department?: string | null,
  modeOverride?: CogsMode
): ReportResult {
  const showCost = canViewCostAndProfit(role)
  const mode = modeOverride ?? readCogsMode(sqlite)
  const rows = getCogsRows(sqlite, from, to, mode, department)

  const totals = rows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenueInt,
      estimated: acc.estimated + r.estimatedCostInt,
      actual: acc.actual + r.actualCostInt,
      cogs: acc.cogs + r.cogsInt,
      profit: acc.profit + r.profitInt
    }),
    { revenue: 0, estimated: 0, actual: 0, cogs: 0, profit: 0 }
  )

  const columns: ReportColumn[] = [
    { key: 'orderNumber', labelKey: 'reports.col.orderNumber', type: 'text' },
    { key: 'customerName', labelKey: 'reports.col.customer', type: 'text' },
    { key: 'department', labelKey: 'reports.col.department', type: 'text' },
    { key: 'revenueInt', labelKey: 'reports.col.revenue', type: 'money' },
    { key: 'estimatedCostInt', labelKey: 'reports.col.estimatedCost', type: 'money' },
    { key: 'actualCostInt', labelKey: 'reports.col.actualCost', type: 'money' },
    { key: 'cogsInt', labelKey: 'reports.col.cogs', type: 'money' },
    { key: 'profitInt', labelKey: 'reports.col.profit', type: 'money' },
    { key: 'marginPctInt', labelKey: 'reports.col.marginPct', type: 'percent' },
    { key: 'costSource', labelKey: 'reports.col.costSource', type: 'text' }
  ]

  const body: Record<string, ReportCellValue>[] = showCost
    ? rows.map((r) => ({
        orderNumber: r.orderNumber,
        customerName: r.customerName,
        department: r.department,
        revenueInt: r.revenueInt,
        estimatedCostInt: r.estimatedCostInt,
        actualCostInt: r.actualCostInt,
        cogsInt: r.cogsInt,
        profitInt: r.profitInt,
        marginPctInt: r.marginPctInt,
        costSource: r.costSource
      }))
    : rows.map((r) => ({
        orderNumber: r.orderNumber,
        customerName: r.customerName,
        department: r.department,
        revenueInt: r.revenueInt,
        estimatedCostInt: null,
        actualCostInt: null,
        cogsInt: null,
        profitInt: null,
        marginPctInt: null,
        costSource: r.costSource
      }))

  return {
    reportType: 'cogs_summary',
    columns,
    rows: body,
    totals: showCost
      ? {
          orderNumber: `وضع التكلفة: ${COGS_MODE_LABELS[mode]}`,
          revenueInt: totals.revenue,
          estimatedCostInt: totals.estimated,
          actualCostInt: totals.actual,
          cogsInt: totals.cogs,
          profitInt: totals.profit,
          marginPctInt:
            totals.revenue > 0 ? Math.round((totals.profit / totals.revenue) * 100 * 10000) : 0
        }
      : undefined,
    redactedCostFields: !showCost
  }
}
