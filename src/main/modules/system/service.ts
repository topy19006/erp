import { statSync } from 'fs'
import type Database from 'better-sqlite3'
import ExcelJS from 'exceljs'
import type { IntegrityCheckDto } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'
import { verifySqliteIntegrity } from '@main/services/backup'

export interface AuditLogFilter {
  userId?: number
  action?: string
  tableName?: string
  fromDate?: string
  toDate?: string
  search?: string
  limit?: number
}

export interface AuditLogRowDto {
  id: number
  userId: number | null
  username: string
  action: string
  tableName: string
  recordId: string
  oldValueJson: string | null
  newValueJson: string | null
  createdAt: string
}

export function queryAuditLogs(
  sqlite: Database.Database,
  filters: AuditLogFilter = {}
): AuditLogRowDto[] {
  const where: string[] = []
  const params: unknown[] = []

  if (filters.userId) {
    where.push(`a.user_id = ?`)
    params.push(filters.userId)
  }
  if (filters.action) {
    where.push(`a.action LIKE ?`)
    params.push(`%${filters.action}%`)
  }
  if (filters.tableName) {
    where.push(`a.table_name = ?`)
    params.push(filters.tableName)
  }
  if (filters.fromDate) {
    where.push(`substr(a.created_at, 1, 10) >= ?`)
    params.push(filters.fromDate)
  }
  if (filters.toDate) {
    where.push(`substr(a.created_at, 1, 10) <= ?`)
    params.push(filters.toDate)
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`
    where.push(`(a.action LIKE ? OR a.table_name LIKE ? OR a.record_id LIKE ? OR a.new_json LIKE ?)`)
    params.push(q, q, q, q)
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 150))
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

  return sqlite
    .prepare(
      `SELECT a.id, a.user_id AS userId, COALESCE(u.username, 'system') AS username,
              a.action, a.table_name AS tableName, a.record_id AS recordId,
              a.old_json AS oldValueJson, a.new_json AS newValueJson,
              a.created_at AS createdAt
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       ${whereSql}
       ORDER BY a.id DESC
       LIMIT ?`
    )
    .all(...params, limit) as AuditLogRowDto[]
}

export async function exportAuditLogsExcel(
  sqlite: Database.Database,
  filters: AuditLogFilter,
  filePath: string
): Promise<void> {
  const rows = queryAuditLogs(sqlite, { ...filters, limit: 500 })
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('سجل التدقيق')
  ws.views = [{ rightToLeft: true }]
  ws.addRow(['المعرف', 'التاريخ والوقت', 'المستخدم', 'الإجراء', 'الجدول', 'رقم السجل', 'القيمة القديمة', 'القيمة الجديدة'])
  for (const r of rows) {
    ws.addRow([
      r.id,
      r.createdAt,
      r.username,
      r.action,
      r.tableName,
      r.recordId,
      r.oldValueJson ?? '',
      r.newValueJson ?? ''
    ])
  }
  await wb.xlsx.writeFile(filePath)
}

export interface SystemHealthDto {
  dbFileSizeBytes: number
  integrityOk: boolean
  integrityMessage: string
  lastBackupAt: string | null
  daysSinceLastBackup: number | null
  counts: {
    users: number
    employees: number
    customers: number
    productionOrders: number
    journalEntries: number
    auditLogs: number
  }
}

export function getSystemHealth(sqlite: Database.Database): SystemHealthDto {
  const dbPath = sqlite.name
  let dbFileSizeBytes = 0
  if (dbPath && dbPath !== ':memory:') {
    try {
      dbFileSizeBytes = statSync(dbPath).size
    } catch {
      dbFileSizeBytes = 0
    }
  }

  const integ = sqlite.pragma('integrity_check', { simple: true }) as string
  const integrityOk = integ === 'ok'

  const lastBackup = sqlite
    .prepare(`SELECT created_at AS createdAt FROM backup_log ORDER BY id DESC LIMIT 1`)
    .get() as { createdAt: string } | undefined

  let daysSinceLastBackup: number | null = null
  if (lastBackup?.createdAt) {
    const diffMs = Date.now() - new Date(lastBackup.createdAt).getTime()
    daysSinceLastBackup = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)))
  }

  const countOf = (sql: string) => (sqlite.prepare(sql).get() as { cnt: number }).cnt

  return {
    dbFileSizeBytes,
    integrityOk,
    integrityMessage: integ,
    lastBackupAt: lastBackup?.createdAt ?? null,
    daysSinceLastBackup,
    counts: {
      users: countOf(`SELECT COUNT(*) AS cnt FROM users WHERE deleted_at IS NULL`),
      employees: countOf(`SELECT COUNT(*) AS cnt FROM employees WHERE deleted_at IS NULL`),
      customers: countOf(`SELECT COUNT(*) AS cnt FROM customers WHERE deleted_at IS NULL`),
      productionOrders: countOf(`SELECT COUNT(*) AS cnt FROM production_orders WHERE deleted_at IS NULL`),
      journalEntries: countOf(`SELECT COUNT(*) AS cnt FROM journal_entries`),
      auditLogs: countOf(`SELECT COUNT(*) AS cnt FROM audit_log`)
    }
  }
}

export async function exportBackupToPath(
  sqlite: Database.Database,
  actorUserId: number,
  destPath: string
): Promise<{ filePath: string; sizeBytes: number }> {
  await sqlite.backup(destPath)
  const integrityOk = verifySqliteIntegrity(destPath)
  const sizeBytes = statSync(destPath).size
  const nowIso = new Date().toISOString()

  sqlite
    .prepare(
      `INSERT INTO backup_log (file_path, trigger_type, integrity_ok, size_bytes, created_at)
       VALUES (?, 'manual', ?, ?, ?)`
    )
    .run(destPath, integrityOk ? 1 : 0, sizeBytes, nowIso)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'EXPORT_BACKUP',
    tableName: 'backup_log',
    recordId: destPath,
    newValue: { sizeBytes }
  })

  return { filePath: destPath, sizeBytes }
}

export function runDatabaseMaintenance(
  sqlite: Database.Database,
  actorUserId: number
): { quickCheckOk: boolean; beforeSizeBytes: number; afterSizeBytes: number } {
  const dbPath = sqlite.name
  let beforeSizeBytes = 0
  if (dbPath && dbPath !== ':memory:') {
    try {
      beforeSizeBytes = statSync(dbPath).size
    } catch {
      beforeSizeBytes = 0
    }
  }

  const quick = sqlite.pragma('quick_check', { simple: true }) as string
  const quickCheckOk = quick === 'ok'
  sqlite.exec('PRAGMA optimize;')
  if (dbPath && dbPath !== ':memory:') {
    sqlite.exec('VACUUM;')
  }

  let afterSizeBytes = beforeSizeBytes
  if (dbPath && dbPath !== ':memory:') {
    try {
      afterSizeBytes = statSync(dbPath).size
    } catch {
      afterSizeBytes = beforeSizeBytes
    }
  }

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DB_MAINTENANCE',
    tableName: 'system',
    recordId: 'vacuum_optimize',
    newValue: { quickCheckOk, beforeSizeBytes, afterSizeBytes }
  })

  return { quickCheckOk, beforeSizeBytes, afterSizeBytes }
}

export function getLoginHistory(
  sqlite: Database.Database,
  limit = 50
): AuditLogRowDto[] {
  return sqlite
    .prepare(
      `SELECT a.id, a.user_id AS userId, COALESCE(u.username, 'system') AS username,
              a.action, a.table_name AS tableName, a.record_id AS recordId,
              a.old_json AS oldValueJson, a.new_json AS newValueJson,
              a.created_at AS createdAt
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.action IN ('LOGIN_SUCCESS', 'LOGIN_LOCKED', 'CHANGE_PASSWORD', 'RESET_USER_PASSWORD', 'UNLOCK_USER')
       ORDER BY a.id DESC
       LIMIT ?`
    )
    .all(Math.min(200, Math.max(1, limit))) as AuditLogRowDto[]
}

export interface CompanyBrandingDto {
  companyName: string
  companyAddress: string
  companyPhone: string
  companyTaxId: string
  companyCommercialReg: string
  printFooterNote: string
  logoDataUrl: string
}

export function getCompanyBranding(sqlite: Database.Database): CompanyBrandingDto {
  const rows = sqlite
    .prepare(
      `SELECT key, value FROM app_settings
       WHERE key IN (
         'company_name', 'company_address', 'company_phone',
         'company_tax_id', 'company_commercial_reg', 'print_footer_note', 'company_logo_data_url'
       )`
    )
    .all() as Array<{ key: string; value: string }>
  const m = new Map(rows.map((r) => [r.key, r.value]))
  return {
    companyName: m.get('company_name') ?? '',
    companyAddress: m.get('company_address') ?? '',
    companyPhone: m.get('company_phone') ?? '',
    companyTaxId: m.get('company_tax_id') ?? '',
    companyCommercialReg: m.get('company_commercial_reg') ?? '',
    printFooterNote: m.get('print_footer_note') ?? '',
    logoDataUrl: m.get('company_logo_data_url') ?? ''
  }
}

/**
 * فحص دوري لسلامة قاعدة البيانات (quick_check الافتراضي، أو integrity_check الكامل).
 * النتيجة بتتسجل في integrity_checks عشان الشاشة تعرض آخر فحص وامتى كان،
 * والإقلاع بيفحص لو آخر فحص بقى قديم.
 */
export function runIntegrityCheck(
  sqlite: Database.Database,
  actorUserId: number | null,
  source: 'startup' | 'manual',
  mode: 'quick' | 'full' = 'quick'
): IntegrityCheckDto {
  const startedAt = Date.now()
  let ok = false
  let message = ''
  try {
    const pragma = mode === 'full' ? 'integrity_check' : 'quick_check'
    const result = sqlite.pragma(pragma, { simple: true }) as string
    ok = result === 'ok'
    message = result
  } catch (err) {
    ok = false
    message = err instanceof Error ? err.message : String(err)
  }
  const durationMs = Date.now() - startedAt
  const checkedAt = new Date().toISOString()

  const info = sqlite
    .prepare(
      `INSERT INTO integrity_checks (checked_at, mode, ok, message, source, duration_ms)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(checkedAt, mode, ok ? 1 : 0, message, source, durationMs)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DB_INTEGRITY_CHECK',
    tableName: 'system',
    recordId: String(info.lastInsertRowid),
    newValue: { mode, ok, source, durationMs }
  })

  return {
    id: Number(info.lastInsertRowid),
    checkedAt,
    mode,
    ok,
    message,
    source,
    durationMs
  }
}

