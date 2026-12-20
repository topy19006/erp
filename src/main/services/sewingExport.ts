import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { z } from 'zod'
import type { UserRole } from '@shared/constants'
import type { SewingPdfPrintSchema, SewingReportExportSchema } from '@shared/contracts'
import { fromQtyInt } from '@shared/money'
import { buildReportDocx } from './reportDocx'
import { MISSING_COMPANY_NAME } from './printShell'
import {
  buildWorkerOrderCardData,
  getSewingReportData,
  getSewingShopFloorSnapshot
} from '@main/modules/sewing/shopfloor'

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function renderHtmlToPdf(html: string, filePath: string, landscape = false): Promise<void> {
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

function wrapRtlHtml(title: string, bodyHtml: string, brandName = MISSING_COMPANY_NAME): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 13px; padding: 16px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 10px; margin-bottom: 16px; }
  .brand { font-size: 18px; font-weight: 700; color: #046c4e; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; background: #f8fafc; padding: 12px; border-radius: 8px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { padding: 7px 10px; border: 1px solid #cbd5e1; text-align: right; font-variant-numeric: tabular-nums; }
  th { background: #f1f5f9; font-weight: 700; }
  .sigs { display: flex; justify-content: space-between; margin-top: 32px; font-size: 12px; color: #475569; }
</style></head>
<body>
  <div class="head">
    <div class="brand">${escapeHtml(brandName)} — ${escapeHtml(title)}</div>
    <div>تاريخ الطباعة: <strong>${new Date().toISOString().slice(0, 10)}</strong></div>
  </div>
  ${bodyHtml}
  <div class="sigs">
    <div>مسؤول القسم: ..............................</div>
    <div>اعتماد الإدارة: ..............................</div>
  </div>
</body></html>`
}

export async function printSewingPdfToFile(
  sqlite: Database.Database,
  _role: UserRole,
  kind: z.infer<typeof SewingPdfPrintSchema>['kind'],
  orderId: number,
  filePath: string
): Promise<void> {
  if (kind === 'worker_card') {
    const card = buildWorkerOrderCardData(sqlite, orderId)
    const matrixRows = card.matrix
      .map(
        (m) =>
          `<tr><td>${escapeHtml(m.size)}</td><td>${escapeHtml(m.color)}</td><td>${m.qty}</td></tr>`
      )
      .join('')
    const routingRows = card.routing
      .map(
        (r) =>
          `<tr><td>${r.stepOrder}</td><td>${escapeHtml(r.code)}</td><td>${escapeHtml(r.name)}</td><td>${r.samMinutes}</td></tr>`
      )
      .join('')

    const html = wrapRtlHtml(
      `بطاقة تشغيل ورشة — ${card.orderNumber}`,
      `<div class="meta">
        <div>رقم الأمر: <strong>${escapeHtml(card.orderNumber)}</strong></div>
        <div>العميل: <strong>${escapeHtml(card.customerName)}</strong></div>
        <div>الموديل: <strong>${escapeHtml(card.styleName)} (${escapeHtml(card.versionNo)})</strong></div>
        <div>إجمالي الكمية: <strong>${card.totalQty} قطعة</strong></div>
        <div>تاريخ البدء: <strong>${escapeHtml(card.startDate)}</strong></div>
        <div>تاريخ التسليم: <strong>${escapeHtml(card.dueDate)}</strong></div>
      </div>
      <h3>توزيع المقاسات والألوان</h3>
      <table><thead><tr><th>المقاس</th><th>اللون</th><th>الكمية</th></tr></thead><tbody>${matrixRows}</tbody></table>
      <h3>مسار العمليات القياسية</h3>
      <table><thead><tr><th>الترتيب</th><th>الكود</th><th>العملية</th><th>الزمن (دقيقة)</th></tr></thead><tbody>${routingRows || '<tr><td colspan="4">لا يوجد مسار مسجل</td></tr>'}</tbody></table>
      ${card.notes ? `<p><strong>ملاحظات:</strong> ${escapeHtml(card.notes)}</p>` : ''}`
    )
    await renderHtmlToPdf(html, filePath, false)
    return
  }

  const snap = getSewingShopFloorSnapshot(sqlite, orderId)

  if (kind === 'cutting_sheet') {
    const logs = sqlite
      .prepare(
        `SELECT scl.id, scl.cut_date AS cutDate, i.name AS itemName, scl.owner_type AS ownerType,
                scl.meters_consumed_int AS metersInt, scl.end_bits_waste_int AS wasteInt,
                scl.total_cut_qty AS totalCutQty, scl.notes
         FROM sewing_cutting_logs scl
         JOIN items i ON i.id = scl.item_id
         WHERE scl.production_order_id = ?
         ORDER BY scl.id ASC`
      )
      .all(orderId) as Array<{
      id: number
      cutDate: string
      itemName: string
      ownerType: string
      metersInt: number
      wasteInt: number
      totalCutQty: number
      notes: string
    }>

    const rows = logs
      .map(
        (l) =>
          `<tr><td>${escapeHtml(l.cutDate)}</td><td>${escapeHtml(l.itemName)}</td><td>${l.ownerType === 'customer' ? 'أمانة عميل' : 'مملوك'}</td><td>${fromQtyInt(l.metersInt)}</td><td>${fromQtyInt(l.wasteInt)}</td><td>${l.totalCutQty}</td></tr>`
      )
      .join('')

    const html = wrapRtlHtml(
      `بيان القص — ${snap.orderNumber}`,
      `<div class="meta">
        <div>رقم الأمر: <strong>${escapeHtml(snap.orderNumber)}</strong></div>
        <div>الكمية المطلوبة: <strong>${snap.orderedQty}</strong></div>
        <div>إجمالي المقصوص: <strong>${snap.totalCutQty}</strong></div>
        <div>الأمتار المستهلكة: <strong>${fromQtyInt(snap.totalMetersConsumedInt)} م</strong></div>
      </div>
      <table><thead><tr><th>التاريخ</th><th>القماش</th><th>الملكية</th><th>الأمتار</th><th>الفضلات</th><th>القطع المقصوصة</th></tr></thead><tbody>${rows || '<tr><td colspan="6">لا توجد سجلات قص</td></tr>'}</tbody></table>`
    )
    await renderHtmlToPdf(html, filePath, false)
    return
  }

  if (kind === 'packing_list') {
    const rows = snap.cartons
      .map(
        (c) =>
          `<tr><td>${escapeHtml(c.cartonNo)}</td><td>${escapeHtml(c.size)}</td><td>${escapeHtml(c.color)}</td><td>${c.qty}</td><td>${fromQtyInt(c.netWeightKgInt)} كجم</td></tr>`
      )
      .join('')

    const html = wrapRtlHtml(
      `قائمة التعبئة (Packing List) — ${snap.orderNumber}`,
      `<div class="meta">
        <div>رقم الأمر: <strong>${escapeHtml(snap.orderNumber)}</strong></div>
        <div>المطلوب: <strong>${snap.orderedQty}</strong></div>
        <div>إجمالي المعبأ: <strong>${snap.totalPackedQty}</strong></div>
        <div>عدد الكراتين: <strong>${snap.cartons.length}</strong></div>
      </div>
      <table><thead><tr><th>رقم الكرتونة</th><th>المقاس</th><th>اللون</th><th>الكمية</th><th>الوزن الصافي</th></tr></thead><tbody>${rows || '<tr><td colspan="5">لا توجد كراتين مسجلة</td></tr>'}</tbody></table>`
    )
    await renderHtmlToPdf(html, filePath, false)
    return
  }

  if (kind === 'delivery_note') {
    const notes = sqlite
      .prepare(
        `SELECT delivery_number AS deliveryNumber, delivered_date AS deliveredDate,
                delivered_qty AS deliveredQty, notes
         FROM sewing_delivery_notes
         WHERE production_order_id = ?
         ORDER BY id ASC`
      )
      .all(orderId) as Array<{
      deliveryNumber: string
      deliveredDate: string
      deliveredQty: number
      notes: string
    }>

    const rows = notes
      .map(
        (n) =>
          `<tr><td>${escapeHtml(n.deliveryNumber)}</td><td>${escapeHtml(n.deliveredDate)}</td><td>${n.deliveredQty}</td><td>${escapeHtml(n.notes)}</td></tr>`
      )
      .join('')

    const html = wrapRtlHtml(
      `إذن تسليم إنتاج — ${snap.orderNumber}`,
      `<div class="meta">
        <div>رقم الأمر: <strong>${escapeHtml(snap.orderNumber)}</strong></div>
        <div>الكمية المطلوبة: <strong>${snap.orderedQty}</strong></div>
        <div>إجمالي المسلم: <strong>${snap.totalDeliveredQty}</strong></div>
        <div>المتبقي: <strong>${Math.max(0, snap.orderedQty - snap.totalDeliveredQty)}</strong></div>
      </div>
      <table><thead><tr><th>رقم الإذن</th><th>التاريخ</th><th>الكمية المسلمة</th><th>ملاحظات</th></tr></thead><tbody>${rows || '<tr><td colspan="4">لا توجد أذون تسليم</td></tr>'}</tbody></table>`
    )
    await renderHtmlToPdf(html, filePath, false)
    return
  }

  // custody_reconciliation
  const orderRow = sqlite
    .prepare(
      `SELECT po.customer_id AS customerId, p.name AS customerName
       FROM production_orders po
       JOIN customers p ON p.id = po.customer_id
       WHERE po.id = ?`
    )
    .get(orderId) as { customerId: number; customerName: string }

  const custRows = sqlite
    .prepare(
      `SELECT i.sku AS itemSku, i.name AS itemName,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_receipt' THEN sm.qty_int ELSE 0 END), 0) AS receivedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'issue_to_order' THEN sm.qty_int ELSE 0 END), 0) AS usedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_return' THEN sm.qty_int ELSE 0 END), 0) AS returnedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'waste' THEN sm.qty_int ELSE 0 END), 0) AS wasteInt
       FROM stock_movements sm
       JOIN items i ON i.id = sm.item_id
       WHERE sm.owner_type = 'customer' AND sm.owner_customer_id = ?
       GROUP BY sm.item_id`
    )
    .all(orderRow.customerId) as Array<{
    itemSku: string
    itemName: string
    receivedInt: number
    usedInt: number
    returnedInt: number
    wasteInt: number
  }>

  const rows = custRows
    .map((r) => {
      const rem = r.receivedInt - r.usedInt - r.returnedInt - r.wasteInt
      return `<tr><td>${escapeHtml(r.itemSku)}</td><td>${escapeHtml(r.itemName)}</td><td>${fromQtyInt(r.receivedInt)}</td><td>${fromQtyInt(r.usedInt)}</td><td>${fromQtyInt(r.returnedInt)}</td><td>${fromQtyInt(r.wasteInt)}</td><td>${fromQtyInt(rem)}</td></tr>`
    })
    .join('')

  const html = wrapRtlHtml(
    `كشف تسوية أمانة قماش العميل — ${snap.orderNumber}`,
    `<div class="meta">
      <div>رقم الأمر: <strong>${escapeHtml(snap.orderNumber)}</strong></div>
      <div>العميل: <strong>${escapeHtml(orderRow.customerName)}</strong></div>
    </div>
    <table><thead><tr><th>الكود</th><th>الصنف</th><th>مستلم</th><th>مستخدم</th><th>مرتجع</th><th>هالك</th><th>متبقي</th></tr></thead><tbody>${rows || '<tr><td colspan="7">لا توجد حركات أمانة لهذا العميل</td></tr>'}</tbody></table>`
  )
  await renderHtmlToPdf(html, filePath, false)
}

export async function exportSewingReportToFile(
  sqlite: Database.Database,
  role: UserRole,
  reportKind: z.infer<typeof SewingReportExportSchema>['reportKind'],
  format: z.infer<typeof SewingReportExportSchema>['format'],
  filePath: string
): Promise<void> {
  const payload = getSewingReportData(sqlite, role, reportKind)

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

  if (format === 'excel') {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet(payload.title.slice(0, 30), {
      views: [{ rightToLeft: true }]
    })
    sheet.addRow([payload.title])
    sheet.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: 'FF046C4E' } }
    sheet.addRow([])

    const headerRow = sheet.addRow(payload.columns.map((c) => c.label))
    headerRow.eachCell((c) => {
      c.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
    })

    for (const row of payload.rows) {
      sheet.addRow(payload.columns.map((c) => row[c.key] ?? ''))
    }
    sheet.columns.forEach((c) => {
      c.width = 20
    })
    await workbook.xlsx.writeFile(filePath)
    return
  }

  const ths = payload.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('')
  const trs = payload.rows
    .map(
      (r) =>
        `<tr>${payload.columns.map((c) => `<td>${escapeHtml(String(r[c.key] ?? ''))}</td>`).join('')}</tr>`
    )
    .join('')

  const html = wrapRtlHtml(
    payload.title,
    `<table><thead><tr>${ths}</tr></thead><tbody>${trs || `<tr><td colspan="${payload.columns.length}">لا توجد بيانات</td></tr>`}</tbody></table>`
  )
  await renderHtmlToPdf(html, filePath, true)
}
