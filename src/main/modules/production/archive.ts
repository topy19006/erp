import type Database from 'better-sqlite3'
import type { ArchiveCandidateDto, ArchivePreviewDto } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'

/**
 * أرشفة الأوامر القديمة المُسلَّمة.
 *
 * الشاشات اليومية بتقرأ الأوامر المفتوحة والشغّالة بس؛ الأوامر المُسلَّمة القديمة
 * بتفضل في نفس الجداول لكن معلَّمة بـ archived_at فبتخرج من قوائم الشغل العادية
 * (والفهارس بتفضل صغيرة)، وأي أمر مؤرشف يترجع بضغطة واحدة لو احتاجه.
 * مفيش صف بيتحذف ومفيش بيانات بتتنقل، فالتقارير التاريخية بتفضل صحيحة.
 */

export function monthsAgoCutoff(months: number, now = new Date()): string {
  const safeMonths = Math.min(120, Math.max(1, Math.floor(months)))
  const d = new Date(now.getTime())
  d.setMonth(d.getMonth() - safeMonths)
  return d.toISOString().slice(0, 10)
}

export function getArchiveAfterMonths(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'archive_after_months'`)
    .get() as { value: string } | undefined
  const months = Number(row?.value ?? 12)
  return Number.isFinite(months) && months > 0 ? months : 12
}

function candidateRows(
  sqlite: Database.Database,
  cutoffDate: string
): ArchiveCandidateDto[] {
  return sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, c.name AS customerName,
              po.department, po.status, po.due_date AS dueDate, po.qty
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL
         AND po.archived_at IS NULL
         AND po.status IN ('delivered', 'completed')
         AND po.due_date < ?
       ORDER BY po.due_date ASC
       LIMIT 500`
    )
    .all(cutoffDate) as ArchiveCandidateDto[]
}

export function previewArchivableOrders(
  sqlite: Database.Database,
  months?: number
): ArchivePreviewDto {
  const useMonths = months && months > 0 ? Math.min(120, Math.floor(months)) : getArchiveAfterMonths(sqlite)
  const cutoffDate = monthsAgoCutoff(useMonths)
  const rows = candidateRows(sqlite, cutoffDate)
  const archivedRow = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM production_orders WHERE archived_at IS NOT NULL`)
    .get() as { cnt: number }
  return { months: useMonths, cutoffDate, count: rows.length, rows, archivedCount: archivedRow.cnt }
}

export function archiveOldOrders(
  sqlite: Database.Database,
  actorUserId: number,
  months: number
): { archivedCount: number; cutoffDate: string } {
  const cutoffDate = monthsAgoCutoff(months)
  const nowIso = new Date().toISOString()
  const rows = candidateRows(sqlite, cutoffDate)
  if (rows.length === 0) return { archivedCount: 0, cutoffDate }

  const tx = sqlite.transaction(() => {
    const update = sqlite.prepare(
      `UPDATE production_orders SET archived_at = ? WHERE id = ? AND archived_at IS NULL`
    )
    for (const row of rows) update.run(nowIso, row.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'ARCHIVE_PRODUCTION_ORDERS',
      tableName: 'production_orders',
      recordId: 'batch',
      newValue: { cutoffDate, count: rows.length, orderIds: rows.map((r) => r.id) }
    })
  })
  tx()

  return { archivedCount: rows.length, cutoffDate }
}

export function unarchiveOrder(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number
): { restored: boolean } {
  const row = sqlite
    .prepare(`SELECT archived_at AS archivedAt FROM production_orders WHERE id = ?`)
    .get(orderId) as { archivedAt: string | null } | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')
  if (!row.archivedAt) return { restored: false }

  sqlite.prepare(`UPDATE production_orders SET archived_at = NULL WHERE id = ?`).run(orderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UNARCHIVE_PRODUCTION_ORDER',
    tableName: 'production_orders',
    recordId: String(orderId),
    oldValue: { archivedAt: row.archivedAt },
    newValue: { archivedAt: null }
  })
  return { restored: true }
}
