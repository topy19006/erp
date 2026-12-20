import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import { fromMoneyInt, formatMoneyDisplay } from '@shared/money'
import type { SmartAlertDto } from '@shared/contracts'
import { getSmartAlerts } from '@main/services/alerts'
import { getCompanyBranding } from '@main/modules/system/service'
import { printTable, printText, renderPrintShell } from '@main/services/printShell'

/**
 * الموجز اليومي (حل 25).
 *
 * صفحة واحدة جاهزة للإرسال على واتساب أو طباعة: أوامر النهاردة، المحصّل
 * النهاردة، المتأخرات، والتنبيهات. كل الأرقام من الجداول الفعلية — مفيش رقم
 * محسوب من الكود، ومفيش دمج بين مصادر تحصيل مختلفة في رقم واحد مضلّل:
 * كل مصدر بيتعرض في سطره، والإجمالي بيظهر كمجموع السطور المعروضة.
 */

export interface DailyBriefOrderLine {
  orderNumber: string
  customerName: string
  department: string
  status: string
  qty: number
  dueDate: string
  daysLate: number
}

export interface DailyBriefCollectionLine {
  source: string
  count: number
  amountEgp: number
}

export interface DailyBriefOverdueInvoiceLine {
  invoiceNumber: string
  customerName: string
  dueDate: string
  remainingEgp: number
  daysLate: number
}

export interface DailyBrief {
  date: string
  ordersDueToday: DailyBriefOrderLine[]
  ordersInProgress: number
  collections: DailyBriefCollectionLine[]
  collectedTotalEgp: number
  overdueOrders: DailyBriefOrderLine[]
  overdueInvoices: DailyBriefOverdueInvoiceLine[]
  totalReceivablesEgp: number
  alerts: SmartAlertDto[]
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function daysBetween(fromDate: string, toDate: string): number {
  const a = new Date(`${fromDate}T00:00:00Z`).getTime()
  const b = new Date(`${toDate}T00:00:00Z`).getTime()
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.max(0, Math.round((b - a) / 86400000))
}

function sumPayments(
  sqlite: Database.Database,
  sql: string,
  args: unknown[]
): { count: number; amountInt: number } {
  try {
    return sqlite.prepare(sql).get(...args) as { count: number; amountInt: number }
  } catch {
    // جدول مش موجود في قاعدة قديمة: بنسجل صفر بدل ما الموجز يفشل كله.
    return { count: 0, amountInt: 0 }
  }
}

export function getDailyBrief(sqlite: Database.Database, options: { date?: string } = {}): DailyBrief {
  const date = options.date ?? isoDate(new Date())

  const orderRows = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, c.name AS customerName, po.department, po.status,
              po.qty, po.due_date AS dueDate
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL
         AND po.status NOT IN ('delivered', 'cancelled')
         AND po.due_date = ?
       ORDER BY po.id DESC`
    )
    .all(date) as Array<{
    orderNumber: string
    customerName: string
    department: string
    status: string
    qty: number
    dueDate: string
  }>

  const overdueOrderRows = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, c.name AS customerName, po.department, po.status,
              po.qty, po.due_date AS dueDate
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL
         AND po.status NOT IN ('delivered', 'cancelled')
         AND po.due_date < ?
       ORDER BY po.due_date ASC`
    )
    .all(date) as typeof orderRows

