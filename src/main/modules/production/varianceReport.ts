import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { canViewCostAndProfit } from '@shared/constants'
import { formatMoneyDisplay, fromMoneyInt } from '@shared/money'
import type { MaterialIssueDto, OrderVarianceDto, TimeSummaryDto } from '@shared/productionFloorContracts'
import { canonicalFloorStatus, formatVariancePctInt } from '@shared/productionWorkflow'
import { getMaterialSummary, listMaterialIssues } from './materials'
import { getTimeSummary, listTimeTickets } from './timeTickets'
import { computeOrderVariance } from './variance'
import { MISSING_COMPANY_NAME } from '@main/services/printShell'

/**
 * تقرير PDF لمقارنة التكلفة الفعلية بالمقدّرة لأمر تشغيل.
 *
 * التقرير بيطلع لمحمد في إيده، فبيتعرض بالعربي RTL على ورقة A4:
 * بيانات الأمر، مقارنة البنود (مواد/عمالة/غيرها) بالفرق والنسبة،
 * أذون الصرف، تذاكر الوقت، والزمن الفعلي مقابل المقدّر — مع خانات توقيع.
 */

export interface VarianceReportBranding {
  companyName: string
  companyPhone: string
  companyAddress: string
  logoDataUrl: string
  footerNote: string
}

export interface VarianceReportData {
  order: {
    orderNumber: string
    customerName: string
    departmentLabel: string
    status: string
    qty: number
    startDate: string
    dueDate: string
  }
  variance: OrderVarianceDto
  material: { estimatedInt: number | null; issuedInt: number | null; issuedPctInt: number }
  time: TimeSummaryDto
  issues: MaterialIssueDto[]
  tickets: Array<{
    workerName: string
    stage: string
    workDate: string
    minutes: number
    pieces: number
    laborCostInt: number | null
  }>
  branding: VarianceReportBranding
  generatedAt: string
}

const DEPARTMENT_LABELS: Record<string, string> = {
  silk_screen: 'سلك سكرين حرير',
  dtf: 'طباعة DTF',
  sewing_own: 'خياطة (إنتاج خاص)',
  sewing_cmt: 'خياطة (CMT)',
  lc: 'قسم القص والنقش'
}

const CATEGORY_LABELS: Record<string, string> = {
  materials: 'مواد',
  labor: 'عمالة',
  other: 'بنود أخرى'
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  approved: 'معتمد',
  on_machine: 'على الماكينة',
  finishing: 'تشطيب',
  delivered: 'مسلَّم',
  cancelled: 'ملغي'
}

const ISSUE_STATUS_LABELS: Record<string, string> = {
  draft: 'معلّق',
  posted: 'مُرحّل',
  cancelled: 'ملغي'
}

/** تهريب النصوص اللي جاية من قاعدة البيانات قبل ما تتحط في HTML. */
export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function money(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : formatMoneyDisplay(value)
}

/** نسبة فرق (بإشارة) — نفس دالة الشاشة. */
function pct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : formatVariancePctInt(value)
}

