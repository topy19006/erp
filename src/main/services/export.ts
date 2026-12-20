import { PRINT_PAGE_CSS } from './printShell'
import ExcelJS from 'exceljs'
import { writeFile } from 'fs/promises'
import type { ReportColumn, ReportResult } from '@shared/contracts'
import { formatMoney, formatQty } from '@shared/money'

const ARABIC_LABELS: Record<string, string> = {
  'reports.col.orderNumber': 'رقم الأمر',
  'reports.col.customer': 'العميل',
  'reports.col.department': 'القسم',
  'reports.col.status': 'الحالة',
  'reports.col.qty': 'الكمية',
  'reports.col.unitCostSingle': 'تكلفة الوحدة (ج.م)',
  'reports.col.marginPct': 'الهامش %',
  'reports.col.revenue': 'الإيراد (ج.م)',
  'reports.col.cost': 'التكلفة (ج.م)',
  'reports.col.profit': 'الربح (ج.م)',
  'reports.col.metric': 'المؤشر المالي',
  'reports.col.amount': 'القيمة (ج.م)',
  'reports.col.notes': 'ملاحظات',
  'reports.col.month': 'الشهر',
  'reports.col.date': 'التاريخ',
  'reports.col.ordersCount': 'عدد الأوامر',
  'reports.col.sku': 'كود الصنف',
  'reports.col.itemName': 'اسم الصنف',
  'reports.col.unit': 'الوحدة',
  'reports.col.consumedQty': 'الكمية المستهلكة',
  'reports.col.totalCost': 'إجمالي التكلفة (ج.م)',
  'reports.col.currentQty': 'الرصيد الحالي',
  'reports.col.unitCost': 'متوسط التكلفة (ج.م)',
  'reports.col.valuation': 'قيمة المخزون (ج.م)',
  'reports.col.invoiceNumber': 'رقم الفاتورة',
  'reports.col.total': 'الإجمالي (ج.م)',
  'reports.col.paid': 'المدفوع (ج.م)',
  'reports.col.remaining': 'المتبقي (ج.م)',
  'reports.col.dueDate': 'تاريخ الاستحقاق',
  'reports.col.worker': 'العامل',
  'reports.col.pieces': 'عدد القطع',
  'reports.col.hours': 'ساعات العمل',
  'reports.col.pieceRate': 'أجر القطعة (ج.م)',
  'reports.col.earned': 'المستحق (ج.م)'
}

function formatCellForExport(col: ReportColumn, value: unknown): string | number {
  if (value === null || value === undefined) return '—'
  if (col.type === 'money' && typeof value === 'number') return Number(formatMoney(value))
  if (col.type === 'percent' && typeof value === 'number') return `${formatMoney(value)}%`
  if (col.type === 'qty' && typeof value === 'number') return Number(formatQty(value))
  return String(value)
}

