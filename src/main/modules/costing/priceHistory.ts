import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'

/**
 * سجل تغييرات الأسعار وإصدارات العرض (حل 29 من ورقة الحلول).
 *
 * كل تغيير في رقم سعر بيتسجل صف: القيمة القديمة والجديدة ومين عملها وليه.
 * وكل عرض سعر ليه إصدارات: الإصدار بيتكتب لما العرض يتعمل، ولما حالته تتغير،
 * ولما يتحول لأمر — فتقدر تشوف العرض كان بكام وبقى بكام ومين غيّره.
 */

export interface PriceHistoryRowDto {
  id: number
  entityType: string
  entityId: number
  fieldName: string
  oldValueInt: number | null
  newValueInt: number | null
  reason: string
  changedByUserId: number | null
  changedByName: string
  changedAt: string
}

export interface QuotationVersionDto {
  id: number
  quotationId: number
  versionNo: number
  status: string
  qty: number
  unitPriceInt: number
  totalInt: number
  note: string
  createdAt: string
}

export function recordPriceChange(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    entityType: string
    entityId: number
    fieldName: string
    oldValueInt: number | null
    newValueInt: number | null
    reason?: string
  }
): void {
  if (input.oldValueInt === input.newValueInt) return
  sqlite
    .prepare(
      `INSERT INTO price_history
        (entity_type, entity_id, field_name, old_value_int, new_value_int, reason,
         changed_by_user_id, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.entityType,
      input.entityId,
      input.fieldName,
      input.oldValueInt,
      input.newValueInt,
      input.reason ?? '',
      actorUserId,
      new Date().toISOString()
    )
}

export function listPriceHistory(
  sqlite: Database.Database,
  filters: { entityType?: string; entityId?: number; limit?: number } = {}
): PriceHistoryRowDto[] {
  const where: string[] = []
  const params: Array<string | number> = []
  if (filters.entityType) {
    where.push('h.entity_type = ?')
    params.push(filters.entityType)
  }
  if (filters.entityId) {
    where.push('h.entity_id = ?')
    params.push(filters.entityId)
  }
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 1000)
  return sqlite
    .prepare(
      `SELECT h.id, h.entity_type AS entityType, h.entity_id AS entityId,
              h.field_name AS fieldName, h.old_value_int AS oldValueInt,
              h.new_value_int AS newValueInt, h.reason,
              h.changed_by_user_id AS changedByUserId,
              COALESCE(u.full_name, '') AS changedByName,
              h.changed_at AS changedAt
       FROM price_history h
       LEFT JOIN users u ON u.id = h.changed_by_user_id
       ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY h.changed_at DESC, h.id DESC
       LIMIT ?`
    )
    .all(...params, limit) as PriceHistoryRowDto[]
}

/** بيكتب إصدار جديد للعرض بالقيم الحالية. */
export function recordQuotationVersion(
  sqlite: Database.Database,
  actorUserId: number,
  quotationId: number,
  note = ''
): void {
  const quote = sqlite
    .prepare(
      `SELECT id, status, qty, unit_price_int AS unitPriceInt, total_int AS totalInt
       FROM silk_quotations WHERE id = ?`
    )
    .get(quotationId) as
    | { id: number; status: string; qty: number; unitPriceInt: number; totalInt: number }
    | undefined
  if (!quote) throw new Error('عرض السعر غير موجود')

  const next = (
    sqlite
      .prepare(`SELECT COALESCE(MAX(version_no), 0) AS v FROM silk_quotation_versions WHERE quotation_id = ?`)
      .get(quotationId) as { v: number }
  ).v + 1

  sqlite
    .prepare(
      `INSERT INTO silk_quotation_versions
        (quotation_id, version_no, status, qty, unit_price_int, total_int, note,
         created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      quotationId,
      next,
      quote.status,
      quote.qty,
      quote.unitPriceInt,
      quote.totalInt,
      note,
      actorUserId,
      new Date().toISOString()
    )

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_QUOTATION_VERSION',
    tableName: 'silk_quotation_versions',
    recordId: `${quotationId}#${next}`,
    newValue: { unitPriceInt: quote.unitPriceInt, qty: quote.qty, totalInt: quote.totalInt, status: quote.status }
  })
}

export function listQuotationVersions(
  sqlite: Database.Database,
  quotationId: number
): QuotationVersionDto[] {
  return sqlite
    .prepare(
      `SELECT id, quotation_id AS quotationId, version_no AS versionNo, status, qty,
              unit_price_int AS unitPriceInt, total_int AS totalInt, note, created_at AS createdAt
       FROM silk_quotation_versions
       WHERE quotation_id = ?
       ORDER BY version_no DESC`
    )
    .all(quotationId) as QuotationVersionDto[]
}