/** نسبة عادية (نسبة الصرف) — من غير إشارة، مش فرق. */
function plainPct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${(value / 100).toFixed(1)}%`
}

export function buildVarianceReportHtml(data: VarianceReportData): string {
  const { order, variance, branding } = data
  const departmentLabel = DEPARTMENT_LABELS[order.departmentLabel] ?? order.departmentLabel
  const statusLabel = STATUS_LABELS[canonicalFloorStatus(order.status)] ?? order.status

  const varianceRows = variance.lines
    .map((line) => {
      const color = line.over ? '#b3261e' : '#0f7b3f'
      return `<tr>
        <td>${escapeHtml(CATEGORY_LABELS[line.category] ?? line.category)}</td>
        <td class="num">${money(line.estimatedInt)}</td>
        <td class="num">${money(line.actualInt)}</td>
        <td class="num" style="color:${color}">${money(line.varianceInt)}</td>
        <td class="num" style="color:${color}">${pct(line.variancePctInt)}</td>
      </tr>`
    })
    .join('')

  const totalColor = variance.overBudget ? '#b3261e' : '#0f7b3f'
  const issueRows =
    data.issues.length === 0
      ? '<tr><td colspan="5" class="empty">مفيش أذون صرف على الأمر</td></tr>'
      : data.issues
          .map(
            (issue) => `<tr>
        <td class="num">${escapeHtml(issue.issueNumber)}</td>
        <td class="num">${escapeHtml(issue.issueDate)}</td>
        <td>${escapeHtml(ISSUE_STATUS_LABELS[issue.status] ?? issue.status)}</td>
        <td class="num">${issue.lines.length}</td>
        <td class="num">${money(issue.totalActualInt)}</td>
      </tr>`
          )
          .join('')

  const ticketRows =
    data.tickets.length === 0
      ? '<tr><td colspan="6" class="empty">مفيش تذاكر وقت على الأمر</td></tr>'
      : data.tickets
          .map(
            (ticket) => `<tr>
        <td>${escapeHtml(ticket.workerName)}</td>
        <td>${escapeHtml(ticket.stage || '—')}</td>
        <td class="num">${escapeHtml(ticket.workDate)}</td>
        <td class="num">${ticket.minutes}</td>
        <td class="num">${ticket.pieces}</td>
        <td class="num">${money(ticket.laborCostInt)}</td>
      </tr>`
          )
          .join('')

  const logo = branding.logoDataUrl
    ? `<img src="${branding.logoDataUrl}" alt="" style="height:46px;object-fit:contain" />`
    : ''

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Cairo', 'Tahoma', sans-serif; color: #191c1e; direction: rtl; font-size: 12px; margin: 0; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #00288e; padding-bottom: 10px; margin-bottom: 14px; }
    .company { font-size: 15px; font-weight: 700; color: #00288e; }
    .muted { color: #565e74; font-size: 11px; }
    .title { font-size: 18px; font-weight: 700; color: #00288e; text-align: left; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: right; vertical-align: middle; }
    th { background: #f1f5f9; font-weight: 600; }
    .num { direction: ltr; text-align: left; font-variant-numeric: tabular-nums; }
    .empty { text-align: center; color: #6b7280; }
    .kv th { width: 16%; background: #f8fafc; }
    .totals td { font-weight: 700; background: #f8fafc; }
    .section-title { margin: 16px 0 4px; font-size: 13px; font-weight: 700; color: #00288e; }
    .note { margin-top: 10px; padding: 8px 10px; border: 1px dashed #94a3b8; border-radius: 6px; color: #475569; font-size: 11px; }
    .signs { margin-top: 22px; display: flex; gap: 14px; }
    .sign { flex: 1; border: 1px dashed #94a3b8; border-radius: 6px; height: 64px; padding: 8px; font-weight: 700; color: #475569; font-size: 11px; }
    .foot { margin-top: 16px; border-top: 1px solid #cbd5e1; padding-top: 6px; font-size: 10.5px; color: #565e74; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="company">${escapeHtml(branding.companyName || MISSING_COMPANY_NAME)}</div>
      <div class="muted">${escapeHtml(branding.companyAddress)} ${branding.companyPhone ? `· ${escapeHtml(branding.companyPhone)}` : ''}</div>
    </div>
    <div style="text-align:left">
      <div class="title">تقرير التكلفة الفعلية مقابل المقدّرة</div>
      <div class="muted">أمر تشغيل ${escapeHtml(order.orderNumber)}</div>
    </div>
    <div>${logo}</div>
  </div>

  <table class="kv">
    <tr>
      <th>العميل</th><td>${escapeHtml(order.customerName)}</td>
      <th>القسم</th><td>${escapeHtml(departmentLabel)}</td>
    </tr>
    <tr>
      <th>الكمية</th><td class="num">${order.qty}</td>
      <th>الحالة</th><td>${escapeHtml(statusLabel)}</td>
    </tr>
    <tr>
      <th>تاريخ البدء</th><td class="num">${escapeHtml(order.startDate)}</td>
      <th>تاريخ التسليم</th><td class="num">${escapeHtml(order.dueDate)}</td>
    </tr>
    <tr>
      <th>حالة الإغلاق</th><td>${variance.closedAt ? 'مقفول' : 'مفتوح'}</td>
      <th>تاريخ التقرير</th><td class="num">${escapeHtml(data.generatedAt.slice(0, 10))}</td>
    </tr>
  </table>

  <div class="section-title">الفعلي مقابل المقدّر (بالجنيه)</div>
  <table>
    <thead>
      <tr><th>البند</th><th>المقدّر</th><th>الفعلي</th><th>الفرق</th><th>النسبة</th></tr>
    </thead>
    <tbody>
      ${varianceRows}
      <tr class="totals">
        <td>الإجمالي</td>
        <td class="num">${money(variance.estimatedInt)}</td>
        <td class="num">${money(variance.actualInt)}</td>
        <td class="num" style="color:${totalColor}">${money(variance.varianceInt)}</td>
        <td class="num" style="color:${totalColor}">${pct(variance.variancePctInt)}</td>
      </tr>
    </tbody>
  </table>

  <table class="kv">
    <tr>
      <th>المواد المقدّرة</th><td class="num">${money(data.material.estimatedInt)}</td>
      <th>المواد المصروفة</th><td class="num">${money(data.material.issuedInt)}</td>
    </tr>
    <tr>
      <th>نسبة الصرف</th><td class="num">${plainPct(data.material.issuedPctInt)}</td>
      <th>تكلفة العمالة الفعلية</th><td class="num">${money(data.time.actualLaborCostInt)}</td>
    </tr>
    <tr>
      <th>الزمن المقدّر (دقيقة)</th><td class="num">${data.time.estimatedMinutes > 0 ? data.time.estimatedMinutes : '—'}</td>
      <th>الزمن الفعلي (دقيقة)</th><td class="num">${data.time.actualMinutes}</td>
    </tr>
  </table>

  <div class="section-title">أذون صرف المواد</div>
  <table>
    <thead><tr><th>الإذن</th><th>التاريخ</th><th>الحالة</th><th>عدد البنود</th><th>التكلفة الفعلية</th></tr></thead>
    <tbody>${issueRows}</tbody>
  </table>

  <div class="section-title">تذاكر وقت العمالة</div>
  <table>
    <thead><tr><th>العامل</th><th>المرحلة</th><th>التاريخ</th><th>الدقائق</th><th>القطع</th><th>تكلفة العمالة</th></tr></thead>
    <tbody>${ticketRows}</tbody>
  </table>

  <div class="note">
    ${variance.overBudget
      ? 'الأمر تجاوز التكلفة المقدّرة — راجع البنود اللي فوق قبل التسعير النهائي.'
      : 'التكلفة الفعلية في حدود المقدّر أو أقل — مفيش تجاوز مسجّل.'}
  </div>

  <div class="signs">
    <div class="sign">مدير الإنتاج</div>
    <div class="sign">المحاسب</div>
    <div class="sign">المدير العام</div>
  </div>

  <div class="foot">
    <span>${escapeHtml(branding.footerNote)}</span>
    <span class="num">${escapeHtml(data.generatedAt.slice(0, 16).replace('T', ' '))}</span>
  </div>
</body>
</html>`
}

