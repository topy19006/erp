import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { writeAuditLog } from '@main/services/audit'
import { requireAccountingRole } from './accCore'

/**
 * مراكز التكلفة مبنية على حقل department الموجود أصلاً على بنود القيود،
 * فمفيش جدول موازي للقيود: مركز التكلفة هو كود مخزّن في journal_lines.department.
 * الجدول ده بيحفظ التعريف (الكود والاسم والحالة) والتقرير بيتجمّع من القيود.
 */

export interface CostCenterDto {
  id: number
  code: string
  name: string
  isActive: boolean
  notes: string
  createdAt: string
}

export interface CostCenterReportRow {
  code: string
  name: string
  revenueInt: number
  expenseInt: number
  netInt: number
  lineCount: number
}

export interface CostCenterReport {
  fromDate: string
  toDate: string
  rows: CostCenterReportRow[]
  unassigned: CostCenterReportRow
  totalRevenueInt: number
  totalExpenseInt: number
  totalNetInt: number
}

/** مراكز التكلفة الافتراضية = أقسام المصنع الموجودة في النظام + مركز عام. */
export const DEFAULT_COST_CENTERS: Array<[string, string]> = [
  ['general', 'مركز عام (غير مخصص)'],
  ['sewing', 'الخياطة'],
  ['silk_screen', 'السلك سكرين'],
  ['dtf', 'طباعة DTF'],
  ['lc', 'القص والنقش']
]

export function ensureDefaultCostCenters(sqlite: Database.Database): void {
  const count = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM acc_cost_centers`)
    .get() as { cnt: number }
  if (count.cnt > 0) return
  const insert = sqlite.prepare(
    `INSERT OR IGNORE INTO acc_cost_centers (code, name_ar, is_active, notes, created_at)
     VALUES (?, ?, 1, '', ?)`
  )
  const now = new Date().toISOString()
  for (const [code, name] of DEFAULT_COST_CENTERS) insert.run(code, name, now)
}

export function listCostCenters(sqlite: Database.Database): CostCenterDto[] {
  ensureDefaultCostCenters(sqlite)
  const rows = sqlite
    .prepare(
      `SELECT id, code, name_ar AS name, is_active AS isActive, notes, created_at AS createdAt
       FROM acc_cost_centers ORDER BY code ASC`
    )
    .all() as Array<Omit<CostCenterDto, 'isActive'> & { isActive: number }>
  return rows.map((row) => ({ ...row, isActive: row.isActive === 1 }))
}

export function saveCostCenter(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: { id?: number; code: string; name: string; isActive?: boolean; notes?: string }
): { id: number } {
  requireAccountingRole(actorRole)
  const code = input.code.trim()
  const name = input.name.trim()
  if (!/^[a-z0-9_-]{2,40}$/.test(code)) {
    throw new Error('كود مركز التكلفة لازم يكون حروف إنجليزية صغيرة أو أرقام أو شرطة (2 إلى 40 حرف)')
  }
  if (name.length < 2) throw new Error('اسم مركز التكلفة قصير جداً')

  const duplicate = sqlite
    .prepare(`SELECT id FROM acc_cost_centers WHERE code = ? AND id != ?`)
    .get(code, input.id ?? 0) as { id: number } | undefined
  if (duplicate) throw new Error('كود مركز التكلفة مستخدم بالفعل')

  if (input.id) {
    sqlite
      .prepare(
        `UPDATE acc_cost_centers SET code = ?, name_ar = ?, is_active = ?, notes = ? WHERE id = ?`
      )
      .run(code, name, input.isActive === false ? 0 : 1, input.notes ?? '', input.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'ACC_UPDATE_COST_CENTER',
      tableName: 'acc_cost_centers',
      recordId: String(input.id),
      newValue: input
    })
    return { id: input.id }
  }

  const info = sqlite
    .prepare(
      `INSERT INTO acc_cost_centers (code, name_ar, is_active, notes, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(code, name, input.isActive === false ? 0 : 1, input.notes ?? '', new Date().toISOString())
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_CREATE_COST_CENTER',
    tableName: 'acc_cost_centers',
    recordId: String(id),
    newValue: input
  })
  return { id }
}

