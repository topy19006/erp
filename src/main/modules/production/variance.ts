import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { canViewCostAndProfit } from '@shared/constants'
import type { OrderVarianceDto } from '@shared/productionFloorContracts'
import {
  canonicalFloorStatus,
  categorizeCostLine,
  summarizeVariance,
  type VarianceCategory,
  type VarianceLineInput
} from '@shared/productionWorkflow'
import { writeAuditLog } from '@main/services/audit'
import { getIssuedMaterialInt } from './materials'
import { getActualLaborCostInt } from './timeTickets'

/**
 * التكلفة الفعلية مقابل المقدّرة (الحل 24).
 *
 * المقدّر من دفتر بنود الأمر (order_cost_lines) مصنّف لمواد/عمالة/غيرها،
 * والفعلي = صرف المواد المُرحّل + تذاكر الوقت + الباقي من التكلفة الفعلية المسجلة على الأمر.
 * الإغلاق بيثبّت الفعلي والفرق على الأمر نفسه ويقفله.
 */

interface OrderRow {
  id: number
  orderNumber: string
  status: string
  qty: number
  estimatedCostInt: number
  actualCostInt: number
  sellingPriceInt: number
  closedAt: string | null
}

function getOrder(sqlite: Database.Database, orderId: number): OrderRow {
  const row = sqlite
    .prepare(
      `SELECT id, order_number AS orderNumber, status, qty,
              estimated_cost_int AS estimatedCostInt, actual_cost_int AS actualCostInt,
              selling_price_int AS sellingPriceInt, closed_at AS closedAt
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(orderId) as OrderRow | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')
  return row
}

function estimatedBuckets(
  sqlite: Database.Database,
  orderId: number
): Record<VarianceCategory, number> {
  const rows = sqlite
    .prepare(
      `SELECT category, COALESCE(SUM(estimated_int), 0) AS estimatedInt
       FROM order_cost_lines WHERE production_order_id = ? GROUP BY category`
    )
    .all(orderId) as Array<{ category: string; estimatedInt: number }>

  const buckets: Record<VarianceCategory, number> = { materials: 0, labor: 0, quality: 0, other: 0 }
  for (const row of rows) {
    buckets[categorizeCostLine(row.category)] += row.estimatedInt
  }
  return buckets
}

/**
 * تكلفة الجودة/إعادة التشغيل المسجلة على الأمر (حل 27) — بتطلع بند منفصل
 * في التقرير، ومش بتتحسب في المخزون ولا في سعر الوحدة المطبوعة.
 */
function getQualityCostInt(sqlite: Database.Database, orderId: number): number {
  const exists = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'silk_quality_issues'`)
    .get() as { name: string } | undefined
  if (!exists) return 0
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(cost_int), 0) AS costInt FROM silk_quality_issues
       WHERE production_order_id = ? AND charged_to = 'shop'`
    )
    .get(orderId) as { costInt: number }
  return row.costInt
}

export function computeOrderVariance(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): OrderVarianceDto {
  const showCost = canViewCostAndProfit(role)
  const order = getOrder(sqlite, orderId)
  const buckets = estimatedBuckets(sqlite, orderId)

  const materialsActualInt = getIssuedMaterialInt(sqlite, orderId)
  const laborActualInt = getActualLaborCostInt(sqlite, orderId)

  // تكلفة الجودة/إعادة التشغيل بتتسجل على الأمر ومندمجة في التكلفة الفعلية،
  // فبنشيلها من «الباقي» وبنطلعها بند لوحده عشان الحساب يبان صح.
  const qualityActualInt = getQualityCostInt(sqlite, orderId)

  // الباقي: لو المستخدم سجّل تكلفة فعلية إجمالية على الأمر أكبر من المواد + العمالة
  const recordedActualInt = order.actualCostInt
  const knownActualInt = materialsActualInt + laborActualInt + qualityActualInt
  const otherActualInt = recordedActualInt > knownActualInt ? recordedActualInt - knownActualInt : 0

  const lines: VarianceLineInput[] = [
    { category: 'materials', estimatedInt: buckets.materials, actualInt: materialsActualInt },
    { category: 'labor', estimatedInt: buckets.labor, actualInt: laborActualInt },
    { category: 'other', estimatedInt: buckets.other, actualInt: otherActualInt }
  ]
  if (qualityActualInt > 0) {
    // مفيش تقدير للتكلفة دي في دفتر الأمر، فالمقدّر صفر والفرق = الفعلي
    lines.splice(2, 0, { category: 'quality', estimatedInt: 0, actualInt: qualityActualInt })
  }
  const summary = summarizeVariance(lines)

  const issueCount = (
    sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt FROM production_material_issues
         WHERE production_order_id = ? AND status = 'posted'`
      )
      .get(orderId) as { cnt: number }
  ).cnt
  const ticketCount = (
    sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM production_time_tickets WHERE production_order_id = ?`)
      .get(orderId) as { cnt: number }
  ).cnt

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: canonicalFloorStatus(order.status),
    rawStatus: order.status,
    estimatedInt: showCost ? summary.estimatedInt : null,
    actualInt: showCost ? summary.actualInt : null,
    varianceInt: showCost ? summary.varianceInt : null,
    variancePctInt: showCost ? summary.variancePctInt : null,
    overBudget: summary.overBudget,
    lines: summary.lines,
    closedAt: order.closedAt,
    materialIssueCount: issueCount,
    ticketCount
  }
}

/**
 * إغلاق الأمر: يثبّت التكلفة الفعلية والفرق على الأمر ويقفله،
 * وبعد كده مفيش صرف مواد أو تذاكر وقت جديدة عليه.
 */
export function closeOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  orderId: number,
  note: string
): OrderVarianceDto {
  const order = getOrder(sqlite, orderId)
  if (order.closedAt) throw new Error('الأمر مقفول بالفعل')
  const status = canonicalFloorStatus(order.status)
  if (status !== 'finishing' && status !== 'delivered') {
    throw new Error('الأمر يتقفل بعد التشطيب أو التسليم — مش قبل كده')
  }

  const variance = computeOrderVariance(sqlite, role, orderId)
  const actualInt = variance.actualInt ?? order.actualCostInt
  const estimatedInt = variance.estimatedInt ?? order.estimatedCostInt
  const varianceInt = actualInt - estimatedInt
  const variancePctInt =
    estimatedInt > 0 ? Math.round((varianceInt * 10000) / estimatedInt) : 0
  const profitInt = order.sellingPriceInt - actualInt
  const marginPctInt =
    order.sellingPriceInt > 0 ? Math.round((profitInt * 10000) / order.sellingPriceInt) : 0
  const nowIso = new Date().toISOString()

  sqlite
    .prepare(
      `UPDATE production_orders
       SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ?,
           variance_int = ?, variance_pct_int = ?, closed_at = ?, closed_by_user_id = ?
       WHERE id = ?`
    )
    .run(actualInt, profitInt, marginPctInt, varianceInt, variancePctInt, nowIso, actorUserId, orderId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CLOSE_PRODUCTION_ORDER',
    tableName: 'production_orders',
    recordId: String(orderId),
    oldValue: { actualCostInt: order.actualCostInt, closedAt: null },
    newValue: { actualCostInt: actualInt, varianceInt, variancePctInt, note }
  })

  return computeOrderVariance(sqlite, role, orderId)
}

export function isOrderClosed(sqlite: Database.Database, orderId: number): boolean {
  const row = sqlite
    .prepare(`SELECT closed_at AS closedAt FROM production_orders WHERE id = ?`)
    .get(orderId) as { closedAt: string | null } | undefined
  return Boolean(row?.closedAt)
}
