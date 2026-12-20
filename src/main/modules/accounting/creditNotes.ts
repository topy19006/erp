import type Database from 'better-sqlite3'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { nextDocumentNumber } from './documents'
import { getMappedAccountCode } from './accountMapping'
import { postSystemJournalEntry } from './service'
import { MISSING_COMPANY_NAME } from '@main/services/printShell'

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

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function money(value: number): string {
  return (value / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** طبع إشعار دائن A4 PDF بنفس هوية الفواتير. */
export async function printCreditNoteToPdf(
  note: CreditNoteDto,
  filePath: string,
  branding?: {
    logoDataUrl?: string
    companyName?: string
    companyPhone?: string
    printFooterNote?: string
  }
): Promise<void> {
  const { BrowserWindow } = await import('electron')
  const { writeFile } = await import('fs/promises')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<style>@page { size:A4; margin:16mm; } body { font-family:'Cairo','Tahoma',Arial,sans-serif;color:#14213d;direction:rtl;font-size:13px; } .head { display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #b91c1c;padding-bottom:12px;margin-bottom:20px; } .brand { font-size:22px;font-weight:800;color:#7f1d1d; } .muted { color:#64748b;margin-top:4px; } .status { display:inline-block;padding:4px 9px;border-radius:999px;background:#fee2e2;color:#991b1b;font-weight:700; } table { width:100%;border-collapse:collapse;margin-top:18px; } th,td { border:1px solid #cbd5e1;padding:9px;text-align:right;font-variant-numeric:tabular-nums; } th { background:#fef2f2;color:#991b1b; } .total td { font-weight:800;background:#f8fafc; }</style></head><body>
<div class="head"><div><div class="brand">${escapeHtml(branding?.companyName || MISSING_COMPANY_NAME)}</div><div class="muted">إشعار دائن (مرتجع مبيعات)${branding?.companyPhone ? ` · ${escapeHtml(branding.companyPhone)}` : ''}</div></div><div>${branding?.logoDataUrl ? `<img src="${branding.logoDataUrl}" style="height:52px;" alt="logo" />` : ''}<div>رقم الإشعار: <strong>${escapeHtml(note.noteNumber)}</strong></div><div class="muted">التاريخ: ${escapeHtml(note.issueDate)}</div></div></div>
<p>العميل: <strong>${escapeHtml(note.customerName)}</strong> &nbsp; <span class="status">${note.status === 'cancelled' ? 'ملغي' : 'مُصدر'}</span></p>
<p class="muted">الفاتورة المرجعية: ${escapeHtml(note.invoiceNumber)} — السبب: ${escapeHtml(note.reason)}</p>
<table><thead><tr><th>البيان</th><th>القيمة (ج.م)</th></tr></thead><tbody>
<tr><td>قيمة المبيعات قبل الضريبة</td><td>${money(note.subtotalInt)}</td></tr>
<tr><td>ضريبة القيمة المضافة</td><td>${money(note.vatInt)}</td></tr>
<tr class="total"><td>إجمالي الإشعار الدائن</td><td>${money(note.totalInt)}</td></tr>
</tbody></table></body></html>`
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#444;padding:0 16mm;display:flex;justify-content:space-between;direction:rtl;font-family:Tahoma,Arial,sans-serif;"><span>${escapeHtml(branding?.printFooterNote || '')}</span><span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span></div>`
    })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}