/** الحذف بيتحوّل لأرشفة لو المركز مستخدم في قيود — عشان ما نكسرش تاريخ الدفاتر. */
export function archiveCostCenter(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  id: number
): { archived: boolean; deleted: boolean } {
  requireAccountingRole(actorRole)
  const center = sqlite
    .prepare(`SELECT id, code FROM acc_cost_centers WHERE id = ?`)
    .get(id) as { id: number; code: string } | undefined
  if (!center) throw new Error('مركز التكلفة غير موجود')
  const used = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM journal_lines WHERE department = ?`)
    .get(center.code) as { cnt: number }
  if (used.cnt > 0) {
    sqlite.prepare(`UPDATE acc_cost_centers SET is_active = 0 WHERE id = ?`).run(id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'ACC_ARCHIVE_COST_CENTER',
      tableName: 'acc_cost_centers',
      recordId: String(id)
    })
    return { archived: true, deleted: false }
  }
  sqlite.prepare(`DELETE FROM acc_cost_centers WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_DELETE_COST_CENTER',
    tableName: 'acc_cost_centers',
    recordId: String(id)
  })
  return { archived: false, deleted: true }
}

/** تقرير لكل مركز: إيراد ومصروف وصافي وعدد بنود، مع سطر «غير مخصص» للبنود بدون مركز. */
export function getCostCenterReport(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
): CostCenterReport {
  ensureDefaultCostCenters(sqlite)
  const centers = listCostCenters(sqlite)
  const rows = sqlite
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(jl.department), ''), '') AS department,
              a.account_type AS accountType,
              COALESCE(SUM(jl.debit_int), 0) AS dr,
              COALESCE(SUM(jl.credit_int), 0) AS cr,
              COUNT(*) AS lineCount
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE a.account_type IN ('revenue', 'expense')
         AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
       GROUP BY department, a.account_type`
    )
    .all(fromDate, toDate) as Array<{
    department: string
    accountType: 'revenue' | 'expense'
    dr: number
    cr: number
    lineCount: number
  }>

  const byCode = new Map<string, CostCenterReportRow>()
  for (const center of centers) {
    byCode.set(center.code, {
      code: center.code,
      name: center.name,
      revenueInt: 0,
      expenseInt: 0,
      netInt: 0,
      lineCount: 0
    })
  }
  const unassigned: CostCenterReportRow = {
    code: '',
    name: 'بدون مركز تكلفة',
    revenueInt: 0,
    expenseInt: 0,
    netInt: 0,
    lineCount: 0
  }

  for (const row of rows) {
    const target =
      row.department && byCode.has(row.department) ? byCode.get(row.department)! : unassigned
    if (!row.department || !byCode.has(row.department)) {
      // مركز متعرّف عليه في القيود بس مش معرّف في الجدول: يظهر باسم كوده بدل ما يختفي
      if (row.department) {
        const existing = byCode.get(row.department)
        if (existing) {
          if (row.accountType === 'revenue') existing.revenueInt += row.cr - row.dr
          else existing.expenseInt += row.dr - row.cr
          existing.lineCount += row.lineCount
          continue
        }
      }
    }
    if (row.accountType === 'revenue') target.revenueInt += row.cr - row.dr
    else target.expenseInt += row.dr - row.cr
    target.lineCount += row.lineCount
  }

  const reportRows = [...byCode.values()].map((row) => ({
    ...row,
    netInt: row.revenueInt - row.expenseInt
  }))
  unassigned.netInt = unassigned.revenueInt - unassigned.expenseInt

  // الإجمالي لازم يشمل البنود اللي من غير مركز تكلفة، وإلا مجموع التقرير
  // يطلع أقل من حركة الحسابات الفعلية والفارق يضيع في «غير مخصص».
  const totalRevenueInt =
    reportRows.reduce((sum, row) => sum + row.revenueInt, 0) + unassigned.revenueInt
  const totalExpenseInt =
    reportRows.reduce((sum, row) => sum + row.expenseInt, 0) + unassigned.expenseInt

  return {
    fromDate,
    toDate,
    rows: reportRows,
    unassigned,
    totalRevenueInt,
    totalExpenseInt,
    totalNetInt: totalRevenueInt - totalExpenseInt
  }
}

/** تفاصيل بنود مركز تكلفة واحد — لفتح التفاصيل من التقرير. */
export function getCostCenterLines(
  sqlite: Database.Database,
  code: string,
  fromDate: string,
  toDate: string
) {
  return sqlite
    .prepare(
      `SELECT je.id AS entryId, je.entry_number AS entryNumber,
              substr(je.created_at, 1, 10) AS entryDate, je.description,
              a.code AS accountCode, a.name AS accountName, a.account_type AS accountType,
              jl.debit_int AS debitInt, jl.credit_int AS creditInt
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE COALESCE(NULLIF(TRIM(jl.department), ''), '') = ?
         AND substr(je.created_at, 1, 10) BETWEEN ? AND ?
       ORDER BY je.created_at ASC, jl.id ASC`
    )
    .all(code, fromDate, toDate) as Array<{
    entryId: number
    entryNumber: string
    entryDate: string
    description: string
    accountCode: string
    accountName: string
    accountType: string
    debitInt: number
    creditInt: number
  }>
}
