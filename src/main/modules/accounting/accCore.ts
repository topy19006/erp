import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { writeAuditLog } from '@main/services/audit'
import { postBalancedJournalEntry } from './service'

export function requireAccountingRole(role: UserRole): void {
  if (role !== 'admin' && role !== 'manager' && role !== 'accountant') {
    throw new Error('هذه العملية متاحة للمحاسب أو المدير فقط')
  }
}

export function getMappedAccountCode(sqlite: Database.Database, mappingKey: string): string {
  const row = sqlite
    .prepare(`SELECT account_code AS code FROM account_mapping WHERE mapping_key = ?`)
    .get(mappingKey) as { code: string } | undefined
  if (!row) throw new Error(`ربط الحساب غير موجود في account_mapping: ${mappingKey}`)
  return row.code
}

export function listAccountMapping(sqlite: Database.Database) {
  return sqlite
    .prepare(`SELECT id, mapping_key AS mappingKey, account_code AS accountCode, description FROM account_mapping ORDER BY id ASC`)
    .all()
}

export function updateAccountMapping(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  mappingKey: string,
  accountCode: string
) {
  requireAccountingRole(actorRole)
  const acc = sqlite.prepare(`SELECT id FROM accounts WHERE code = ?`).get(accountCode)
  if (!acc) throw new Error(`الحساب غير موجود: ${accountCode}`)
  sqlite
    .prepare(`UPDATE account_mapping SET account_code = ? WHERE mapping_key = ?`)
    .run(accountCode, mappingKey)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_UPDATE_MAPPING',
    tableName: 'account_mapping',
    recordId: mappingKey,
    newValue: { accountCode }
  })
}

export function listAccountTree(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT id, code, name, account_type AS accountType, parent_id AS parentId,
              normal_side AS normalSide, is_header AS isHeader, is_active AS isActive,
              is_suggestion AS isSuggestion, balance_int AS balanceInt
       FROM accounts ORDER BY code ASC`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    accountType: string
    parentId: number | null
    normalSide: string
    isHeader: number
    isActive: number
    isSuggestion: number
    balanceInt: number
  }>
}

export function saveAccountNode(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    id?: number
    code: string
    name: string
    accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'
    parentId?: number | null
    normalSide: 'debit' | 'credit'
    isHeader?: boolean
  }
) {
  requireAccountingRole(actorRole)
  if (input.id) {
    sqlite
      .prepare(
        `UPDATE accounts SET code = ?, name = ?, account_type = ?, parent_id = ?, normal_side = ?, is_header = ?, is_suggestion = 0 WHERE id = ?`
      )
      .run(
        input.code,
        input.name,
        input.accountType,
        input.parentId ?? null,
        input.normalSide,
        input.isHeader ? 1 : 0,
        input.id
      )
    return { id: input.id }
  }
  const res = sqlite
    .prepare(
      `INSERT INTO accounts (code, name, account_type, parent_id, normal_side, is_header, is_active, is_suggestion, balance_int)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0)`
    )
    .run(
      input.code,
      input.name,
      input.accountType,
      input.parentId ?? null,
      input.normalSide,
      input.isHeader ? 1 : 0
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_CREATE_ACCOUNT',
    tableName: 'accounts',
    recordId: String(res.lastInsertRowid),
    newValue: input
  })
  return { id: Number(res.lastInsertRowid) }
}

export function deleteOrArchiveAccount(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  accountId: number
) {
  requireAccountingRole(actorRole)
  const used = (
    sqlite.prepare(`SELECT COUNT(*) AS cnt FROM journal_lines WHERE account_id = ?`).get(accountId) as {
      cnt: number
    }
  ).cnt
  if (used > 0) {
    throw new Error('لا يمكن حذف حساب عليه قيود مرحلة — يمكنك أرشفته فقط')
  }
  sqlite.prepare(`UPDATE accounts SET is_active = 0 WHERE id = ?`).run(accountId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_ARCHIVE_ACCOUNT',
    tableName: 'accounts',
    recordId: String(accountId)
  })
}

export function listFiscalPeriods(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT p.id, y.year_code AS yearCode, p.period_number AS periodNumber,
              p.name_ar AS nameAr, p.start_date AS startDate, p.end_date AS endDate,
              p.status, p.reopen_reason AS reopenReason
       FROM acc_fiscal_periods p
       JOIN acc_fiscal_years y ON y.id = p.fiscal_year_id
       ORDER BY y.year_code DESC, p.period_number ASC`
    )
    .all()
}

export function setFiscalPeriodStatus(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  periodId: number,
  nextStatus: 'open' | 'closed' | 'locked',
  reason?: string
) {
  requireAccountingRole(actorRole)
  const cur = sqlite
    .prepare(`SELECT status, name_ar AS nameAr FROM acc_fiscal_periods WHERE id = ?`)
    .get(periodId) as { status: string; nameAr: string } | undefined
  if (!cur) throw new Error('الفترة المالية غير موجودة')

  if (nextStatus === 'open' && cur.status !== 'open') {
    if (actorRole !== 'admin' && actorRole !== 'manager') {
      throw new Error('إعادة فتح الفترة المالية متاح للمدير فقط')
    }
    if (!reason?.trim()) {
      throw new Error('يجب كتابة سبب إعادة فتح الفترة المالية')
    }
  }

  sqlite
    .prepare(`UPDATE acc_fiscal_periods SET status = ?, reopen_reason = ? WHERE id = ?`)
    .run(nextStatus, reason ?? '', periodId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: `ACC_PERIOD_${nextStatus.toUpperCase()}`,
    tableName: 'acc_fiscal_periods',
    recordId: String(periodId),
    oldValue: { status: cur.status },
    newValue: { status: nextStatus, reason: reason ?? '' }
  })
}

