import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { canViewCostAndProfit } from '@shared/constants'
import { fromQtyInt, multiplyQtyByMoney, toMoneyInt, toQtyInt } from '@shared/money'
import type { MaterialIssueDto, MaterialSummaryDto } from '@shared/productionFloorContracts'
import { isMaterialReady } from '@shared/productionWorkflow'
import { writeAuditLog } from '@main/services/audit'
import { executeInventoryOperation } from '@main/modules/inventory/service'

/**
 * صرف المواد للأمر (الحل 22): إذن صرف بيربط المخزون بأمر التشغيل،
 * وبعد الترحيل التكلفة الفعلية للمواد بتتقارن بالمقدّر في نسخة التكلفة.
 */

export const MATERIAL_READY_SETTING_KEY = 'floor_material_ready_pct'
export const MATERIAL_READY_DEFAULT_PCT = 90

export function readNumberSetting(
  sqlite: Database.Database,
  key: string,
  fallback: number
): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  if (!row) return fallback
  const parsed = Number(row.value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

interface IssueLineRow {
  id: number
  issueId: number
  itemId: number
  itemName: string
  sku: string
  unit: string
  qtyInt: number
  estimatedCostInt: number
  actualCostInt: number
  note: string
}

function listIssueLines(sqlite: Database.Database, issueId: number): IssueLineRow[] {
  return sqlite
    .prepare(
      `SELECT l.id, l.issue_id AS issueId, l.item_id AS itemId, i.name AS itemName, i.sku, i.unit,
              l.qty_int AS qtyInt, l.estimated_cost_int AS estimatedCostInt,
              l.actual_cost_int AS actualCostInt, l.note
       FROM production_material_issue_lines l
       INNER JOIN items i ON i.id = l.item_id
       WHERE l.issue_id = ?
       ORDER BY l.id ASC`
    )
    .all(issueId) as IssueLineRow[]
}

function nextIssueNumber(sqlite: Database.Database, year: number): string {
  const prefix = `MI-${year}-`
  const row = sqlite
    .prepare(
      `SELECT MAX(CAST(SUBSTR(issue_number, ?) AS INTEGER)) AS maxSeq
       FROM production_material_issues WHERE issue_number LIKE ?`
    )
    .get(prefix.length + 1, `${prefix}%`) as { maxSeq: number | null }
  const next = (row?.maxSeq ?? 0) + 1
  return `${prefix}${String(next).padStart(4, '0')}`
}

function getOrderRow(
  sqlite: Database.Database,
  orderId: number
): { id: number; orderNumber: string; department: string; status: string } {
  const row = sqlite
    .prepare(
      `SELECT id, order_number AS orderNumber, department, status
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(orderId) as
    | { id: number; orderNumber: string; department: string; status: string }
    | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')
  return row
}

export function listMaterialIssues(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): MaterialIssueDto[] {
  const showCost = canViewCostAndProfit(role)
  const issues = sqlite
    .prepare(
      `SELECT id, issue_number AS issueNumber, issue_date AS issueDate, status, notes,
              posted_at AS postedAt
       FROM production_material_issues
       WHERE production_order_id = ?
       ORDER BY id DESC`
    )
    .all(orderId) as Array<{
    id: number
    issueNumber: string
    issueDate: string
    status: 'draft' | 'posted' | 'cancelled'
    notes: string
    postedAt: string | null
  }>

  return issues.map((issue) => {
    const lines = listIssueLines(sqlite, issue.id)
    return {
      id: issue.id,
      issueNumber: issue.issueNumber,
      issueDate: issue.issueDate,
      status: issue.status,
      notes: issue.notes,
      postedAt: issue.postedAt,
      totalEstimatedInt: showCost ? lines.reduce((s, l) => s + l.estimatedCostInt, 0) : null,
      totalActualInt: showCost ? lines.reduce((s, l) => s + l.actualCostInt, 0) : null,
      lines: lines.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        itemName: l.itemName,
        sku: l.sku,
        unit: l.unit,
        qtyInt: l.qtyInt,
        estimatedCostInt: showCost ? l.estimatedCostInt : null,
        actualCostInt: showCost ? l.actualCostInt : null,
        note: l.note
      }))
    }
  })
}

export function createMaterialIssue(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderId: number
    issueDate: string
    notes: string
    lines: Array<{
      itemId: number
      qty: number
      ownerType: 'own' | 'customer'
      ownerCustomerId?: number | null
      locationCode: string
      note: string
    }>
  }
): MaterialIssueDto {
  const order = getOrderRow(sqlite, input.orderId)
  if (order.status === 'delivered' || order.status === 'cancelled') {
    throw new Error('مش ينفع تصرف مواد لأمر مسلَّم أو ملغي')
  }

  const nowIso = new Date().toISOString()
  const year = Number(input.issueDate.slice(0, 4))

  const issueId = sqlite.transaction(() => {
    const issueNumber = nextIssueNumber(sqlite, year)
    const info = sqlite
      .prepare(
        `INSERT INTO production_material_issues
          (production_order_id, issue_number, issue_date, status, notes, created_by_user_id, created_at)
         VALUES (?, ?, ?, 'draft', ?, ?, ?)`
      )
      .run(input.orderId, issueNumber, input.issueDate, input.notes, actorUserId, nowIso)
    const id = Number(info.lastInsertRowid)

    const insertLine = sqlite.prepare(
      `INSERT INTO production_material_issue_lines
        (issue_id, item_id, qty_int, estimated_cost_int, actual_cost_int, owner_type,
         owner_customer_id, location_code, note)
       VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?)`
    )
    for (const line of input.lines) {
      insertLine.run(
        id,
        line.itemId,
        toQtyInt(line.qty),
        line.ownerType,
        line.ownerType === 'customer' ? (line.ownerCustomerId ?? null) : null,
        line.locationCode,
        line.note
      )
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_MATERIAL_ISSUE',
      tableName: 'production_material_issues',
      recordId: String(id),
      newValue: { orderId: input.orderId, issueNumber, lines: input.lines.length }
    })
    return id
  })()

  const created = listMaterialIssues(sqlite, role, input.orderId).find((i) => i.id === issueId)
  if (!created) throw new Error('تعذر استرجاع إذن الصرف بعد الحفظ')
  return created
}

/**
 * ترحيل إذن الصرف: بيخصم من المخزون فعلياً (حركة issue_to_order مربوطة بالأمر)
 * ويثبت التكلفة الفعلية لكل بند من متوسط تكلفة الصنف وقت الترحيل.
 */
export function postMaterialIssue(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  issueId: number
): MaterialIssueDto {
  const issue = sqlite
    .prepare(
      `SELECT id, production_order_id AS orderId, issue_date AS issueDate, status, issue_number AS issueNumber
       FROM production_material_issues WHERE id = ?`
    )
    .get(issueId) as
    | { id: number; orderId: number; issueDate: string; status: string; issueNumber: string }
    | undefined
  if (!issue) throw new Error('إذن الصرف غير موجود')
  if (issue.status !== 'draft') throw new Error('الإذن ده اترحّل أو اتلغى بالفعل')

  const lines = sqlite
    .prepare(
      `SELECT id, item_id AS itemId, qty_int AS qtyInt, owner_type AS ownerType,
              owner_customer_id AS ownerCustomerId, location_code AS locationCode, note
       FROM production_material_issue_lines WHERE issue_id = ? ORDER BY id ASC`
    )
    .all(issueId) as Array<{
    id: number
    itemId: number
    qtyInt: number
    ownerType: 'own' | 'customer'
    ownerCustomerId: number | null
    locationCode: string
    note: string
  }>
  if (lines.length === 0) throw new Error('إذن الصرف مفيهوش بنود')

  const order = getOrderRow(sqlite, issue.orderId)
  const nowIso = new Date().toISOString()

  sqlite.transaction(() => {
    const updateLine = sqlite.prepare(
      `UPDATE production_material_issue_lines SET actual_cost_int = ?, estimated_cost_int = ? WHERE id = ?`
    )

    for (const line of lines) {
      const qty = fromQtyInt(line.qtyInt).toNumber()
      executeInventoryOperation(sqlite, actorUserId, role, {
        operation: 'issue_to_order',
        itemId: line.itemId,
        locationCode: line.locationCode as never,
        ownerType: line.ownerType,
        ownerCustomerId: line.ownerCustomerId,
        qty,
        unitCost: 0,
        productionOrderId: issue.orderId,
        deliveryNoteNo: issue.issueNumber,
        reason: line.note || `صرف مواد لأمر ${order.orderNumber}`,
        colorLot: '',
        paymentMethod: 'credit',
        date: issue.issueDate
      })

      // التكلفة الفعلية = الكمية × متوسط تكلفة الصنف وقت الترحيل (أمانة العميل بتتصرف بصفر تكلفة)
      const item = sqlite.prepare(`SELECT avg_cost_int AS avgCostInt FROM items WHERE id = ?`).get(line.itemId) as
        | { avgCostInt: number }
        | undefined
      const actualCostInt =
        line.ownerType === 'own' ? multiplyQtyByMoney(line.qtyInt, item?.avgCostInt ?? 0) : 0
      updateLine.run(actualCostInt, 0, line.id)
    }

    sqlite
      .prepare(`UPDATE production_material_issues SET status = 'posted', posted_at = ? WHERE id = ?`)
      .run(nowIso, issueId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'POST_MATERIAL_ISSUE',
      tableName: 'production_material_issues',
      recordId: String(issueId),
      oldValue: { status: 'draft' },
      newValue: { status: 'posted', orderId: issue.orderId, lines: lines.length }
    })
  })()

  const posted = listMaterialIssues(sqlite, role, issue.orderId).find((i) => i.id === issueId)
  if (!posted) throw new Error('تعذر استرجاع إذن الصرف بعد الترحيل')
  return posted
}

export function cancelMaterialIssue(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  issueId: number
): MaterialIssueDto {
  const issue = sqlite
    .prepare(`SELECT id, production_order_id AS orderId, status FROM production_material_issues WHERE id = ?`)
    .get(issueId) as { id: number; orderId: number; status: string } | undefined
  if (!issue) throw new Error('إذن الصرف غير موجود')
  if (issue.status === 'posted') {
    throw new Error('الإذن اترحّل وخصم من المخزون — مش ينفع يتلغى. اعمل إذن رجوع بدل منه')
  }
  if (issue.status === 'cancelled') throw new Error('الإذن ملغي بالفعل')

  sqlite
    .prepare(`UPDATE production_material_issues SET status = 'cancelled' WHERE id = ?`)
    .run(issueId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CANCEL_MATERIAL_ISSUE',
    tableName: 'production_material_issues',
    recordId: String(issueId),
    oldValue: { status: issue.status },
    newValue: { status: 'cancelled' }
  })

  const updated = listMaterialIssues(sqlite, role, issue.orderId).find((i) => i.id === issueId)
  if (!updated) throw new Error('تعذر استرجاع إذن الصرف')
  return updated
}

/** المقدّر للمواد من نسخة التكلفة المجمّدة، وإلا من بنود دفتر الأمر. */
export function getEstimatedMaterialInt(sqlite: Database.Database, orderId: number): number {
  const snapshot = sqlite
    .prepare(
      `SELECT material_cost_int AS materialCostInt FROM cost_snapshots
       WHERE ref_type = 'order' AND ref_id = ?`
    )
    .get(orderId) as { materialCostInt: number } | undefined
  if (snapshot && snapshot.materialCostInt > 0) return snapshot.materialCostInt

  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(estimated_int), 0) AS total FROM order_cost_lines
       WHERE production_order_id = ?
         AND category IN ('materials','material','screens','ink','film','powder','chemicals','blanks','fabric','accessories')`
    )
    .get(orderId) as { total: number }
  return row?.total ?? 0
}

