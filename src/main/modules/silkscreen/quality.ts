import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'

/**
 * شكاوى وإعادة تشغيل السلك سكرين (حل 27).
 *
 * الخياطة بتسجل إعادة تشغيل في المراحل، والسلك كان لأ: العميل يرجع الشغل،
 * البضاعة تتعاد طباعتها، والتكلفة دي مش بتتحسب على الأمر ولا على العميل.
 * هنا كل شكوى أو إعادة تشغيل بتتسجل بتاريخها وسببها وكميتها وتكلفتها،
 * والتكلفة اللي على الورشة بتتضاف على التكلفة الفعلية للأمر عشان الربح
 * يبان صح. التكلفة والكمية بتتدخل من الشاشة — مفيش أرقام مزروعة هنا.
 */

export type SilkQualityKind = 'rework' | 'complaint'
export type SilkQualityCharge = 'shop' | 'customer'

export interface RecordSilkQualityIssueInput {
  productionOrderId: number
  kind: SilkQualityKind
  issueDate: string
  reason: string
  qty: number
  /** تكلفة الإعادة/الشكوى بالمليم (من الشاشة). */
  costInt: number
  /** مين اللي بيتحمل التكلفة: الورشة ولا العميل. */
  chargedTo: SilkQualityCharge
  note: string
}

export interface SilkQualityIssueDto {
  id: number
  productionOrderId: number
  orderNumber: string
  customerId: number
  customerName: string
  kind: SilkQualityKind
  issueDate: string
  reason: string
  qty: number
  costInt: number
  chargedTo: SilkQualityCharge
  note: string
  createdAt: string
}

export interface SilkQualityCustomerRowDto {
  customerId: number
  customerName: string
  orders: number
  complaints: number
  reworks: number
  qty: number
  /** التكلفة اللي اتحملتها الورشة. */
  shopCostInt: number
  customerCostInt: number
  /** عميل الشكاوى عنده متكررة (العدد وصل لحد التكرار). */
  repeated: boolean
}

export interface SilkQualitySummaryDto {
  fromDate: string
  toDate: string
  repeatThreshold: number
  totals: {
    issues: number
    complaints: number
    reworks: number
    qty: number
    shopCostInt: number
    customerCostInt: number
  }
  byCustomer: SilkQualityCustomerRowDto[]
  byReason: Array<{ reason: string; count: number; qty: number; shopCostInt: number }>
  issues: SilkQualityIssueDto[]
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  const parsed = row ? Number(row.value) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

interface SilkOrderRow {
  id: number
  orderNumber: string
  status: string
  qty: number
  sellingPriceInt: number
  actualCostInt: number
  customerId: number
  customerName: string
}

function getSilkOrder(sqlite: Database.Database, orderId: number): SilkOrderRow {
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.status, po.qty,
              po.selling_price_int AS sellingPriceInt, po.actual_cost_int AS actualCostInt,
              po.customer_id AS customerId, c.name AS customerName
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ? AND po.department = 'silk_screen'`
    )
    .get(orderId) as SilkOrderRow | undefined
  if (!order) throw new Error('أمر السلك سكرين غير موجود')
  return order
}

/**
 * تسجيل شكوى أو إعادة تشغيل. لو التكلفة على الورشة بتتضاف على التكلفة الفعلية
 * للأمر وربحه بيتحدث، ولو على العميل بتتسجل بس عشان تتحصّل مع الفاتورة.
 */
export function recordSilkQualityIssue(
  sqlite: Database.Database,
  actorUserId: number,
  input: RecordSilkQualityIssueInput
): { id: number; orderActualCostInt: number } {
  const order = getSilkOrder(sqlite, input.productionOrderId)
  if (order.status === 'draft') throw new Error('يجب اعتماد الأمر قبل تسجيل شكوى أو إعادة تشغيل')
  if (input.kind !== 'rework' && input.kind !== 'complaint') throw new Error('نوع المشكلة غير معروف')
  if (input.chargedTo !== 'shop' && input.chargedTo !== 'customer') {
    throw new Error('جهة تحمل التكلفة غير معروفة')
  }
  if (!input.issueDate) throw new Error('تاريخ المشكلة مطلوب')
  if (input.qty < 0) throw new Error('الكمية لا يمكن أن تكون سالبة')
  if (input.costInt < 0) throw new Error('التكلفة لا يمكن أن تكون سالبة')
  if (input.qty === 0 && input.costInt === 0) {
    throw new Error('سجّل كمية أو تكلفة على الأقل')
  }

  const tx = sqlite.transaction(() => {
    const now = new Date().toISOString()
    const info = sqlite
      .prepare(
        `INSERT INTO silk_quality_issues
         (production_order_id, kind, issue_date, reason, qty, cost_int, charged_to, note,
          created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        order.id,
        input.kind,
        input.issueDate,
        input.reason ?? '',
        input.qty,
        input.costInt,
        input.chargedTo,
        input.note ?? '',
        actorUserId,
        now
      )
    const id = Number(info.lastInsertRowid)

    let nextActual = order.actualCostInt
    if (input.chargedTo === 'shop' && input.costInt > 0) {
      nextActual = order.actualCostInt + input.costInt
      const nextProfit = order.sellingPriceInt - nextActual
      const nextMargin =
        order.sellingPriceInt > 0 ? Math.round((nextProfit / order.sellingPriceInt) * 10000) : 0
      sqlite
        .prepare(
          `UPDATE production_orders
           SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ?
           WHERE id = ?`
        )
        .run(nextActual, nextProfit, nextMargin, order.id)
      sqlite
        .prepare(
          `UPDATE silkscreen_order_details SET has_actual_data = 1 WHERE production_order_id = ?`
        )
        .run(order.id)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'silk_quality_issues',
      recordId: String(id),
      newValue: {
        orderNumber: order.orderNumber,
        kind: input.kind,
        qty: input.qty,
        costInt: input.costInt,
        chargedTo: input.chargedTo
      }
    })

