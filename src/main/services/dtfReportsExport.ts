import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { getCompanyBranding } from '@main/modules/system/service'
import { MISSING_COMPANY_NAME } from './printShell'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { getDtfQuotationDetail } from '@main/modules/dtf/pricing'
import { getDtfReportData, type DtfReportKind } from '@main/modules/dtf/reports'
import { buildReportDocx } from './reportDocx'

function esc(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function renderPdf(html: string, filePath: string, landscape = false): Promise<void> {
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const buf = await win.webContents.printToPDF({ pageSize: 'A4', landscape, printBackground: true })
    await writeFile(filePath, buf)
  } finally {
    win.destroy()
  }
}

export function renderDtfQuotationHtml(
  sqlite: Database.Database,
  quotationId: number
): string {
  // Strictly NO cost, margin, or internal snapshot fields in quotation PDF
  const q = getDtfQuotationDetail(sqlite, 'operator', quotationId)
  const branding = getCompanyBranding(sqlite)
  const quoteBrandName = branding.companyName.trim() || MISSING_COMPANY_NAME
  const rowsHtml = q.lines
    .map(
      (l, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(l.description)}</td>
        <td>${l.serviceType === 'pressing' ? 'طباعة + كبس' : 'فيلم / ترانسفير'}</td>
        <td>${l.qty}</td>
        <td>${fromMoneyInt(l.unitPriceInt).toFixed(2)}</td>
        <td>${fromMoneyInt(l.lineTotalInt).toFixed(2)}</td>
      </tr>`
    )
    .join('')

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 13px; padding: 16px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-size: 18px; font-weight: 800; color: #046c4e; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: right; font-variant-numeric: tabular-nums; }
  th { background: #f1f5f9; }
  .tot { background: #ecfdf5; font-weight: 700; }
</style></head>
<body>
  <div class="head">
    <div class="brand">${esc(quoteBrandName)} — عرض سعر DTF (${esc(q.quoteNumber)})</div>
    <div>التاريخ: <strong>${esc(q.quoteDate)}</strong> | ساري حتى: <strong>${esc(q.validUntil)}</strong></div>
  </div>
  <p><strong>العميل:</strong> ${esc(q.customerName)}</p>
  <table>
    <thead><tr><th>#</th><th>البند</th><th>نوع الخدمة</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <table style="max-width:320px;margin-right:auto">
    <tr><td>الإجمالي قبل الضريبة</td><td>${fromMoneyInt(q.subtotalInt).toFixed(2)} ج.م</td></tr>
    <tr><td>ضريبة القيمة المضافة</td><td>${fromMoneyInt(q.vatInt).toFixed(2)} ج.م</td></tr>
    <tr class="tot"><td>الإجمالي المستحق</td><td>${fromMoneyInt(q.totalInt).toFixed(2)} ج.م</td></tr>
  </table>
</body></html>`
}

export async function exportDtfQuotationPdf(
  sqlite: Database.Database,
  quotationId: number,
  filePath: string
): Promise<void> {
  await renderPdf(renderDtfQuotationHtml(sqlite, quotationId), filePath, false)
}

export async function exportDtfReportToFile(
  sqlite: Database.Database,
  role: UserRole,
  kind: DtfReportKind,
  format: 'excel' | 'pdf' | 'word',
  filePath: string
): Promise<void> {
  const payload = getDtfReportData(sqlite, role, kind)
  if (format === 'word') {
    await writeFile(
      filePath,
      buildReportDocx({
        title: payload.title,
        columns: payload.columns.map((c) => ({ key: c.key, label: c.label })),
        rows: payload.rows
      })
    )
    return
  }
  if (format === 'excel') {
    const wb = new ExcelJS.Workbook()
    const sh = wb.addWorksheet(payload.title.slice(0, 30), { views: [{ rightToLeft: true }] })
    sh.addRow([payload.title])
    sh.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: 'FF046C4E' } }
    sh.addRow([])
    const hdr = sh.addRow(payload.columns.map((c) => c.label))
    hdr.eachCell((c) => {
      c.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
    })
    for (const r of payload.rows) sh.addRow(payload.columns.map((c) => r[c.key] ?? ''))
    sh.columns.forEach((c) => {
      c.width = 20
    })
    await wb.xlsx.writeFile(filePath)
    return
  }

  const ths = payload.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')
  const trs = payload.rows
    .map((r) => `<tr>${payload.columns.map((c) => `<td>${esc(String(r[c.key] ?? ''))}</td>`).join('')}</tr>`)
    .join('')
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>body{font-family:Cairo,Tahoma,Arial,sans-serif;font-size:12px;padding:16px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:6px;text-align:right}th{background:#f1f5f9}</style>
    </head><body><h2>${esc(payload.title)}</h2><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></body></html>`
  await renderPdf(html, filePath, true)
}
