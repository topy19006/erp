import ExcelJS from 'exceljs'
import { writeFile } from 'fs/promises'
import type {
  CustodyReconciliationRowDto,
  StockBalanceRowDto
} from '@shared/contracts'
import { formatMoney, formatQty } from '@shared/money'
import { MISSING_COMPANY_NAME } from './printShell'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function renderHtmlToPdf(html: string, filePath: string, landscape = true): Promise<void> {
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape,
      printBackground: true
    })
    await writeFile(filePath, pdfBuffer)
  } finally {
    win.destroy()
  }
}

export async function exportStockBalancesToExcel(
  rows: StockBalanceRowDto[],
  title: string,
  filePath: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = ''
  const sheet = workbook.addWorksheet('المخزون', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 3 }]
  })

  sheet.addRow([title])
  sheet.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: 'FF046C4E' } }
  sheet.addRow(['ملاحظة: التقييم المالي يشمل ملكية المصنع فقط ويستثني أمانات العملاء'])
  sheet.getRow(2).font = { name: 'Cairo', size: 10, italic: true }

  const headerRow = sheet.addRow([
    'الكود',
    'الصنف',
    'المخزن',
    'الملكية',
    'العميل',
    'الكمية',
    'الوحدة',
    'متوسط التكلفة (ج.م)',
    'القيمة (ج.م)'
  ])
  headerRow.eachCell((c) => {
    c.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
  })

  for (const r of rows) {
    sheet.addRow([
      r.sku,
      r.itemName,
      r.locationName,
      r.ownerType === 'own' ? 'ملك المصنع' : 'أمانة عميل',
      r.ownerCustomerName ?? '—',
      Number(formatQty(r.qtyInt)),
      r.unit,
      r.ownerType === 'own' ? (r.avgCostInt === null ? 'مخفي' : Number(formatMoney(r.avgCostInt))) : '—',
      r.ownerType === 'own' ? (r.valueInt === null ? 'مخفي' : Number(formatMoney(r.valueInt))) : '—'
    ])
  }

  sheet.columns.forEach((c) => {
    c.width = 18
  })
  await workbook.xlsx.writeFile(filePath)
}

export async function exportStockBalancesToPdf(
  rows: StockBalanceRowDto[],
  title: string,
  filePath: string
): Promise<void> {
  const trs = rows
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.sku)}</td>
        <td>${escapeHtml(r.itemName)}</td>
        <td>${escapeHtml(r.locationName)}</td>
        <td>${r.ownerType === 'own' ? 'ملك المصنع' : `أمانة: ${escapeHtml(r.ownerCustomerName ?? '')}`}</td>
        <td>${escapeHtml(formatQty(r.qtyInt))} ${escapeHtml(r.unit)}</td>
        <td>${r.ownerType === 'own' ? (r.avgCostInt === null ? 'مخفي' : escapeHtml(formatMoney(r.avgCostInt))) : '—'}</td>
        <td>${r.ownerType === 'own' ? (r.valueInt === null ? 'مخفي' : escapeHtml(formatMoney(r.valueInt))) : '—'}</td>
      </tr>`
    )
    .join('')

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8" />
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 11px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 10px; }
  .brand { font-size: 16px; font-weight: 700; color: #046c4e; }
  .note { font-size: 10px; color: #475569; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #046c4e; color: #fff; padding: 6px; border: 1px solid #cbd5e1; text-align: right; }
  td { padding: 5px 6px; border: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #f8fafc; }
</style></head>
<body>
  <div class="head">
    <div class="brand">${escapeHtml(MISSING_COMPANY_NAME)} — ${escapeHtml(title)}</div>
    <div>${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
  </div>
  <div class="note">ملاحظة: التقييم المالي يشمل ملكية المصنع فقط ويستثني أمانات العملاء.</div>
  <table>
    <thead><tr><th>الكود</th><th>الصنف</th><th>المخزن</th><th>الملكية</th><th>الكمية</th><th>متوسط التكلفة</th><th>القيمة (ج.م)</th></tr></thead>
    <tbody>${trs}</tbody>
  </table>
</body></html>`

  await renderHtmlToPdf(html, filePath, true)
}

export async function exportCustodyReconciliationToExcel(
  rows: CustodyReconciliationRowDto[],
  filePath: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = ''
  const sheet = workbook.addWorksheet('تسوية عهدة العملاء', {
    views: [{ rightToLeft: true }]
  })

  sheet.addRow(['تقرير تسوية أمانات العملاء (المستلم = المستخدم + المرتجع + الهالك + المتبقي)'])
  sheet.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: 'FF046C4E' } }
  sheet.addRow([])

  const headerRow = sheet.addRow([
    'العميل',
    'الكود',
    'الصنف',
    'الوحدة',
    'المستلم',
    'المستخدم في التشغيل',
    'المرتجع للعميل',
    'الهالك',
    'المتبقي بالمخزن',
    'الفرق',
    'الحالة'
  ])
  headerRow.eachCell((c) => {
    c.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
  })

  for (const r of rows) {
    sheet.addRow([
      r.customerName,
      r.sku,
      r.itemName,
      r.unit,
      Number(formatQty(r.receivedInt)),
      Number(formatQty(r.usedInt)),
      Number(formatQty(r.returnedInt)),
      Number(formatQty(r.wasteInt)),
      Number(formatQty(r.remainingInt)),
      Number(formatQty(r.diffInt)),
      r.flagged ? 'يوجد فرق يتجاوز السماح' : 'مطابق'
    ])
  }

  sheet.columns.forEach((c) => {
    c.width = 17
  })
  await workbook.xlsx.writeFile(filePath)
}

export async function exportCustodyReconciliationToPdf(
  rows: CustodyReconciliationRowDto[],
  filePath: string
): Promise<void> {
  const trs = rows
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.customerName)}</td>
        <td>${escapeHtml(r.itemName)}</td>
        <td>${escapeHtml(formatQty(r.receivedInt))} ${escapeHtml(r.unit)}</td>
        <td>${escapeHtml(formatQty(r.usedInt))}</td>
        <td>${escapeHtml(formatQty(r.returnedInt))}</td>
        <td>${escapeHtml(formatQty(r.wasteInt))}</td>
        <td>${escapeHtml(formatQty(r.remainingInt))}</td>
        <td>${escapeHtml(formatQty(r.diffInt))}</td>
        <td>${r.flagged ? '⚠️ فرق' : '✅ مطابق'}</td>
      </tr>`
    )
    .join('')

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8" />
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 11px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 12px; }
  .brand { font-size: 16px; font-weight: 700; color: #046c4e; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #046c4e; color: #fff; padding: 6px; border: 1px solid #cbd5e1; text-align: right; }
  td { padding: 5px 6px; border: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #f8fafc; }
</style></head>
<body>
  <div class="head">
    <div class="brand">${escapeHtml(MISSING_COMPANY_NAME)} — تسوية عهدة العملاء</div>
    <div>${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
  </div>
  <table>
    <thead><tr><th>العميل</th><th>الصنف</th><th>المستلم</th><th>المستخدم</th><th>المرتجع</th><th>الهالك</th><th>المتبقي</th><th>الفرق</th><th>الحالة</th></tr></thead>
    <tbody>${trs}</tbody>
  </table>
</body></html>`

  await renderHtmlToPdf(html, filePath, true)
}