    return { id, orderActualCostInt: nextActual }
  })

  return tx()
}

const ISSUE_SELECT = `
  SELECT q.id, q.production_order_id AS productionOrderId, po.order_number AS orderNumber,
         po.customer_id AS customerId, c.name AS customerName,
         q.kind, q.issue_date AS issueDate, q.reason, q.qty, q.cost_int AS costInt,
         q.charged_to AS chargedTo, q.note, q.created_at AS createdAt
  FROM silk_quality_issues q
  JOIN production_orders po ON po.id = q.production_order_id
  JOIN customers c ON c.id = po.customer_id
`

/** كل مشاكل أمر واحد — بتظهر جوه كارت الأمر. */
export function listSilkQualityIssues(
  sqlite: Database.Database,
  orderId: number
): SilkQualityIssueDto[] {
  return sqlite
    .prepare(`${ISSUE_SELECT} WHERE q.production_order_id = ? ORDER BY q.issue_date DESC, q.id DESC`)
    .all(orderId) as SilkQualityIssueDto[]
}

/**
 * ملخص الشكاوى وإعادة التشغيل في فترة: الإجماليات، ولكل عميل، ولكل سبب،
 * ومين الشكاوى عنده متكررة (عشان تتقري في التسعير من أول مرة).
 */
export function getSilkQualitySummary(
  sqlite: Database.Database,
  range: { fromDate: string; toDate: string }
): SilkQualitySummaryDto {
  const fromDate = range.fromDate
  const toDate = range.toDate
  const repeatThreshold = Math.max(1, Math.round(getSettingNum(sqlite, 'silk_repeat_complaint_threshold', 2)))

  const issues = sqlite
    .prepare(
      `${ISSUE_SELECT}
       WHERE q.issue_date >= ? AND q.issue_date <= ?
       ORDER BY q.issue_date DESC, q.id DESC`
    )
    .all(fromDate, toDate) as SilkQualityIssueDto[]

  const totals = issues.reduce(
    (acc, row) => {
      acc.issues += 1
      if (row.kind === 'complaint') acc.complaints += 1
      else acc.reworks += 1
      acc.qty += row.qty
      if (row.chargedTo === 'customer') acc.customerCostInt += row.costInt
      else acc.shopCostInt += row.costInt
      return acc
    },
    {
      issues: 0,
      complaints: 0,
      reworks: 0,
      qty: 0,
      shopCostInt: 0,
      customerCostInt: 0
    }
  )

  const customerMap = new Map<number, SilkQualityCustomerRowDto & { orderIds: Set<number> }>()
  for (const row of issues) {
    const current =
      customerMap.get(row.customerId) ??
      ({
        customerId: row.customerId,
        customerName: row.customerName,
        orders: 0,
        complaints: 0,
        reworks: 0,
        qty: 0,
        shopCostInt: 0,
        customerCostInt: 0,
        repeated: false,
        orderIds: new Set<number>()
      } as SilkQualityCustomerRowDto & { orderIds: Set<number> })
    current.orderIds.add(row.productionOrderId)
    if (row.kind === 'complaint') current.complaints += 1
    else current.reworks += 1
    current.qty += row.qty
    if (row.chargedTo === 'customer') current.customerCostInt += row.costInt
    else current.shopCostInt += row.costInt
    customerMap.set(row.customerId, current)
  }

  const byCustomer = Array.from(customerMap.values())
    .map(({ orderIds, ...rest }) => ({
      ...rest,
      orders: orderIds.size,
      repeated: rest.complaints >= repeatThreshold
    }))
    .sort((a, b) => b.shopCostInt + b.customerCostInt - (a.shopCostInt + a.customerCostInt))

  const reasonMap = new Map<string, { reason: string; count: number; qty: number; shopCostInt: number }>()
  for (const row of issues) {
    const key = row.reason.trim() || 'بدون سبب مسجل'
    const current = reasonMap.get(key) ?? { reason: key, count: 0, qty: 0, shopCostInt: 0 }
    current.count += 1
    current.qty += row.qty
    if (row.chargedTo !== 'customer') current.shopCostInt += row.costInt
    reasonMap.set(key, current)
  }

  return {
    fromDate,
    toDate,
    repeatThreshold,
    totals,
    byCustomer,
    byReason: Array.from(reasonMap.values()).sort((a, b) => b.count - a.count),
    issues
  }
}
