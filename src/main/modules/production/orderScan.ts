import type Database from 'better-sqlite3'
import { normalizeScannedCode } from '@shared/orderBarcode'

/**
 * مسح كارت الأمر (حل 20): المسح بيرجّع الأمر وحالته وآخر اللي اتعمل فيه،
 * بدل ما المشرف يفتح الفورم ويختار الأمر من قائمة طويلة وياخد باله إنه صح.
 *
 * المسح للمخزون كان موجود، والأوامر لأ — عشان كده الكارت بقى عليه باركود
 * وده اللي بيفكّه.
 */

export interface ScannedOrderProgress {
  goodQty: number
  defectQty: number
  remainingQty: number
  /** آخر يوم اتسجل فيه إنتاج للأمر ده. */
  lastLogDate: string | null
}

export interface ScannedOrderDto {
  orderId: number
  orderNumber: string
  department: string
  status: string
  qty: number
  customerName: string
  dueDate: string
  startDate: string
  designName: string
  progress: ScannedOrderProgress
  /** الخطوة اللي المشرف هيعملها بعد المسح. */
  nextAction: 'approve' | 'start' | 'record_production' | 'deliver' | 'closed'
  nextActionLabel: string
}

const NEXT_ACTIONS: Record<string, { nextAction: ScannedOrderDto['nextAction']; label: string }> = {
  draft: { nextAction: 'approve', label: 'الأمر مسودة — محتاج اعتماد الأول' },
  new: { nextAction: 'approve', label: 'الأمر مسودة — محتاج اعتماد الأول' },
  approved: { nextAction: 'start', label: 'معتمد — ابدأ التنفيذ' },
  in_progress: { nextAction: 'record_production', label: 'شغال — سجّل الإنتاج' },
  completed: { nextAction: 'deliver', label: 'خلص — مستني تسليم' },
  delivered: { nextAction: 'closed', label: 'اتسلّم' },
  cancelled: { nextAction: 'closed', label: 'ملغي' }
}

interface OrderRow {
  orderId: number
  orderNumber: string
  department: string
  status: string
  qty: number
  customerName: string
  dueDate: string
  startDate: string
  designName: string | null
}

function findOrder(sqlite: Database.Database, code: string): OrderRow | undefined {
  const base = `SELECT po.id AS orderId, po.order_number AS orderNumber, po.department, po.status,
                       po.qty, po.start_date AS startDate, po.due_date AS dueDate,
                       c.name AS customerName,
                       (SELECT sod.design_name FROM silkscreen_order_details sod
                         WHERE sod.production_order_id = po.id) AS designName
                FROM production_orders po
                INNER JOIN customers c ON c.id = po.customer_id
                WHERE po.deleted_at IS NULL`
  const byNumber = sqlite
    .prepare(`${base} AND UPPER(po.order_number) = ?`)
    .get(code) as OrderRow | undefined
  if (byNumber) return byNumber
  if (/^\d+$/.test(code)) {
    return sqlite.prepare(`${base} AND po.id = ?`).get(Number(code)) as OrderRow | undefined
  }
  return undefined
}

/** تقدم الأمر: السلك بيتقاس من سطور الإنتاج بتاعته، والباقي من الكمية والحالة. */
function readProgress(
  sqlite: Database.Database,
  order: OrderRow
): ScannedOrderProgress {
  if (order.department === 'silk_screen') {
    const row = sqlite
      .prepare(
        `SELECT COALESCE(SUM(good_qty), 0) AS goodQty,
                COALESCE(SUM(defect_qty), 0) AS defectQty,
                MAX(work_date) AS lastLogDate
         FROM silk_stage_logs WHERE production_order_id = ?`
      )
      .get(order.orderId) as { goodQty: number; defectQty: number; lastLogDate: string | null }
    return {
      goodQty: row.goodQty,
      defectQty: row.defectQty,
      remainingQty: Math.max(0, order.qty - row.goodQty - row.defectQty),
      lastLogDate: row.lastLogDate
    }
  }

  const delivered = sqlite
    .prepare(
      `SELECT COALESCE(SUM(delivered_qty), 0) AS deliveredQty, MAX(delivered_date) AS lastLogDate
       FROM sewing_delivery_notes WHERE production_order_id = ?`
    )
    .get(order.orderId) as { deliveredQty: number; lastLogDate: string | null }
  const goodQty = order.status === 'delivered' ? Math.max(order.qty, delivered.deliveredQty) : delivered.deliveredQty
  return {
    goodQty,
    defectQty: 0,
    remainingQty: Math.max(0, order.qty - goodQty),
    lastLogDate: delivered.lastLogDate
  }
}

/**
 * المسح: رقم الأمر من الكارت (أو رقمه الداخلي لو حد كتبه). بيرجع null لو
 * الكود مش بتاع أمر — الشاشة بتقول للمشرف إن الكود مش معروف.
 */
export function resolveOrderScan(
  sqlite: Database.Database,
  rawCode: string
): ScannedOrderDto | null {
  const code = normalizeScannedCode(rawCode)
  if (!code) return null
  const order = findOrder(sqlite, code)
  if (!order) return null

  const action = NEXT_ACTIONS[order.status] ?? {
    nextAction: 'closed' as const,
    label: `حالة غير معروفة: ${order.status}`
  }
  return {
    orderId: order.orderId,
    orderNumber: order.orderNumber,
    department: order.department,
    status: order.status,
    qty: order.qty,
    customerName: order.customerName,
    dueDate: order.dueDate,
    startDate: order.startDate,
    designName: order.designName ?? '',
    progress: readProgress(sqlite, order),
    nextAction: action.nextAction,
    nextActionLabel: action.label
  }
}
