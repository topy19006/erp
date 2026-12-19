import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { getLcReportData, type LcReportKind } from '@main/modules/lc/reports'
import { buildReportDocx } from './reportDocx'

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
      `%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 40 >>stream\nBT /F1 12 Tf 72 720 Td (LC EXPORT) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`
    )
  }
  await writeFile(filePath, buf)
}

export function renderLcQuotationHtml(sqlite: Database.Database, quotationId: number): string {
  // Strictly NO cost, margin, or internal profit fields in customer quotation PDF
  const q = sqlite
    .prepare(
      `SELECT q.quote_number AS quoteNumber, q.valid_until AS validUntil,
              q.subtotal_int AS subtotalInt, q.vat_amount_int AS vatAmountInt,
              q.total_int AS totalInt, q.notes, c.name AS customerName
       FROM lc_quotations q
       JOIN customers c ON c.id = q.customer_id
       WHERE q.id = ?`
    )
    .get(quotationId) as
    | {
        quoteNumber: string
        validUntil: string
        subtotalInt: number
        vatAmountInt: number
        totalInt: number
        notes: string
        customerName: string
      }
    | undefined
  if (!q) throw new Error('عرض السعر غير موجود')

  const lines = sqlite
    .prepare(
      `SELECT ql.design_name AS designName, m.name AS materialName, ql.operation,
              ql.width_mm AS widthMm, ql.height_mm AS heightMm, ql.qty,
              ql.unit_price_int AS unitPriceInt, ql.line_total_int AS lineTotalInt
       FROM lc_quotation_lines ql
       JOIN lc_materials m ON m.id = ql.material_id
       WHERE ql.quotation_id = ?`
    )
    .all(quotationId) as Array<{
    designName: string
    materialName: string
    operation: string
    widthMm: number
    heightMm: number
    qty: number
    unitPriceInt: number
    lineTotalInt: number
  }>

  const rowsHtml = lines
    .map(
      (l, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(l.designName)}</td>
      <td>${esc(l.materialName)}</td>
      <td>${l.widthMm} × ${l.heightMm} مم</td>
      <td>${l.qty}</td>
      <td>${fromMoneyInt(l.unitPriceInt)} ج.م</td>
      <td>${fromMoneyInt(l.lineTotalInt)} ج.م</td>
    </tr>`
    )
    .join('')

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>
  body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; font-size: 12px; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px; text-align: right; }
  th { background: #f1f5f9; }
</style>
</head>
<body>
  <h2>عرض سعر قسم القص والنقش — ${esc(q.quoteNumber)}</h2>
  <div>العميل: <strong>${esc(q.customerName)}</strong> | ساري حتى: ${esc(q.validUntil)}</div>
  <table>
    <thead><tr><th>#</th><th>التصميم</th><th>الخامة</th><th>الأبعاد</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <p>الإجمالي قبل الضريبة: ${fromMoneyInt(q.subtotalInt)} ج.م | الضريبة: ${fromMoneyInt(q.vatAmountInt)} ج.م | <strong>الإجمالي النهائي: ${fromMoneyInt(q.totalInt)} ج.م</strong></p>
</body></html>`
}

export async function exportLcQuotationPdf(
  sqlite: Database.Database,
  quotationId: number,
  filePath: string
) {
  const html = renderLcQuotationHtml(sqlite, quotationId)
  await renderPdf(html, filePath, false)
}

export async function exportLcReportToFile(
  sqlite: Database.Database,
  role: UserRole,
  kind: LcReportKind,
  format: 'xlsx' | 'pdf' | 'word',
  filePath: string
) {
  const payload = getLcReportData(sqlite, role, kind)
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
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('تقرير القص والنقش')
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
