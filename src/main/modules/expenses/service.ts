import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { ExpenseCategory, UserRole } from '@shared/constants'
import type { ExpenseDto } from '@shared/contracts'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { postBalancedJournalEntry } from '@main/modules/accounting/service'
import {
  getMappedAccountCode,
  postHardenedJournalEntry,
  reverseJournalEntryHardened
} from '@main/modules/accounting/accCore'

const EXPENSE_ACCOUNT_BY_CATEGORY: Record<ExpenseCategory, string> = {
  rent: '5210',
  electricity: '5220',
  maintenance: '5230',
  transport: '5240',
  supplies: '5250',
  other: '5260'
}

export function listExpenses(sqlite: Database.Database, month?: string): ExpenseDto[] {
  const filter = month ? 'AND substr(expense_date, 1, 7) = ?' : ''
  const params = month ? [month] : []
  return sqlite
    .prepare(
      `SELECT e.id, e.title, e.category, e.amount_int AS amountInt,
              COALESCE(p.method, 'cash') AS paymentMethod,
              e.expense_date AS expenseDate, e.notes, e.created_at AS createdAt
       FROM expenses e
       LEFT JOIN expense_payments p ON p.expense_id = e.id
       WHERE e.deleted_at IS NULL ${filter}
       ORDER BY e.expense_date DESC, e.id DESC`
    )
    .all(...params) as ExpenseDto[]
}

export function createExpense(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    title: string
    category: ExpenseCategory
    amount: number
    paymentMethod: 'cash' | 'bank'
    expenseDate: string
    notes: string
  }
): ExpenseDto {
  const amountInt = toMoneyInt(input.amount)
  const nowIso = new Date().toISOString()

  const id = sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO expenses (title, category, amount_int, expense_date, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(input.title, input.category, amountInt, input.expenseDate, input.notes, actorUserId, nowIso)
    const expenseId = Number(info.lastInsertRowid)
    sqlite
      .prepare(`INSERT INTO expense_payments (expense_id, method) VALUES (?, ?)`)
      .run(expenseId, input.paymentMethod)
    postBalancedJournalEntry(sqlite, {
      entryNumber: `JE-EXP-${expenseId}-${Date.now()}`,
      description: `مصروف ${input.title}`,
      referenceType: 'expense',
      referenceId: String(expenseId),
      lines: [
        { accountCode: EXPENSE_ACCOUNT_BY_CATEGORY[input.category], debitInt: amountInt, creditInt: 0 },
        { accountCode: input.paymentMethod === 'cash' ? '1100' : '1110', debitInt: 0, creditInt: amountInt }
      ]
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_EXPENSE',
      tableName: 'expenses',
      recordId: String(expenseId),
      newValue: input
    })
    return expenseId
  })()

  return {
    id,
    title: input.title,
    category: input.category,
    amountInt,
    paymentMethod: input.paymentMethod,
    expenseDate: input.expenseDate,
    notes: input.notes,
    createdAt: nowIso
  }
}

export function softDeleteExpense(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): void {
  const nowIso = new Date().toISOString()
  sqlite.transaction(() => {
    const expense = sqlite
      .prepare(
        `SELECT e.title, e.category, e.amount_int AS amountInt, COALESCE(p.method, 'cash') AS paymentMethod
         FROM expenses e LEFT JOIN expense_payments p ON p.expense_id = e.id
         WHERE e.id = ? AND e.deleted_at IS NULL`
      )
      .get(id) as { title: string; category: ExpenseCategory; amountInt: number; paymentMethod: 'cash' | 'bank' } | undefined
    if (!expense) throw new Error('المصروف غير موجود أو تم عكسه بالفعل')
    sqlite.prepare(`UPDATE expenses SET deleted_at = ? WHERE id = ?`).run(nowIso, id)
    postBalancedJournalEntry(sqlite, {
      entryNumber: `JE-EXP-REV-${id}-${Date.now()}`,
      description: `عكس مصروف ${expense.title}`,
      referenceType: 'expense_reversal',
      referenceId: String(id),
      lines: [
        { accountCode: expense.paymentMethod === 'cash' ? '1100' : '1110', debitInt: expense.amountInt, creditInt: 0 },
        { accountCode: EXPENSE_ACCOUNT_BY_CATEGORY[expense.category], debitInt: 0, creditInt: expense.amountInt }
      ]
    })
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'SOFT_DELETE_EXPENSE',
      tableName: 'expenses',
      recordId: String(id),
      newValue: { deletedAt: nowIso }
    })
  })()
}

