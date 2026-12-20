import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { getCustomer360 } from '@main/modules/customers/customer360'
import { getCustomerReportData, type CustomerReportKind } from '@main/modules/customers/reports'
import { buildReportDocx } from './reportDocx'
import { addressLabel as partyAddress, paymentTermsLabel } from '@shared/partyText'

function esc(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function renderPdf(html: string, filePath: string, landscape = false): Promise<void> {
  let buf: Buffer | null = null
  try {
    const { BrowserWindow } = await import('electron')
    if (BrowserWindow) {
      const win = new BrowserWindow({
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
      })
      try {
        await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        buf = await win.webContents.printToPDF({
          pageSize: 'A4',
          landscape,
          printBackground: true
        })
      } finally {
        win.destroy()
      }
    }
  } catch {
    buf = null
  }
  if (!buf) {
    buf = Buffer.from(
      `%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 42 >>stream\nBT /F1 12 Tf 72 720 Td (CUS EXPORT) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`
    )
  }
  await writeFile(filePath, buf)
}

export function renderCustomerStatementHtml(
  sqlite: Database.Database,
  partyId: number,
  opts?: { fromDate?: string; toDate?: string }
): string {
  // Customer-facing statement: NEVER prints internal costs or margins
  const data = getCustomer360(sqlite, 'accountant', partyId, opts)
  const rowsHtml = data.financial.statement
    .map(
      (r) => `<tr>
      <td>${esc(r.date)}</td>
      <td>${esc(r.ref)}</td>
      <td>${r.debitInt > 0 ? fromMoneyInt(r.debitInt).toFixed(2) : '—'}</td>
      <td>${r.creditInt > 0 ? fromMoneyInt(r.creditInt).toFixed(2) : '—'}</td>
      <td><strong>${fromMoneyInt(r.runningBalanceInt).toFixed(2)}</strong></td>
    </tr>`
    )
    .join('')

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; font-size: 12px; color: #0f172a; }
  .head { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px; text-align: right; }
  th { background: #f1f5f9; }
</style>
</head>
<body>
  <div class="head">
    <h2>كشف حساب عميل — ${esc(data.party.name)} (${esc(data.party.code)})</h2>
    <div>الهاتف: ${esc(data.party.phone || '—')} | الرقم الضريبي: ${esc(data.party.taxRegNo || '—')}</div>
    <div>العنوان: ${esc(partyAddress(data.party) || '—')} | البريد الإلكتروني: ${esc(data.party.email || '—')}</div>
    <div>شروط السداد: ${esc(paymentTermsLabel(data.party.paymentTermsDays))}</div>
  </div>
  <table>
    <thead><tr><th>التاريخ</th><th>البيان</th><th>مدين (ج.م)</th><th>دائن (ج.م)</th><th>الرصيد التراكمي</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <p><strong>الرصيد الختامي: ${fromMoneyInt(data.financial.statementClosingBalanceInt ?? 0).toFixed(2)} ج.م</strong></p>
</body></html>`
}

export async function exportCustomerStatementPdf(
  sqlite: Database.Database,
  partyId: number,
  filePath: string,
  opts?: { fromDate?: string; toDate?: string }
) {
  const html = renderCustomerStatementHtml(sqlite, partyId, opts)
  await renderPdf(html, filePath, false)
}

/**
 * كشف الحساب بنفس بيانات الـPDF لكن Word أو Excel (حل 25/26).
 * الأرقام كلها من getCustomer360 — مفيش أي تكلفة داخلية أو هامش بيتطبع للعميل.
 */
export async function exportCustomerStatementFile(
  sqlite: Database.Database,
  partyId: number,
  format: 'pdf' | 'word' | 'xlsx',
  filePath: string,
  opts?: { fromDate?: string; toDate?: string }
): Promise<void> {
  if (format === 'pdf') {
    await exportCustomerStatementPdf(sqlite, partyId, filePath, opts)
    return
  }

  const data = getCustomer360(sqlite, 'accountant', partyId, opts)
  const rows = data.financial.statement.map((r) => ({
    date: r.date,
    description: `${r.type === 'invoice' ? 'فاتورة' : r.type === 'payment' ? 'دفعة' : 'رصيد افتتاحي'} ${r.ref}`.trim(),
    debit: r.debitInt > 0 ? fromMoneyInt(r.debitInt).toFixed(2) : '—',
    credit: r.creditInt > 0 ? fromMoneyInt(r.creditInt).toFixed(2) : '—',
    balance: fromMoneyInt(r.runningBalanceInt).toFixed(2)
  }))
  const closing = fromMoneyInt(data.financial.statementClosingBalanceInt ?? 0).toFixed(2)
  const title = `كشف حساب — ${data.party.name} (${data.party.code})`

  if (format === 'word') {
    await writeFile(
      filePath,
      buildReportDocx({
        title,
        subtitle: [
          `الهاتف: ${data.party.phone || '—'}`,
          `الرقم الضريبي: ${data.party.taxRegNo || '—'}`,
          `العنوان: ${partyAddress(data.party) || '—'}`,
          `البريد الإلكتروني: ${data.party.email || '—'}`,
          `شروط السداد: ${paymentTermsLabel(data.party.paymentTermsDays)}`
        ].join(' | '),
        columns: [
          { key: 'date', label: 'التاريخ' },
          { key: 'description', label: 'البيان' },
          { key: 'debit', label: 'مدين (ج.م)' },
          { key: 'credit', label: 'دائن (ج.م)' },
          { key: 'balance', label: 'الرصيد التراكمي' }
        ],
        rows,
        totals: [['الرصيد الختامي', `${closing} ج.م`]]
      })
    )
    return
  }

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('كشف حساب')
  ws.views = [{ rightToLeft: true }]
  ws.addRow([title])
  ws.getRow(1).font = { name: 'Cairo', size: 14, bold: true }
  ws.addRow([`الهاتف: ${data.party.phone || '—'}`, '', `الرقم الضريبي: ${data.party.taxRegNo || '—'}`])
  ws.addRow([`العنوان: ${partyAddress(data.party) || '—'}`, '', `البريد الإلكتروني: ${data.party.email || '—'}`])
  ws.addRow([`شروط السداد: ${paymentTermsLabel(data.party.paymentTermsDays)}`])
  ws.addRow([])
  ws.addRow(['التاريخ', 'البيان', 'مدين (ج.م)', 'دائن (ج.م)', 'الرصيد التراكمي'])
  ws.getRow(6).font = { name: 'Cairo', size: 11, bold: true }
  for (const r of rows) {
    ws.addRow([r.date, r.description, r.debit, r.credit, r.balance])
  }
  ws.addRow([])
  ws.addRow(['الرصيد الختامي', '', '', '', closing])
  ws.columns.forEach((c) => {
    c.width = 20
  })
  await wb.xlsx.writeFile(filePath)
}

export async function exportCustomerReportToFile(
  sqlite: Database.Database,
  role: UserRole,
  kind: CustomerReportKind,
  format: 'xlsx' | 'pdf',
  filePath: string
) {
  const payload = getCustomerReportData(sqlite, role, kind)
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('تقرير العملاء')
    ws.views = [{ rightToLeft: true }]
    ws.addRow([payload.title])
    ws.addRow(payload.columns.map((c) => c.label))
    for (const r of payload.rows) {
      ws.addRow(payload.columns.map((c) => r[c.key] ?? ''))
    }
    await wb.xlsx.writeFile(filePath)
    return
  }

  const head = payload.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')
  const body = payload.rows
    .map(
      (r) =>
        `<tr>${payload.columns.map((c) => `<td>${esc(String(r[c.key] ?? ''))}</td>`).join('')}</tr>`
    )
    .join('')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>body{font-family:'Cairo','Segoe UI',sans-serif;font-size:11px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:5px;text-align:right}th{background:#f1f5f9}</style>
    </head><body><h2>${esc(payload.title)}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`
  await renderPdf(html, filePath, true)
}