export function listIntegrityChecks(sqlite: Database.Database, limit = 10): IntegrityCheckDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, checked_at AS checkedAt, mode, ok, message, source, duration_ms AS durationMs
       FROM integrity_checks ORDER BY id DESC LIMIT ?`
    )
    .all(Math.min(100, Math.max(1, limit))) as Array<{
    id: number
    checkedAt: string
    mode: 'quick' | 'full'
    ok: number
    message: string
    source: 'startup' | 'manual'
    durationMs: number
  }>
  return rows.map((r) => ({ ...r, ok: Boolean(r.ok) }))
}

/** هل فات وقت كفاية على آخر فحص عشان نعمله تاني عند الإقلاع؟ */
export function shouldRunScheduledIntegrityCheck(sqlite: Database.Database): boolean {
  const intervalRow = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'integrity_check_interval_days'`)
    .get() as { value: string } | undefined
  const days = Number(intervalRow?.value ?? 7)
  const intervalDays = Number.isFinite(days) && days > 0 ? days : 7

  const last = sqlite
    .prepare(`SELECT checked_at AS checkedAt FROM integrity_checks ORDER BY id DESC LIMIT 1`)
    .get() as { checkedAt: string } | undefined
  if (!last) return true
  const ageMs = Date.now() - new Date(last.checkedAt).getTime()
  return ageMs >= intervalDays * 24 * 60 * 60 * 1000
}