  const inProgressRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM production_orders
       WHERE deleted_at IS NULL AND status = 'in_progress'`
    )
    .get() as { cnt: number }

  const invoicePayments = sumPayments(
    sqlite,
    `SELECT COUNT(*) AS count, COALESCE(SUM(amount_int), 0) AS amountInt
     FROM invoice_payments WHERE substr(paid_at, 1, 10) = ?`,
    [date]
  )
  const silkPayments = sumPayments(
    sqlite,
    `SELECT COUNT(*) AS count, COALESCE(SUM(amount_int), 0) AS amountInt
     FROM silk_order_payments WHERE payment_date = ?`,
    [date]
  )
  const receiptVouchers = sumPayments(
    sqlite,
    `SELECT COUNT(*) AS count, COALESCE(SUM(amount_int), 0) AS amountInt
     FROM acc_vouchers WHERE voucher_type = 'receipt' AND voucher_date = ?`,
    [date]
  )

  const collections: DailyBriefCollectionLine[] = [
    {
      source: 'تحصيل فواتير',
      count: invoicePayments.count,
      amountEgp: fromMoneyInt(invoicePayments.amountInt).toNumber()
    },
    {
      source: 'تحصيل أوامر السلك سكرين',
      count: silkPayments.count,
      amountEgp: fromMoneyInt(silkPayments.amountInt).toNumber()
    },
    {
      source: 'سندات قبض',
      count: receiptVouchers.count,
      amountEgp: fromMoneyInt(receiptVouchers.amountInt).toNumber()
    }
  ]
  const collectedTotalEgp = Number(
    collections.reduce((s, c) => s + c.amountEgp, 0).toFixed(2)
  )

  const overdueInvoiceRows = sqlite
    .prepare(
      `SELECT i.invoice_number AS invoiceNumber, c.name AS customerName, i.due_date AS dueDate,
              (i.total_amount_int - i.paid_amount_int) AS remainingInt
       FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       WHERE i.status = 'issued' AND i.total_amount_int > i.paid_amount_int AND i.due_date < ?
       ORDER BY i.due_date ASC`
    )
    .all(date) as Array<{
    invoiceNumber: string
    customerName: string
    dueDate: string
    remainingInt: number
  }>

  const receivablesRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(total_amount_int - paid_amount_int), 0) AS totalInt
       FROM invoices WHERE status = 'issued' AND total_amount_int > paid_amount_int`
    )
    .get() as { totalInt: number }

  const toLine = (row: {
    orderNumber: string
    customerName: string
    department: string
    status: string
    qty: number
    dueDate: string
  }): DailyBriefOrderLine => ({
    orderNumber: row.orderNumber,
    customerName: row.customerName,
    department: row.department,
    status: row.status,
    qty: row.qty,
    dueDate: row.dueDate,
    daysLate: daysBetween(row.dueDate, date)
  })

  return {
    date,
    ordersDueToday: orderRows.map(toLine),
    ordersInProgress: inProgressRow.cnt,
    collections,
    collectedTotalEgp,
    overdueOrders: overdueOrderRows.map(toLine),
    overdueInvoices: overdueInvoiceRows.map((row) => ({
      invoiceNumber: row.invoiceNumber,
      customerName: row.customerName,
      dueDate: row.dueDate,
      remainingEgp: fromMoneyInt(row.remainingInt).toNumber(),
      daysLate: daysBetween(row.dueDate, date)
    })),
    totalReceivablesEgp: fromMoneyInt(receivablesRow.totalInt).toNumber(),
    alerts: getSmartAlerts(sqlite)
  }
}

const STATUS_LABELS: Record<string, string> = {
  new: 'جديد',
  in_progress: 'تحت التنفيذ',
  completed: 'منتهي',
  delivered: 'مسلّم',
  cancelled: 'ملغي'
}

const DEPARTMENT_LABELS: Record<string, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'DTF',
  lc: 'قص ليزر',
  sewing_own: 'خياطة',
  sewing_cmt: 'خياطة (تشغيل للغير)'
}