export async function exportReportToExcel(
  report: ReportResult,
  filePath: string,
  title: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = ''
  const sheet = workbook.addWorksheet('Report', {
    views: [{ rightToLeft: true }]
  })

  sheet.addRow([title])
  sheet.getRow(1).font = { name: 'Cairo', size: 14, bold: true }
  sheet.addRow([])

  const headers = report.columns.map((c) => ARABIC_LABELS[c.labelKey] ?? c.key)
  const headerRow = sheet.addRow(headers)
  headerRow.font = { name: 'Cairo', size: 11, bold: true }

  for (const row of report.rows) {
    sheet.addRow(report.columns.map((col) => formatCellForExport(col, row[col.key])))
  }

  if (report.totals) {
    sheet.addRow([])
    const totalLabelMap: Record<string, string> = {
      revenueInt: 'إجمالي الإيرادات',
      costInt: 'إجمالي التكاليف',
      profitInt: 'صافي الربح',
      marginPctInt: 'هامش الربح %',
      valuationInt: 'إجمالي التقييم',
      remainingInt: 'إجمالي المتبقي'
    }
    for (const [k, v] of Object.entries(report.totals)) {
      if (v === null || v === undefined) continue
      const formatted =
        k === 'marginPctInt' && typeof v === 'number'
          ? `${formatMoney(v)}%`
          : typeof v === 'number'
            ? Number(formatMoney(v))
            : String(v)
      const r = sheet.addRow([totalLabelMap[k] ?? k, formatted])
      r.font = { name: 'Cairo', size: 11, bold: true }
    }
  }

  sheet.columns.forEach((column) => {
    column.width = 20
  })

  await workbook.xlsx.writeFile(filePath)
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildReportPdfHtml(
  report: ReportResult,
  title: string,
  dateRange: string,
  brandName = ''
): string {
  const ths = report.columns
    .map((c) => `<th>${escapeHtml(ARABIC_LABELS[c.labelKey] ?? c.key)}</th>`)
    .join('')

  const trs = report.rows
    .map(
      (row) =>
        `<tr>${report.columns
          .map((c) => `<td>${escapeHtml(String(formatCellForExport(c, row[c.key])))}</td>`)
          .join('')}</tr>`
    )
    .join('')

  const totalHtml = report.totals
    ? `<div style="display:flex;gap:12px;margin-bottom:12px;flex-wrap:wrap">${Object.entries(report.totals)
        .filter(([, v]) => v !== null && v !== undefined)
        .map(([k, v]) => {
          const labels: Record<string, string> = {
            revenueInt: 'إجمالي الإيرادات',
            costInt: 'إجمالي التكاليف',
            profitInt: 'صافي الربح',
            marginPctInt: 'هامش الربح %',
            valuationInt: 'إجمالي التقييم',
            remainingInt: 'إجمالي المتبقي'
          }
          const valStr =
            k === 'marginPctInt' && typeof v === 'number'
              ? `${formatMoney(v)}%`
              : typeof v === 'number'
                ? `${formatMoney(v)} ج.م`
                : String(v)
          return `<div style="border:1px solid #cbd5e1;border-radius:6px;padding:6px 12px;background:#f8fafc"><div style="font-size:10px;color:#64748b">${labels[k] ?? k}</div><div style="font-weight:700;font-size:13px">${escapeHtml(valStr)}</div></div>`
        })
        .join('')}</div>`
    : ''

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <style>${PRINT_PAGE_CSS}
    @page { size: A4; margin: 14mm; }
    body {
      font-family: 'Cairo', 'Tahoma', 'Arial', sans-serif;
      color: #191c1e;
      font-size: 12px;
      direction: rtl;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #00288e;
      padding-bottom: 8px;
      margin-bottom: 14px;
    }
    .brand { font-size: 16px; font-weight: 700; color: #00288e; }
    .meta { font-size: 11px; color: #565e74; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th {
      background: #f2f4f6;
      color: #191c1e;
      font-weight: 700;
      padding: 6px 8px;
      border: 1px solid #c4c5d5;
      text-align: right;
    }
    td {
      padding: 6px 8px;
      border: 1px solid #e2e8f0;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    tr:nth-child(even) td { background: #f7f9fb; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">${escapeHtml(brandName)} — ${escapeHtml(title)}</div>
      <div class="meta">${escapeHtml(dateRange)}</div>
    </div>
    <div class="meta">${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
  </div>
  ${totalHtml}
  <table>
    <thead><tr>${ths}</tr></thead>
    <tbody>${trs}</tbody>
  </table>
</body>
</html>`
}

export async function exportReportToPdf(
  report: ReportResult,
  filePath: string,
  title: string,
  dateRange: string,
  brandName = ''
): Promise<void> {
  const { BrowserWindow } = await import('electron')
  const html = buildReportPdfHtml(report, title, dateRange, brandName)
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
      printBackground: true
    })
    await writeFile(filePath, pdfBuffer)
  } finally {
    win.destroy()
  }
}