export interface CreateExpenseV2Input {
  title: string
  category: ExpenseCategory
  amount: number
  vatTreatment: 'taxable' | 'exempt' | 'non_deductible'
  department?: string
  cashBoxId?: number | null
  paymentMethod: 'cash' | 'bank'
  expenseDate: string
  attachmentPath?: string
  notes?: string
}

export function listExpensesV2(
  sqlite: Database.Database,
  filters?: { month?: string; department?: string; category?: string }
) {
  const where: string[] = [`e.deleted_at IS NULL`]
  const params: unknown[] = []
  if (filters?.month) {
    where.push(`substr(e.expense_date, 1, 7) = ?`)
    params.push(filters.month)
  }
  if (filters?.department) {
    where.push(`e.department = ?`)
    params.push(filters.department)
  }
  if (filters?.category) {
    where.push(`e.category = ?`)
    params.push(filters.category)
  }

  return sqlite
    .prepare(
      `SELECT e.id, e.title, e.category, e.amount_int AS amountInt,
              e.vat_treatment AS vatTreatment, e.vat_amount_int AS vatAmountInt,
              e.department, e.cash_box_id AS cashBoxId, e.status,
              e.journal_entry_id AS journalEntryId, e.attachment_path AS attachmentPath,
              COALESCE(p.method, 'cash') AS paymentMethod,
              e.expense_date AS expenseDate, e.notes, e.created_at AS createdAt
       FROM expenses e
       LEFT JOIN expense_payments p ON p.expense_id = e.id
       WHERE ${where.join(' AND ')}
       ORDER BY e.expense_date DESC, e.id DESC`
    )
    .all(...params) as Array<{
    id: number
    title: string
    category: ExpenseCategory
    amountInt: number
    vatTreatment: string
    vatAmountInt: number
    department: string
    cashBoxId: number | null
    status: string
    journalEntryId: number | null
    attachmentPath: string
    paymentMethod: 'cash' | 'bank'
    expenseDate: string
    notes: string
    createdAt: string
  }>
}