/** يبني صفحة الموجز كاملة كـHTML جاهز للطباعة أو للتصوير. */
export function renderDailyBriefHtml(sqlite: Database.Database, brief: DailyBrief): string {
  const branding = getCompanyBranding(sqlite)
  const company = {
    name: branding.companyName || 'علام للملابس والطباعة',
    address: branding.companyAddress,
    phone: branding.companyPhone,
    footerNote: branding.printFooterNote,
    logoDataUrl: branding.logoDataUrl
  }

  const kpiCards = `
    <div class="brief-kpis">
      <div class="brief-kpi"><span>أوامر مستحقة النهاردة</span><strong>${printText(brief.ordersDueToday.length)}</strong></div>
      <div class="brief-kpi"><span>أوامر تحت التنفيذ</span><strong>${printText(brief.ordersInProgress)}</strong></div>
      <div class="brief-kpi"><span>محصّل النهاردة (ج.م)</span><strong>${printText(formatMoneyDisplay(Math.round(brief.collectedTotalEgp * 10000), 2))}</strong></div>
      <div class="brief-kpi"><span>أوامر متأخرة</span><strong>${printText(brief.overdueOrders.length)}</strong></div>
      <div class="brief-kpi"><span>مديونية العملاء (ج.م)</span><strong>${printText(formatMoneyDisplay(Math.round(brief.totalReceivablesEgp * 10000), 2))}</strong></div>
    </div>`

  const ordersTable =
    brief.ordersDueToday.length > 0
      ? printTable([
          ['الأمر', 'العميل', 'القسم', 'الحالة', 'الكمية'],
          ...brief.ordersDueToday.map((o) => [
            o.orderNumber,
            o.customerName,
            DEPARTMENT_LABELS[o.department] ?? o.department,
            STATUS_LABELS[o.status] ?? o.status,
            String(o.qty)
          ])
        ])
      : '<p class="note">مفيش أوامر مستحقة النهاردة.</p>'

  const collectionsTable = printTable([
    ['مصدر التحصيل', 'عدد الحركات', 'المبلغ (ج.م)'],
    ...brief.collections.map((c) => [
      c.source,
      String(c.count),
      formatMoneyDisplay(Math.round(c.amountEgp * 10000), 2)
    ]),
    ['الإجمالي', String(brief.collections.reduce((s, c) => s + c.count, 0)), formatMoneyDisplay(Math.round(brief.collectedTotalEgp * 10000), 2)]
  ], { footRows: 1 })

  const overdueOrdersTable =
    brief.overdueOrders.length > 0
      ? printTable([
          ['الأمر', 'العميل', 'القسم', 'الاستحقاق', 'أيام التأخير'],
          ...brief.overdueOrders.map((o) => [
            o.orderNumber,
            o.customerName,
            DEPARTMENT_LABELS[o.department] ?? o.department,
            o.dueDate,
            String(o.daysLate)
          ])
        ])
      : '<p class="note">مفيش أوامر متأخرة.</p>'

  const overdueInvoicesTable =
    brief.overdueInvoices.length > 0
      ? printTable([
          ['الفاتورة', 'العميل', 'الاستحقاق', 'المتبقي (ج.م)', 'أيام التأخير'],
          ...brief.overdueInvoices.map((i) => [
            i.invoiceNumber,
            i.customerName,
            i.dueDate,
            formatMoneyDisplay(Math.round(i.remainingEgp * 10000), 2),
            String(i.daysLate)
          ])
        ])
      : '<p class="note">مفيش فواتير متأخرة.</p>'

  const alertsList =
    brief.alerts.length > 0
      ? `<ul class="brief-alerts">${brief.alerts
          .map((a) => `<li><strong>${printText(a.title)}</strong> — ${printText(a.subtitle)}</li>`)
          .join('')}</ul>`
      : '<p class="note">مفيش تنبيهات.</p>'

  const bodyHtml = `
    <style>
      .brief-kpis{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
      .brief-kpi{border:1px solid #cbd5e1;border-radius:6px;padding:6px 10px;min-width:110px}
      .brief-kpi span{display:block;font-size:9px;color:#475569}
      .brief-kpi strong{font-size:14px}
      .brief-alerts{margin:0;padding-inline-start:16px;font-size:10px}
      .brief-alerts li{margin-bottom:3px}
      h3{margin:12px 0 4px;font-size:11px}
    </style>
    ${kpiCards}
    <h3>أوامر النهاردة</h3>
    ${ordersTable}
    <h3>المحصّل النهاردة</h3>
    ${collectionsTable}
    <h3>المتأخرات — أوامر</h3>
    ${overdueOrdersTable}
    <h3>المتأخرات — فواتير</h3>
    ${overdueInvoicesTable}
    <h3>التنبيهات</h3>
    ${alertsList}
  `

  return renderPrintShell({
    title: 'الموجز اليومي',
    subtitle: `يوم ${brief.date}`,
    meta: [
      ['تاريخ الموجز', brief.date],
      ['أوامر مستحقة', String(brief.ordersDueToday.length)],
      ['متأخرات', String(brief.overdueOrders.length + brief.overdueInvoices.length)]
    ],
    bodyHtml,
    company,
    docCode: 'DAILY-BRIEF'
  })
}

/**
 * تصدير الموجز كـPDF أو صورة PNG.
 * الرسم بيحصل في نافذة مخفية جوه البرنامج نفسه — مفيش خدمة خارجية.
 */
export async function exportDailyBriefFile(
  sqlite: Database.Database,
  brief: DailyBrief,
  format: 'pdf' | 'png',
  filePath: string
): Promise<{ width?: number; height?: number }> {
  const html = renderDailyBriefHtml(sqlite, brief)

  const { BrowserWindow } = await import('electron')
  if (!BrowserWindow) throw new Error('تصدير الموجز محتاج تشغيل البرنامج نفسه')

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1270,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    if (format === 'pdf') {
      const buf = await win.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
      })
      await writeFile(filePath, buf)
      return {}
    }
    const image = await win.webContents.capturePage()
    const png = image.toPNG()
    if (!png || png.length === 0) throw new Error('تعذر تصوير الموجز كصورة')
    await writeFile(filePath, png)
    const size = image.getSize()
    return { width: size.width, height: size.height }
  } finally {
    win.destroy()
  }
}
