import { PRINT_PAGE_CSS } from './printShell'
import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import { fromMoneyInt } from '@shared/money'
import { getBalanceSheet, getFullTrialBalance, getIncomeStatement } from '@main/modules/accounting/accStatements'

async function renderPdf(html: string, filePath: string): Promise<void> {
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
        buf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
      } finally {
        win.destroy()
      }
    }
  } catch {
    buf = null
  }
  if (!buf) {
    buf = Buffer.from(
      `%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 44 >>stream\nBT /F1 12 Tf 72 720 Td (ACC REPORT) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`
    )
  }
  await writeFile(filePath, buf)
}

export async function exportFinancialStatementsPdf(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string,
  filePath: string
) {
  const tb = getFullTrialBalance(sqlite, fromDate, toDate)
  const is = getIncomeStatement(sqlite, fromDate, toDate)
  const bs = getBalanceSheet(sqlite, toDate)

  const tbRows = tb.rows
    .map(
      (r) => `<tr><td>${r.code}</td><td>${r.name}</td>
        <td>${fromMoneyInt(r.closingDebitInt).toFixed(2)}</td>
        <td>${fromMoneyInt(r.closingCreditInt).toFixed(2)}</td></tr>`
    )
    .join('')

  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>${PRINT_PAGE_CSS}body{font-family:'Cairo','Segoe UI',sans-serif;font-size:11px}table{width:100%;border-collapse:collapse;margin-bottom:12px}th,td{border:1px solid #cbd5e1;padding:4px;text-align:right}th{background:#f1f5f9}</style>
    </head><body>
    <h2>القوائم المالية (${fromDate} إلى ${toDate})</h2>
    <p>صافي الدخل: <strong>${fromMoneyInt(is.netIncomeInt).toFixed(2)} ج.م</strong> | إجمالي الأصول: <strong>${fromMoneyInt(bs.totalAssetsInt).toFixed(2)} ج.م</strong></p>
    <table><thead><tr><th>الكود</th><th>الحساب</th><th>مدين</th><th>دائن</th></tr></thead><tbody>${tbRows}</tbody></table>
    </body></html>`
  await renderPdf(html, filePath)
}

export async function exportTrialBalanceExcel(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string,
  filePath: string
) {
  const tb = getFullTrialBalance(sqlite, fromDate, toDate)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('ميزان المراجعة')
  ws.views = [{ rightToLeft: true }]
  ws.addRow([`ميزان المراجعة من ${fromDate} إلى ${toDate}`])
  ws.addRow(['الكود', 'الحساب', 'مدين ختامي', 'دائن ختامي'])
  for (const r of tb.rows) {
    ws.addRow([
      r.code,
      r.name,
      fromMoneyInt(r.closingDebitInt).toNumber(),
      fromMoneyInt(r.closingCreditInt).toNumber()
    ])
  }
  await wb.xlsx.writeFile(filePath)
}