export function createExpenseV2(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: CreateExpenseV2Input
) {
  const subtotalInt = toMoneyInt(input.amount)
  if (subtotalInt <= 0) throw new Error('مبلغ المصروف يجب أن يكون أكبر من صفر')

  const vatRow = sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'vat_rate_pct'`).get() as
    | { value: string }
    | undefined
  const vatRate = Number(vatRow?.value ?? 14)

  const vatInt =
    input.vatTreatment === 'taxable' || input.vatTreatment === 'non_deductible'
      ? new Decimal(subtotalInt).mul(vatRate).div(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
      : 0
  const deductibleVatInt = input.vatTreatment === 'taxable' ? vatInt : 0
  const expAccountDebitInt = subtotalInt + (input.vatTreatment === 'non_deductible' ? vatInt : 0)
  const totalOutInt = subtotalInt + vatInt

  const box = input.cashBoxId
    ? (sqlite
        .prepare(`SELECT id, account_code AS accountCode, box_type AS boxType FROM acc_cash_boxes WHERE id = ?`)
        .get(input.cashBoxId) as { id: number; accountCode: string; boxType: string } | undefined)
    : (sqlite
        .prepare(`SELECT id, account_code AS accountCode, box_type AS boxType FROM acc_cash_boxes WHERE box_type = ? LIMIT 1`)
        .get(input.paymentMethod) as { id: number; accountCode: string; boxType: string } | undefined)

  const payAccCode =
    box?.accountCode ??
    getMappedAccountCode(sqlite, input.paymentMethod === 'bank' ? 'bank_main' : 'cash_main')

  const expCode = getMappedAccountCode(sqlite, `exp_${input.category}`)
  const nowIso = new Date().toISOString()

  const tx = sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO expenses
           (title, category, amount_int, expense_date, department, cash_box_id, vat_treatment,
            vat_amount_int, attachment_path, status, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)`
      )
      .run(
        input.title,
        input.category,
        totalOutInt,
        input.expenseDate,
        input.department ?? '',
        box?.id ?? null,
        input.vatTreatment,
        vatInt,
        input.attachmentPath ?? '',
        input.notes ?? '',
        actorUserId,
        nowIso
      )
    const expenseId = Number(info.lastInsertRowid)
    sqlite
      .prepare(`INSERT INTO expense_payments (expense_id, method) VALUES (?, ?)`)
      .run(expenseId, input.paymentMethod)

    const lines: Array<{ accountCode: string; debitInt: number; creditInt: number; department?: string | null }> = [
      { accountCode: expCode, debitInt: expAccountDebitInt, creditInt: 0, department: input.department || null }
    ]
    if (deductibleVatInt > 0) {
      lines.push({
        accountCode: getMappedAccountCode(sqlite, 'vat_input'),
        debitInt: deductibleVatInt,
        creditInt: 0
      })
    }
    lines.push({ accountCode: payAccCode, debitInt: 0, creditInt: totalOutInt })

    const je = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'system',
      entryDate: input.expenseDate,
      description: `مصروف تشغيلي: ${input.title}`,
      referenceType: 'expense',
      referenceId: String(expenseId),
      attachmentPath: input.attachmentPath ?? '',
      lines
    })

    sqlite.prepare(`UPDATE expenses SET journal_entry_id = ? WHERE id = ?`).run(je.entryId, expenseId)
    if (box) {
      sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int - ? WHERE id = ?`).run(totalOutInt, box.id)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_EXPENSE_V2',
      tableName: 'expenses',
      recordId: String(expenseId),
      newValue: { title: input.title, totalOutInt, vatInt, department: input.department }
    })

    return { expenseId, totalOutInt, vatInt, entryId: je.entryId }
  })
  return tx()
}

export function reverseExpenseV2(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  expenseId: number,
  reason: string
) {
  const exp = sqlite
    .prepare(
      `SELECT id, title, amount_int AS amountInt, cash_box_id AS cashBoxId,
              journal_entry_id AS journalEntryId, expense_date AS expenseDate, status
       FROM expenses WHERE id = ? AND deleted_at IS NULL`
    )
    .get(expenseId) as
    | {
        id: number
        title: string
        amountInt: number
        cashBoxId: number | null
        journalEntryId: number | null
        expenseDate: string
        status: string
      }
    | undefined
  if (!exp) throw new Error('المصروف غير موجود أو تم عكسه مسبقاً')
  if (!reason.trim()) throw new Error('يجب كتابة سبب عكس المصروف')

  const nowIso = new Date().toISOString()
  const tx = sqlite.transaction(() => {
    if (exp.journalEntryId) {
      reverseJournalEntryHardened(
        sqlite,
        actorUserId,
        actorRole,
        exp.journalEntryId,
        exp.expenseDate,
        reason
      )
    } else {
      softDeleteExpense(sqlite, actorUserId, expenseId)
      return
    }
    if (exp.cashBoxId) {
      sqlite
        .prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int + ? WHERE id = ?`)
        .run(exp.amountInt, exp.cashBoxId)
    }
    sqlite
      .prepare(`UPDATE expenses SET status = 'reversed', deleted_at = ? WHERE id = ?`)
      .run(nowIso, expenseId)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'REVERSE_EXPENSE_V2',
      tableName: 'expenses',
      recordId: String(expenseId),
      newValue: { reason }
    })
  })
  tx()
}

export function getExpenseAnalytics(sqlite: Database.Database, fromDate: string, toDate: string) {
  const byCategory = sqlite
    .prepare(
      `SELECT category, COALESCE(SUM(amount_int), 0) AS totalInt
       FROM expenses
       WHERE deleted_at IS NULL AND expense_date BETWEEN ? AND ?
       GROUP BY category`
    )
    .all(fromDate, toDate) as Array<{ category: string; totalInt: number }>

  const byDepartment = sqlite
    .prepare(
      `SELECT COALESCE(NULLIF(department, ''), 'عام') AS department, COALESCE(SUM(amount_int), 0) AS totalInt
       FROM expenses
       WHERE deleted_at IS NULL AND expense_date BETWEEN ? AND ?
       GROUP BY department`
    )
    .all(fromDate, toDate) as Array<{ department: string; totalInt: number }>

  return {
    byCategory: byCategory.map((r) => ({ category: r.category, totalEgp: fromMoneyInt(r.totalInt).toNumber() })),
    byDepartment: byDepartment.map((r) => ({ department: r.department, totalEgp: fromMoneyInt(r.totalInt).toNumber() })),
    totalEgp: fromMoneyInt(byCategory.reduce((s, r) => s + r.totalInt, 0)).toNumber()
  }
}
