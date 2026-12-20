import type Database from 'better-sqlite3'
import type { RecycleBinRowDto } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'

/**
 * سلة المحذوفات: الحذف في البرنامج حذف ناعم (deleted_at)، والجدول ده بيجمع
 * السجلات المحذوفة من كل الشاشات ويسمح باسترجاعها بدل ما تاريخها يضيع.
 * الجداول مذكورة بالاسم صراحةً — مفيش أي اسم جدول جاي من الواجهة بيدخل في SQL.
 */
interface RecycleTableSpec {
  table: string
  label: string
  labelExpr: string
  codeExpr: string | null
}

const RECYCLE_TABLES: readonly RecycleTableSpec[] = [
  { table: 'parties', label: 'الأطراف', labelExpr: 'name', codeExpr: 'code' },
  { table: 'customers', label: 'العملاء', labelExpr: 'name', codeExpr: 'code' },
  { table: 'suppliers', label: 'الموردون', labelExpr: 'name', codeExpr: 'code' },
  { table: 'items', label: 'الأصناف', labelExpr: 'name', codeExpr: 'sku' },
  { table: 'production_orders', label: 'أوامر الإنتاج', labelExpr: 'order_number', codeExpr: 'order_number' },
  { table: 'orders', label: 'الأوامر', labelExpr: 'order_number', codeExpr: 'order_number' },
  { table: 'employees', label: 'الموظفون', labelExpr: 'full_name', codeExpr: 'code' },
  { table: 'expenses', label: 'المصروفات', labelExpr: 'title', codeExpr: null },
  { table: 'styles', label: 'الموديلات', labelExpr: 'name', codeExpr: 'code' },
  { table: 'users', label: 'المستخدمون', labelExpr: 'full_name', codeExpr: 'username' }
]

const BY_TABLE = new Map(RECYCLE_TABLES.map((spec) => [spec.table, spec]))

export function listRecycleTables(): Array<{ table: string; label: string }> {
  return RECYCLE_TABLES.map((spec) => ({ table: spec.table, label: spec.label }))
}

/** السجلات المحذوفة عبر كل الشاشات، الأحدث حذفاً الأول. */
export function listDeletedRecords(
  sqlite: Database.Database,
  filters: { table?: string; search?: string } = {}
): RecycleBinRowDto[] {
  const specs = filters.table ? RECYCLE_TABLES.filter((s) => s.table === filters.table) : RECYCLE_TABLES
  if (specs.length === 0) return []

  const search = (filters.search ?? '').trim()
  const rows: RecycleBinRowDto[] = []

  for (const spec of specs) {
    const labelExpr = spec.codeExpr
      ? `CASE WHEN ${spec.codeExpr} IS NULL OR ${spec.codeExpr} = '' THEN ${spec.labelExpr} ELSE ${spec.labelExpr} || ' — ' || ${spec.codeExpr} END`
      : spec.labelExpr
    const sql = `
      SELECT id, ${labelExpr} AS label, ${spec.codeExpr ?? 'NULL'} AS code, deleted_at AS deletedAt
      FROM ${spec.table}
      WHERE deleted_at IS NOT NULL
      ${search ? `AND (${labelExpr} LIKE ?)` : ''}
      ORDER BY deleted_at DESC
      LIMIT 200`
    const params = search ? [`%${search}%`] : []
    const found = sqlite.prepare(sql).all(...params) as Array<{
      id: number
      label: string
      code: string | null
      deletedAt: string
    }>
    for (const row of found) {
      rows.push({
        table: spec.table,
        tableLabel: spec.label,
        recordId: row.id,
        label: row.label ?? '',
        code: row.code,
        deletedAt: row.deletedAt
      })
    }
  }

  return rows.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1)).slice(0, 300)
}

/** يرجّع سجل محذوف لو كان فعلاً محذوفاً، ويسجل الاسترجاع في سجل التدقيق. */
export function restoreDeletedRecord(
  sqlite: Database.Database,
  actorUserId: number,
  table: string,
  recordId: number
): { restored: boolean } {
  const spec = BY_TABLE.get(table)
  if (!spec) {
    throw new Error(`جدول غير مدعوم في سلة المحذوفات: ${table}`)
  }
  const row = sqlite
    .prepare(`SELECT id, deleted_at AS deletedAt FROM ${spec.table} WHERE id = ?`)
    .get(recordId) as { id: number; deletedAt: string | null } | undefined

  if (!row) throw new Error('السجل غير موجود')
  if (!row.deletedAt) return { restored: false }

  sqlite.prepare(`UPDATE ${spec.table} SET deleted_at = NULL WHERE id = ?`).run(recordId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'RESTORE_RECORD',
    tableName: spec.table,
    recordId: String(recordId),
    oldValue: { deletedAt: row.deletedAt },
    newValue: { deletedAt: null }
  })
  return { restored: true }
}
