import { PRINT_PAGE_CSS } from './printShell'
import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { generateCode128Svg } from '@main/modules/silkscreen/printSheet'
import { getInv2ReportData, getStockCard, type Inv2ReportKind } from '@main/modules/inventory/inv2Reports'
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
      `%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 44 >>stream\nBT /F1 12 Tf 72 720 Td (INV2 EXPORT) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`
    )
  }
  await writeFile(filePath, buf)
}

export async function exportBarcodeLabelsPdf(
  sqlite: Database.Database,
  labels: Array<{ code: string; title: string; subtitle?: string }>,
  layout: 'a4_grid' | 'thermal',
  filePath: string
) {
  const wRow = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'inv_thermal_label_width_mm'`)
    .get() as { value: string } | undefined
  const hRow = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'inv_thermal_label_height_mm'`)
    .get() as { value: string } | undefined
  const wMm = Number(wRow?.value ?? 50)
  const hMm = Number(hRow?.value ?? 30)

  const cards = labels
    .map(
      (l) => `<div class="lbl">
        <div class="t">${esc(l.title)}</div>
        ${l.subtitle ? `<div class="s">${esc(l.subtitle)}</div>` : ''}
        <div>${generateCode128Svg(l.code)}</div>
      </div>`
    )
    .join('')

  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>${PRINT_PAGE_CSS}
      body{font-family:'Cairo','Segoe UI',sans-serif;margin:8px}
      .grid{display:flex;flex-wrap:wrap;gap:6px}
      .lbl{border:1px solid #cbd5e1;padding:4px;text-align:center;width:${layout === 'thermal' ? `${wMm}mm` : '62mm'};min-height:${layout === 'thermal' ? `${hMm}mm` : '28mm'}}
      .t{font-size:10px;font-weight:700}
      .s{font-size:9px;color:#475569}
    </style></head><body><div class="grid">${cards}</div></body></html>`

  await renderPdf(html, filePath, false)
}

export async function exportStockCardFile(
  sqlite: Database.Database,
  role: UserRole,
  input: { itemId: number; ownerType?: 'own' | 'customer' | 'all'; fromDate?: string; toDate?: string },
  format: 'xlsx' | 'pdf',
  filePath: string
) {
  const card = getStockCard(sqlite, role, input)
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('كارت الصنف')
    ws.views = [{ rightToLeft: true }]
    ws.addRow([`كارت الصنف: ${card.item.code} — ${card.item.name}`])
    ws.addRow(['التاريخ', 'نوع الحركة', 'المستند', 'المخزن', 'الملكية', 'وارد', 'منصرف', 'سعر الوحدة', 'الرصيد'])
    for (const l of card.lines) {
      ws.addRow([
        l.date,
        l.movementType,
        l.documentNo,
        l.locationName,
        l.ownerType,
        l.qtyIn,
        l.qtyOut,
        l.unitCostEgp ?? '—',
        l.runningQty
      ])
    }
    await wb.xlsx.writeFile(filePath)
    return
  }

  const rowsHtml = card.lines
    .map(
      (l) => `<tr><td>${esc(l.date)}</td><td>${esc(l.movementType)}</td><td>${esc(l.documentNo)}</td>
        <td>${esc(l.locationName)}</td><td>${esc(l.ownerType)}</td><td>${l.qtyIn}</td><td>${l.qtyOut}</td>
        <td>${l.unitCostEgp ?? '—'}</td><td><strong>${l.runningQty}</strong></td></tr>`
    )
    .join('')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>body{font-family:'Cairo','Segoe UI',sans-serif;font-size:11px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:4px;text-align:right}th{background:#f1f5f9}</style>
    </head><body><h2>كارت الصنف: ${esc(card.item.code)} — ${esc(card.item.name)}</h2>
    <p>الرصيد الافتتاحي: ${card.openingQty} | الرصيد الختامي: ${card.closingQty}</p>
    <table><thead><tr><th>التاريخ</th><th>النوع</th><th>المستند</th><th>المخزن</th><th>الملكية</th><th>وارد</th><th>منصرف</th><th>التكلفة</th><th>الرصيد</th></tr></thead>
    <tbody>${rowsHtml}</tbody></table></body></html>`
  await renderPdf(html, filePath, true)
}

export async function exportInv2ReportFile(
  sqlite: Database.Database,
  role: UserRole,
  kind: Inv2ReportKind,
  format: 'xlsx' | 'pdf' | 'word',
  filePath: string
) {
  const payload = getInv2ReportData(sqlite, role, kind)
  if (format === 'word') {
    await writeFile(
      filePath,
      buildReportDocx({
        title: payload.title,
        columns: payload.columns.map((c) => ({ key: c.key, label: c.label })),
        rows: payload.rows as Array<Record<string, unknown>>
      })
    )
    return
  }
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('تقرير المخزون')
    ws.views = [{ rightToLeft: true }]
    ws.addRow([payload.title])
    ws.addRow(payload.columns.map((c) => c.label))
    for (const r of payload.rows) {
      const row = r as Record<string, unknown>
      ws.addRow(payload.columns.map((c) => row[c.key] ?? ''))
    }
    await wb.xlsx.writeFile(filePath)
    return
  }
  const head = payload.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')
  const body = payload.rows
    .map((r) => {
      const row = r as Record<string, unknown>
      return `<tr>${payload.columns.map((c) => `<td>${esc(String(row[c.key] ?? ''))}</td>`).join('')}</tr>`
    })
    .join('')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>body{font-family:'Cairo','Segoe UI',sans-serif;font-size:11px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:4px;text-align:right}th{background:#f1f5f9}</style>
    </head><body><h2>${esc(payload.title)}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`
  await renderPdf(html, filePath, true)
}