export function assertPeriodOpenForDate(
  sqlite: Database.Database,
  dateStr: string
): { fiscalYear: number; periodId: number | null } {
  const d = dateStr.slice(0, 10)
  const yr = Number(d.slice(0, 4))
  const period = sqlite
    .prepare(
      `SELECT id, status, name_ar AS nameAr
       FROM acc_fiscal_periods
       WHERE start_date <= ? AND end_date >= ?
       LIMIT 1`
    )
    .get(d, d) as { id: number; status: string; nameAr: string } | undefined

  if (period && period.status !== 'open') {
    throw new Error(`الفترة المالية (${period.nameAr}) مغلقة أو مقفولة — لا يمكن الترحيل`)
  }
  return { fiscalYear: yr, periodId: period?.id ?? null }
}

export function nextFiscalJournalNumber(sqlite: Database.Database, fiscalYear: number): string {
  const prefix = `JE-${fiscalYear}-`
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(entry_number, 9) AS INTEGER)), 0) + 1 AS nextSeq
       FROM journal_entries WHERE entry_number LIKE ?`
    )
    .get(`${prefix}%`) as { nextSeq: number }
  return `${prefix}${String(row.nextSeq).padStart(4, '0')}`
}

export function postHardenedJournalEntry(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    journalType: 'manual' | 'system' | 'opening' | 'closing' | 'reversal' | 'adjustment'
    entryDate: string
    description: string
    referenceType: string
    referenceId: string
    attachmentPath?: string
    reversedEntryId?: number | null
    lines: Array<{ accountCode: string; debitInt: number; creditInt: number; department?: string | null }>
  }
): { entryId: number; entryNumber: string } {
  requireAccountingRole(actorRole)
  const { fiscalYear, periodId } = assertPeriodOpenForDate(sqlite, input.entryDate)
  const entryNumber = nextFiscalJournalNumber(sqlite, fiscalYear)

  const entryId = postBalancedJournalEntry(sqlite, {
    entryNumber,
    description: input.description,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    lines: input.lines,
    createdAt: `${input.entryDate.slice(0, 10)}T12:00:00.000Z`
  })

  sqlite
    .prepare(
      `UPDATE journal_entries
       SET journal_type = ?, fiscal_year = ?, period_id = ?, is_posted = 1,
           reversed_entry_id = ?, attachment_path = ?
       WHERE id = ?`
    )
    .run(
      input.journalType,
      fiscalYear,
      periodId,
      input.reversedEntryId ?? null,
      input.attachmentPath ?? '',
      entryId
    )

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_POST_JOURNAL',
    tableName: 'journal_entries',
    recordId: String(entryId),
    newValue: { entryNumber, journalType: input.journalType }
  })

  return { entryId, entryNumber }
}

export function reverseJournalEntryHardened(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  entryId: number,
  entryDate: string,
  reason: string
) {
  requireAccountingRole(actorRole)
  const orig = sqlite
    .prepare(`SELECT id, entry_number AS entryNumber, description FROM journal_entries WHERE id = ?`)
    .get(entryId) as { id: number; entryNumber: string; description: string } | undefined
  if (!orig) throw new Error('القيد الأصلي غير موجود')

  const already = sqlite
    .prepare(`SELECT id FROM journal_entries WHERE reversed_entry_id = ?`)
    .get(entryId)
  if (already) throw new Error('تم عكس هذا القيد مسبقاً')

  const origLines = sqlite
    .prepare(
      `SELECT a.code AS accountCode, jl.debit_int AS debitInt, jl.credit_int AS creditInt, jl.department
       FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
       WHERE jl.journal_entry_id = ?`
    )
    .all(entryId) as Array<{
    accountCode: string
    debitInt: number
    creditInt: number
    department: string | null
  }>

  return postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
    journalType: 'reversal',
    entryDate,
    description: `عكس قيد ${orig.entryNumber}: ${reason}`,
    referenceType: 'journal_reversal',
    referenceId: String(entryId),
    reversedEntryId: entryId,
    lines: origLines.map((l) => ({
      accountCode: l.accountCode,
      debitInt: l.creditInt,
      creditInt: l.debitInt,
      department: l.department
    }))
  })
}

export function postOpeningBalances(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  entryDate: string,
  lines: Array<{ accountCode: string; debitInt: number; creditInt: number }>
) {
  const dr = lines.reduce((s, l) => s + l.debitInt, 0)
  const cr = lines.reduce((s, l) => s + l.creditInt, 0)
  if (dr !== cr || dr <= 0) {
    throw new Error('قيد الأرصدة الافتتاحية غير متوازن (مجموع المدين يجب أن يساوي الدائن)')
  }
  return postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
    journalType: 'opening',
    entryDate,
    description: `قيد الأرصدة الافتتاحية بتاريخ ${entryDate}`,
    referenceType: 'opening_balance',
    referenceId: entryDate,
    lines
  })
}
