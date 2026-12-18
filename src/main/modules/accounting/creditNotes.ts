import type Database from 'better-sqlite3'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { nextDocumentNumber } from './documents'
import { getMappedAccountCode } from './accountMapping'
import { postSystemJournalEntry } from './service'

export interface CreditNoteDto {
  id: number
  noteNumber: string
  invoiceId: number
  invoiceNumber: string
  customerId: number
  customerName: string
  issueDate: string
  reason: string
  subtotalInt: number
  vatInt: number
  totalInt: number
  status: 'issued' | 'cancelled'
  journalEntryId: number | null
  createdAt: string
}

export function listCreditNotes(sqlite: Database.Database): CreditNoteDto[] {
  return sqlite
    .prepare(
      `SELECT cn.id, cn.note_number AS noteNumber, cn.invoice_id AS invoiceId,
              inv.invoice_number AS invoiceNumber, cn.customer_id AS customerId,
              c.name AS customerName, cn.issue_date AS issueDate, cn.reason,
              cn.subtotal_int AS subtotalInt, cn.vat_int AS vatInt, cn.total_int AS totalInt,
              cn.status, cn.journal_entry_id AS journalEntryId, cn.created_at AS createdAt
       FROM credit_notes cn
       INNER JOIN invoices inv ON inv.id = cn.invoice_id
       INNER JOIN customers c ON c.id = cn.customer_id
       ORDER BY cn.id DESC`
    )
    .all() as CreditNoteDto[]
}

export function getCreditNote(sqlite: Database.Database, id: number): CreditNoteDto {
  const note = listCreditNotes(sqlite).find((row) => row.id === id)
  if (!note) throw new Error('إشعار الدائن غير موجود')
  return note
}

/**
 * إشعار دائن كمستند مستقل بترقيم متسلسل CN-YYYY-NNNN:
 * بيعكس كامل قيمة فاتورة مُصدرة (أو جزء منها) في قيد واحد، ويخفّض رصيد العميل،
 * ويسجّل المرجع في سجل التدقيق. ممنوع إشعارين على نفس الفاتورة.
 */
export function createCreditNote(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    invoiceId: number
    issueDate: string
    reason: string
    /** لو مش موجودة، الإشعار بكامل قيمة الفاتورة. */
    amount?: number
  }
): CreditNoteDto {
  const reason = input.reason.trim()
  if (!reason) throw new Error('يجب كتابة سبب إشعار الدائن')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) throw new Error('تاريخ الإشعار غير صحيح')

  const id = sqlite.transaction(() => {
    const invoice = sqlite
      .prepare(
        `SELECT inv.id, inv.invoice_number AS invoiceNumber, inv.customer_id AS customerId,
                inv.status, inv.total_amount_int AS totalAmountInt,
                COALESCE(tax.subtotal_amount_int, inv.total_amount_int) AS subtotalAmountInt,
                COALESCE(tax.vat_amount_int, 0) AS vatAmountInt
         FROM invoices inv
         LEFT JOIN invoice_tax_details tax ON tax.invoice_id = inv.id
         WHERE inv.id = ?`
      )
      .get(input.invoiceId) as
      | {
          id: number
          invoiceNumber: string
          customerId: number
          status: string
          totalAmountInt: number
          subtotalAmountInt: number
          vatAmountInt: number
        }
      | undefined
    if (!invoice) throw new Error('الفاتورة غير موجودة')
    if (invoice.status !== 'issued') throw new Error('لا يمكن إصدار إشعار دائن على فاتورة غير مُصدرة')
    const already = sqlite
      .prepare(`SELECT 1 FROM credit_notes WHERE invoice_id = ? AND status = 'issued'`)
      .get(invoice.id)
    if (already) throw new Error('يوجد إشعار دائن مُصدر بالفعل لهذه الفاتورة')

    const totalInt = input.amount !== undefined ? toMoneyInt(input.amount) : invoice.totalAmountInt
    if (totalInt <= 0) throw new Error('قيمة الإشعار يجب أن تكون أكبر من صفر')
    if (totalInt > invoice.totalAmountInt) throw new Error('قيمة الإشعار أكبر من إجمالي الفاتورة')
    const ratio = invoice.totalAmountInt > 0 ? totalInt / invoice.totalAmountInt : 0
    const subtotalInt = Math.round(invoice.subtotalAmountInt * ratio)
    const vatInt = totalInt - subtotalInt

    const noteNumber = nextDocumentNumber(sqlite, 'credit_note', input.issueDate)
    const info = sqlite
      .prepare(
        `INSERT INTO credit_notes
           (note_number, invoice_id, customer_id, issue_date, reason, subtotal_int, vat_int, total_int, status, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?)`
      )
      .run(
        noteNumber,
        invoice.id,
        invoice.customerId,
        input.issueDate,
        reason,
        subtotalInt,
        vatInt,
        totalInt,
        actorUserId,
        new Date().toISOString()
      )
    const noteId = Number(info.lastInsertRowid)
    sqlite
      .prepare(`INSERT INTO credit_note_lines (credit_note_id, description, amount_int) VALUES (?, ?, ?)`)
      .run(noteId, `إشعار دائن على الفاتورة ${invoice.invoiceNumber}: ${reason}`, totalInt)

    const lines = [
      { accountCode: getMappedAccountCode(sqlite, 'sales_revenue'), debitInt: subtotalInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: 0, creditInt: totalInt }
    ]
    if (vatInt > 0) {
      lines.push({ accountCode: getMappedAccountCode(sqlite, 'vat_output'), debitInt: vatInt, creditInt: 0 })
    }
    const journal = postSystemJournalEntry(sqlite, {
      journalType: 'adjustment',
      entryDate: input.issueDate,
      description: `إشعار دائن ${noteNumber} على الفاتورة ${invoice.invoiceNumber}`,
      referenceType: 'credit_note',
      referenceId: String(noteId),
      lines
    })
    sqlite.prepare(`UPDATE credit_notes SET journal_entry_id = ? WHERE id = ?`).run(journal.entryId, noteId)
    sqlite
      .prepare(`UPDATE customers SET balance_int = balance_int - ? WHERE id = ?`)
      .run(totalInt, invoice.customerId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_CREDIT_NOTE',
      tableName: 'credit_notes',
      recordId: String(noteId),
      newValue: { noteNumber, invoiceId: invoice.id, totalInt, journalEntryId: journal.entryId }
    })
    return noteId
  })()

  return getCreditNote(sqlite, id)
}
