import { PRINT_PAGE_CSS } from './printShell'
import { PRINT_LOGO_CSS, PRINT_LOGO_HTML } from '../brand/printLogo'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { DtfTechnicianSheetDto } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'
import { buildDtfTechnicianSheetData } from '@main/modules/dtf/printSheet'

function esc(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const PRIO: Record<string, { label: string; bg: string; color: string }> = {
  normal: { label: 'عادي', bg: '#e2e8f0', color: '#0f172a' },
  urgent: { label: 'عاجل', bg: '#fef3c7', color: '#92400e' },
  critical: { label: 'حرج', bg: '#fee2e2', color: '#991b1b' }
}

export function renderDtfTechnicianSheetHtml(data: DtfTechnicianSheetDto): string {
  const prio = PRIO[data.priority] ?? PRIO.normal!

  const designsRows =
    data.designs.length === 0
      ? `<tr><td colspan="6" class="missing">لا توجد تصاميم مضافة</td></tr>`
      : data.designs
          .map(
            (d, i) => `<tr>
              <td>${i + 1}</td>
              <td>${d.thumbnailDataUrl ? `<img src="${d.thumbnailDataUrl}" style="max-height:42px;max-width:64px"/>` : '—'}</td>
              <td><strong>${esc(d.designName)}</strong></td>
              <td>${d.widthCm} × ${d.heightCm} سم</td>
              <td><strong>${d.qty}</strong></td>
              <td>${esc(d.notes || '—')}</td>
            </tr>`
          )
          .join('')

  let pressingHtml = ''
  if (data.serviceType === 'pressing') {
    const primary = data.garments[0]
    const totalG = data.garments.reduce((acc, g) => acc + g.qty, 0)
    const gRows =
      data.garments.length === 0
        ? `<tr><td colspan="5" class="missing">مصفوفة الملابس غير مسجلة</td></tr>`
        : data.garments
            .map(
              (g) => `<tr>
                <td>${esc(g.garmentType)} (${esc(g.fabricType)})</td>
                <td><span class="swatch" style="background:${esc(g.garmentHex)}"></span>${esc(g.garmentColor)}</td>
                <td>${esc(g.size)}</td>
                <td><strong>${g.qty}</strong></td>
                <td>${g.blanksSource === 'own' ? '🏭 ملك المصنع' : `👤 أمانة عميل (${esc(data.customerName)})`}</td>
              </tr>`
            )
            .join('')

    pressingHtml = `<div class="card">
      <div class="sec-title">بيانات الكبس الحراري والملابس (${totalG} قطعة)</div>
      <div class="meta-line" style="margin-bottom:6px">
        <span><strong>الحرارة:</strong> ${data.pressTempC}°م</span>
        <span><strong>الزمن:</strong> ${data.pressSeconds} ثانية</span>
        <span><strong>الضغط:</strong> ${esc(data.pressPressure)}</span>
        <span><strong>نوع القماش:</strong> ${esc(primary?.fabricType || '—')}</span>
      </div>
      <table>
        <thead><tr><th>النوع / القماش</th><th>اللون</th><th>المقاس</th><th>الكمية</th><th>الملكية</th></tr></thead>
        <tbody>${gRows}</tbody>
      </table>
    </div>`
  }

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>${PRINT_PAGE_CSS}
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 12px; margin: 0; }
  .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 10px; }
  .company { font-size: 16px; font-weight: 800; color: #046c4e; }
  .meta-line { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; margin-top: 3px; }
  .prio { padding: 1px 8px; border-radius: 999px; font-weight: 700; }
  .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; margin-bottom: 10px; background: #fff; }
  .sec-title { font-size: 12px; font-weight: 800; color: #046c4e; margin-bottom: 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: right; font-variant-numeric: tabular-nums; }
  ${PRINT_LOGO_CSS}
  th { background: #f1f5f9; font-weight: 700; }
  .swatch { display: inline-block; width: 11px; height: 11px; border-radius: 2px; border: 1px solid #475569; margin-left: 4px; vertical-align: middle; }
  .missing { background: #fffbeb; color: #92400e; font-weight: 700; text-align: center; }
  .write-line { font-size: 11px; padding: 5px 0; color: #334155; }
</style></head>
<body>
  <header class="hdr">
    <div>
      ${PRINT_LOGO_HTML}
      <div class="company">أمر طباعة DTF</div>
      <div class="meta-line">
        <span><strong>رقم الأمر:</strong> ${esc(data.orderNumber)}</span>
        <span><strong>العميل:</strong> ${esc(data.customerName)}</span>
        <span><strong>الشيت:</strong> ${esc(data.sheetNumber)}</span>
        <span><strong>الطابعة:</strong> ${esc(data.printerName)}</span>
      </div>
      <div class="meta-line">
        <span><strong>تاريخ الأمر:</strong> ${esc(data.orderDate)}</span>
        <span><strong>التسليم:</strong> ${esc(data.dueDate)}</span>
        <span class="prio" style="background:${prio.bg};color:${prio.color}">الأولوية: ${prio.label}</span>
        <span><strong>الوردية / المشرف:</strong> ${esc(data.shiftName)} / ${esc(data.supervisorName || '—')}</span>
      </div>
    </div>
    <div>${data.code128Svg}</div>
  </header>

  <div class="grid-2">
    <div class="card">
      <div class="sec-title">تخطيط التعشيش (عرض ${data.rollWidthCm} سم — طول مخطط ${data.plannedLengthM.toFixed(2)} م — جودة ${esc(data.qualityMode)} — أبيض ${data.whiteInkMode ? 'نعم' : 'لا'})</div>
      <div style="max-height:220px;overflow:hidden;border:1px solid #e2e8f0;padding:4px">${data.layoutSvg}</div>
    </div>
    <div class="card">
      <div class="sec-title">جدول التصاميم (${data.designs.length})</div>
      <table>
        <thead><tr><th>#</th><th>معاينة</th><th>التصميم</th><th>المقاس</th><th>الكمية</th><th>ملاحظات</th></tr></thead>
        <tbody>${designsRows}</tbody>
      </table>
    </div>
  </div>

  ${pressingHtml}

  <div class="grid-2">
    <div class="card">
      <div class="sec-title">تسجيل الطباعة والأحبار والبودرة بالورشة</div>
      <div class="write-line">أمتار مطبوعة: ........ م | أمتار هالك: ........ م (السبب: ..............)</div>
      <div class="write-line">حبر CMYK: ........ مل | حبر أبيض: ........ مل | بودرة: ........ جم</div>
      <div class="write-line">وقت البدء: ............ وقت الانتهاء: ............</div>
    </div>
    <div class="card">
      <div class="sec-title">تسجيل الكبس والتوقيعات</div>
      <div class="write-line">سليم: ........ | معيب: ........ | هالك تيشيرتات: ........</div>
      <div class="write-line">توقيع الفني: .................... توقيع المشرف: ....................</div>
    </div>
  </div>
</body></html>`
}

export async function printDtfTechnicianSheetToPdf(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number,
  filePath: string,
  copies = 1
): Promise<DtfTechnicianSheetDto> {
  const data = await buildDtfTechnicianSheetData(sqlite, orderId)
  const html = renderDtfTechnicianSheetHtml(data)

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
      landscape: false,
      printBackground: true
    })
    await writeFile(filePath, pdfBuffer)
  } finally {
    win.destroy()
  }

  sqlite
    .prepare(`UPDATE dtf_order_details SET print_count = print_count + ? WHERE production_order_id = ?`)
    .run(copies, orderId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PRINT_DTF_TECH_SHEET',
    tableName: 'dtf_order_details',
    recordId: String(orderId),
    newValue: {
      orderNumber: data.orderNumber,
      copies,
      totalPrints: data.printCount + copies
    }
  })

  return data
}