/** يجمع بيانات التقرير من قاعدة البيانات (بدون أي كتابة). */
export function collectVarianceReportData(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): VarianceReportData {
  const order = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, c.name AS customerName, po.department,
              po.status, po.qty, po.start_date AS startDate, po.due_date AS dueDate
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ? AND po.deleted_at IS NULL`
    )
    .get(orderId) as
    | {
        orderNumber: string
        customerName: string
        department: string
        status: string
        qty: number
        startDate: string
        dueDate: string
      }
    | undefined
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const showCost = canViewCostAndProfit(role)
  const branding = readBranding(sqlite)
  const material = getMaterialSummary(sqlite, role, orderId)
  const time = getTimeSummary(sqlite, role, orderId)

  return {
    order: {
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      departmentLabel: order.department,
      status: order.status,
      qty: order.qty,
      startDate: order.startDate,
      dueDate: order.dueDate
    },
    variance: computeOrderVariance(sqlite, role, orderId),
    material: showCost
      ? { estimatedInt: material.estimatedInt, issuedInt: material.issuedInt, issuedPctInt: material.issuedPctInt }
      : { estimatedInt: null, issuedInt: null, issuedPctInt: material.issuedPctInt },
    time,
    issues: listMaterialIssues(sqlite, role, orderId),
    tickets: listTimeTickets(sqlite, role, orderId).map((ticket) => ({
      workerName: ticket.workerName,
      stage: ticket.stage,
      workDate: ticket.workDate,
      minutes: ticket.minutes,
      pieces: ticket.pieces,
      laborCostInt: ticket.laborCostInt
    })),
    branding,
    generatedAt: new Date().toISOString()
  }
}

function readBranding(sqlite: Database.Database): VarianceReportBranding {
  const rows = sqlite
    .prepare(
      `SELECT key, value FROM app_settings
       WHERE key IN ('company_name', 'company_address', 'company_phone', 'company_logo_data_url', 'print_footer_note')`
    )
    .all() as Array<{ key: string; value: string }>
  const map = new Map(rows.map((row) => [row.key, row.value]))
  return {
    companyName: map.get('company_name') ?? '',
    companyAddress: map.get('company_address') ?? '',
    companyPhone: map.get('company_phone') ?? '',
    logoDataUrl: map.get('company_logo_data_url') ?? '',
    footerNote: map.get('print_footer_note') ?? ''
  }
}

export async function printOrderVariancePdf(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number,
  filePath: string
): Promise<void> {
  const html = buildVarianceReportHtml(collectVarianceReportData(sqlite, role, orderId))
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}

/** صفوف ورقة Excel لجدول الفعلي مقابل المقدّر (نقية عشان تتختبر). */
export function buildVarianceWorkbookRows(data: VarianceReportData): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = []
  rows.push(['تقرير التكلفة الفعلية مقابل المقدّرة'])
  rows.push(['أمر التشغيل', data.order.orderNumber])
  rows.push(['العميل', data.order.customerName])
  rows.push(['القسم', DEPARTMENT_LABELS[data.order.departmentLabel] ?? data.order.departmentLabel])
  rows.push(['الكمية', data.order.qty])
  rows.push(['الحالة', STATUS_LABELS[canonicalFloorStatus(data.order.status)] ?? data.order.status])
  rows.push(['تاريخ البدء', data.order.startDate])
  rows.push(['تاريخ التسليم', data.order.dueDate])
  rows.push(['حالة الإغلاق', data.variance.closedAt ? 'مقفول' : 'مفتوح'])
  rows.push(['تاريخ التقرير', data.generatedAt.slice(0, 10)])
  rows.push([])
  rows.push(['البند', 'المقدّر (ج.م)', 'الفعلي (ج.م)', 'الفرق (ج.م)', 'النسبة %'])
  for (const line of data.variance.lines) {
    rows.push([
      CATEGORY_LABELS[line.category] ?? line.category,
      Number(fromMoneyInt(line.estimatedInt).toFixed(2)),
      Number(fromMoneyInt(line.actualInt).toFixed(2)),
      Number(fromMoneyInt(line.varianceInt).toFixed(2)),
      Number((line.variancePctInt / 100).toFixed(2))
    ])
  }
  rows.push([
    'الإجمالي',
    data.variance.estimatedInt === null ? '—' : Number(fromMoneyInt(data.variance.estimatedInt).toFixed(2)),
    data.variance.actualInt === null ? '—' : Number(fromMoneyInt(data.variance.actualInt).toFixed(2)),
    data.variance.varianceInt === null ? '—' : Number(fromMoneyInt(data.variance.varianceInt).toFixed(2)),
    data.variance.variancePctInt === null ? '—' : Number((data.variance.variancePctInt / 100).toFixed(2))
  ])
  rows.push([])
  rows.push(['المواد المقدّرة (ج.م)', data.material.estimatedInt === null ? '—' : Number(fromMoneyInt(data.material.estimatedInt).toFixed(2))])
  rows.push(['المواد المصروفة (ج.م)', data.material.issuedInt === null ? '—' : Number(fromMoneyInt(data.material.issuedInt).toFixed(2))])
  rows.push(['نسبة الصرف %', Number((data.material.issuedPctInt / 100).toFixed(2))])
  rows.push(['تكلفة العمالة الفعلية (ج.م)', data.time.actualLaborCostInt === null ? '—' : Number(fromMoneyInt(data.time.actualLaborCostInt).toFixed(2))])
  rows.push(['الزمن المقدّر (دقيقة)', data.time.estimatedMinutes])
  rows.push(['الزمن الفعلي (دقيقة)', data.time.actualMinutes])
  rows.push([])
  rows.push(['أذون صرف المواد'])
  rows.push(['الإذن', 'التاريخ', 'الحالة', 'عدد البنود', 'التكلفة الفعلية (ج.م)'])
  for (const issue of data.issues) {
    rows.push([
      issue.issueNumber,
      issue.issueDate,
      ISSUE_STATUS_LABELS[issue.status] ?? issue.status,
      issue.lines.length,
      issue.totalActualInt === null ? '—' : Number(fromMoneyInt(issue.totalActualInt).toFixed(2))
    ])
  }
  rows.push([])
  rows.push(['تذاكر وقت العمالة'])
  rows.push(['العامل', 'المرحلة', 'التاريخ', 'الدقائق', 'القطع', 'تكلفة العمالة (ج.م)'])
  for (const ticket of data.tickets) {
    rows.push([
      ticket.workerName,
      ticket.stage,
      ticket.workDate,
      ticket.minutes,
      ticket.pieces,
      ticket.laborCostInt === null ? '—' : Number(fromMoneyInt(ticket.laborCostInt).toFixed(2))
    ])
  }
  return rows
}

/** تصدير نفس جدول المقارنة لملف Excel بترتيب RTL. */
export async function exportOrderVarianceXlsx(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number,
  filePath: string
): Promise<void> {
  const ExcelJS = (await import('exceljs')).default
  const data = collectVarianceReportData(sqlite, role, orderId)
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('الفعلي مقابل المقدّر', { views: [{ rightToLeft: true }] })
  for (const row of buildVarianceWorkbookRows(data)) {
    sheet.addRow(row)
  }
  sheet.getRow(1).font = { bold: true, size: 14 }
  sheet.columns.forEach((column) => {
    column.width = 24
  })
  await workbook.xlsx.writeFile(filePath)
}