export function getIssuedMaterialInt(sqlite: Database.Database, orderId: number): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(SUM(l.actual_cost_int), 0) AS total
       FROM production_material_issue_lines l
       INNER JOIN production_material_issues i ON i.id = l.issue_id
       WHERE i.production_order_id = ? AND i.status = 'posted'`
    )
    .get(orderId) as { total: number }
  return row?.total ?? 0
}

export function getMaterialSummary(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): MaterialSummaryDto {
  const showCost = canViewCostAndProfit(role)
  const readyPct = readNumberSetting(sqlite, MATERIAL_READY_SETTING_KEY, MATERIAL_READY_DEFAULT_PCT)
  const estimatedInt = getEstimatedMaterialInt(sqlite, orderId)
  const issuedInt = getIssuedMaterialInt(sqlite, orderId)
  const issuedPctInt = estimatedInt > 0 ? Math.round((issuedInt * 10000) / estimatedInt) : issuedInt > 0 ? 10000 : 0
  return {
    estimatedInt: showCost ? estimatedInt : null,
    issuedInt: showCost ? issuedInt : null,
    issuedPctInt,
    ready: isMaterialReady(issuedInt, estimatedInt, readyPct),
    readyPct
  }
}

export function materialUnitCostPreview(
  sqlite: Database.Database,
  itemId: number
): number {
  const item = sqlite.prepare(`SELECT avg_cost_int AS avgCostInt FROM items WHERE id = ?`).get(itemId) as
    | { avgCostInt: number }
    | undefined
  return item?.avgCostInt ?? 0
}

export function zeroMoney(): number {
  return toMoneyInt(0)
}
