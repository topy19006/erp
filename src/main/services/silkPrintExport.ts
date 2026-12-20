import { PRINT_PAGE_CSS, type PrintCompany } from './printShell'
import { PRINT_LOGO_CSS, PRINT_LOGO_HTML } from '../brand/printLogo'
import type Database from 'better-sqlite3'
import {
  DEFAULT_SIZE_DROP,
  renderOvenCriteriaHtml,
  renderSignaturesHtml,
  renderSizeDropTableHtml,
  type PrintSectionOptions
} from './printSections'
import {
  buildPaymentReceiptHtml,
  getSilkPaymentReceipt,
  type PaymentReceiptDto
} from '@main/modules/silkscreen/receipt'
import { writeFile } from 'fs/promises'
import type { SilkTechnicianPrintSheetDto } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'
import { buildTechnicianPrintSheetData } from '@main/modules/silkscreen/printSheet'
import { getCompanyBranding } from '@main/modules/system/service'
import {
  buildDailyWorkPlan,
  renderDailyWorkPlanHtml,
  type SilkDailyPlanDto
} from '@main/modules/silkscreen/dailyPlan'

function esc(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const POS_LABELS: Record<string, string> = {
  front: 'صدر (أمام)',
  back: 'ظهر (خلف)',
  sleeve: 'كم',
  pocket: 'جيب',
  hem: 'ذيل / طرف'
}

const PRIORITY_BADGES: Record<string, { label: string; bg: string; color: string }> = {
  normal: { label: 'عادي', bg: '#e2e8f0', color: '#0f172a' },
  urgent: { label: 'عاجل', bg: '#fef3c7', color: '#92400e' },
  critical: { label: 'حرج', bg: '#fee2e2', color: '#991b1b' }
}

export interface TechnicianSheetOptions {
  /** صفحة التفاصيل الفنية الطويلة (إيمولشن/سكويجي/خلط حبر/فحص جودة) — اختيارية. */
  includeTechnical?: boolean
  /** اسم الشركة من الإعدادات (بيتطبع في ترويسة الكارت) — مفيش اسم مزروع في الكود. */
  companyName?: string
  /** لوجو الشركة (أسود) في الترويسة. */
  logoDataUrl?: string
  /** أقسام الكارت (سقوط المقاسات، معايير الفرن، الإخفاء المخصص). */
  sections?: PrintSectionOptions
}

export function renderTechnicianPrintSheetHtml(
  data: SilkTechnicianPrintSheetDto,
  options: TechnicianSheetOptions = {}
): string {
  const prio = PRIORITY_BADGES[data.priority] ?? PRIORITY_BADGES.normal!
  const companyName = options.companyName?.trim() || 'اسم الشركة غير مُعرَّف في الإعدادات'

  // Build Size x Garment-Color Matrix with row/col totals
  const sizes = Array.from(new Set(data.matrix.map((m) => m.size)))
  const gColors = Array.from(new Set(data.matrix.map((m) => m.garmentColor)))
  const cellMap = new Map<string, number>()
  const hexMap = new Map<string, string>()
  for (const m of data.matrix) {
    const k = `${m.garmentColor}__${m.size}`
    cellMap.set(k, (cellMap.get(k) ?? 0) + m.qty)
    if (m.garmentHex) hexMap.set(m.garmentColor, m.garmentHex)
  }

  const primaryGarmentHex = data.matrix[0]?.garmentHex || '#111827'
  const primaryBlanksSource = data.matrix[0]?.blanksSource || 'customer'
  const rollRefs = Array.from(
    new Set(data.matrix.map((m) => m.rollBoxRef).filter((r) => r.trim() !== ''))
  ).join('، ')

  const matrixHtml =
    sizes.length === 0
      ? `<div class="missing-box">مصفوفة المقاسات غير مسجلة</div>`
      : `<table>
          <thead>
            <tr>
              <th>لون التيشيرت \\ المقاس</th>
              ${sizes.map((s) => `<th>${esc(s)}</th>`).join('')}
              <th>الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            ${gColors
              .map((gc) => {
                const rowSum = sizes.reduce((acc, s) => acc + (cellMap.get(`${gc}__${s}`) ?? 0), 0)
                const sw = hexMap.get(gc) ?? '#111827'
                return `<tr>
                  <td><span class="swatch" style="background:${esc(sw)}"></span>${esc(gc)}</td>
                  ${sizes.map((s) => `<td>${cellMap.get(`${gc}__${s}`) ?? 0}</td>`).join('')}
                  <td><strong>${rowSum}</strong></td>
                </tr>`
              })
              .join('')}
            <tr class="total-row">
              <td>الإجمالي</td>
              ${sizes
                .map((s) => {
                  const colSum = gColors.reduce(
                    (acc, gc) => acc + (cellMap.get(`${gc}__${s}`) ?? 0),
                    0
                  )
                  return `<td>${colSum}</td>`
                })
                .join('')}
              <td>${data.goodQty}</td>
            </tr>
          </tbody>
        </table>`

  const colorsHtml =
    data.colors.length === 0
      ? `<div class="missing-box">قائمة ألوان الطباعة غير مسجلة</div>`
      : `<table>
          <thead>
            <tr>
              <th>#</th>
              <th>اللون</th>
              <th>Pantone</th>
              <th>الحبر / الوصفة</th>
              <th>الحرير</th>
              <th>شبلونة SCR</th>
              <th>التغطية</th>
              <th>فلاش</th>
              <th>ملاحظات</th>
            </tr>
          </thead>
          <tbody>
            ${data.colors
              .map(
                (c, i) => `<tr>
                  <td><strong>${i + 1}</strong></td>
                  <td><span class="swatch" style="background:${esc(c.hexCode)}"></span>${esc(c.colorName)} ${c.isUnderbase ? '<span class="ub">أرضية</span>' : ''}</td>
                  <td>${esc(c.pantoneCode || '—')}</td>
                  <td>${esc(c.recipeName || c.inkTypeName || '—')}</td>
                  <td>${c.meshCount}</td>
                  <td>${esc(c.screenCode)} (${c.screenMode === 'reuse' ? 'معادة' : 'جديدة'})</td>
                  <td>${c.coveragePct}%</td>
                  <td>${c.flashAfter ? 'نعم ✓' : 'لا'}</td>
                  <td>${esc(c.notes || '—')}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`

  const printOrder = data.colors.map((c) => c.colorName)
  const hasUnderbase = data.colors.some((c) => c.isUnderbase)
  const garmentColors = Array.from(new Set(data.matrix.map((m) => m.garmentColor)))
  const garmentRowsHtml =
    garmentColors.length === 0
      ? `<tr><td colspan="4">لون الخامة غير مسجل</td></tr>`
      : garmentColors
          .map((color) => {
            const qty = data.matrix
              .filter((m) => m.garmentColor === color)
              .reduce((sum, m) => sum + m.qty, 0)
            return `<tr>
              <td><strong>${esc(color)}</strong></td>
              <td>${qty}</td>
              <td>${printOrder.length > 0 ? printOrder.map((n, i) => `${i + 1}. ${esc(n)}`).join(' → ') : '—'}</td>
              <td>${hasUnderbase ? 'نعم — أندر بيس أبيض أول' : 'لا'}</td>
            </tr>`
          })
          .join('')

  // أقسام كارت الورشة القابلة للتخصيص: سقوط المقاسات + معايير الفرن + التوقيعات
  const sections = options.sections
  const hidden = new Set(sections?.hidden ?? [])
  const extraSectionsHtml = [
    !hidden.has('size_drop') && sections
      ? renderSizeDropTableHtml(sections.sizeDrop)
      : !hidden.has('size_drop')
        ? renderSizeDropTableHtml(DEFAULT_SIZE_DROP)
        : '',
    !hidden.has('oven') && sections ? renderOvenCriteriaHtml(sections.oven) : '',
    !hidden.has('signatures') ? renderSignaturesHtml() : ''
  ]
    .filter(Boolean)
    .join('\n')

  const pagesHtml = data.positions
    .map((pos, pageIdx) => {
      const perSizeKeys = Object.keys(pos.perSizeOverrides)
      const perSizeHtml =
        perSizeKeys.length > 0
          ? `<table class="mini-table">
              <thead><tr><th>المقاس</th><th>العرض×الارتفاع</th><th>البعد عن الياقة</th></tr></thead>
              <tbody>
                ${perSizeKeys
                  .map((sz) => {
                    const ov = pos.perSizeOverrides[sz]!
                    return `<tr><td>${esc(sz)}</td><td>${ov.widthCm ?? pos.widthCm}×${ov.heightCm ?? pos.heightCm} سم</td><td>${ov.offsetFromCollarCm ?? pos.offsetFromCollarCm} سم</td></tr>`
                  })
                  .join('')}
              </tbody>
            </table>`
          : ''

      const designImgHtml = data.designThumbnailDataUrl
        ? `<img src="${data.designThumbnailDataUrl}" class="design-img" alt="Design" />`
        : `<div class="missing-box" style="height:170px;display:flex;align-items:center;justify-content:center;">صورة التصميم غير مرفقة (${esc(data.designImagePath || 'لا يوجد ملف')})</div>`

      return `<section class="page ${pageIdx < data.positions.length - 1 ? 'page-break' : ''}">
        <header class="hdr">
          <div class="hdr-right">
            ${PRINT_LOGO_HTML}
            <div class="company">${companyName} — أمر طباعة سلك سكرين</div>
            <div class="meta-line">
              <span><strong>رقم الأمر:</strong> ${esc(data.orderNumber)}</span>
              <span><strong>العميل:</strong> ${esc(data.customerName)}</span>
              <span><strong>النوع:</strong> ${data.sourceType === 'internal_sewing' ? 'داخلي (خياطة)' : 'عميل خارجي'}</span>
              <span><strong>الماكينة:</strong> ${data.pressType === 'automatic' ? 'أوتوماتيك' : 'أوكتوبوس يدوي'}</span>
            </div>
            <div class="meta-line">
              <span><strong>تاريخ الأمر:</strong> ${esc(data.orderDate)}</span>
              <span><strong>التسليم:</strong> ${esc(data.dueDate)}</span>
              <span class="prio" style="background:${prio.bg};color:${prio.color}">الأولوية: ${prio.label}</span>
              <span><strong>الموضع:</strong> ${esc(POS_LABELS[pos.positionType] ?? pos.positionType)} (${pageIdx + 1}/${data.positions.length})</span>
            </div>
          </div>
          <div class="hdr-left">
            ${options.logoDataUrl ? `<img src="${options.logoDataUrl}" class="hdr-logo" alt="logo" />` : ''}
            ${data.code128Svg}
          </div>
        </header>

        <div class="grid-top">
          <div class="design-box" style="border-color:${esc(primaryGarmentHex)}">
            <div class="swatch-banner" style="background:${esc(primaryGarmentHex)}">
              لون التيشيرت: ${esc(data.matrix[0]?.garmentColor || 'غير محدد')}
            </div>
            ${designImgHtml}
            <div class="design-meta">
              <strong>${esc(data.designName)}</strong> — إصدار: <strong>${esc(data.designVersion)}</strong>
              ${
                data.customerApproved
                  ? `<span class="approved-ok">معتمد من العميل ✓ (${esc(data.customerApprovedAt || data.orderDate)})</span>`
                  : `<span class="missing-inline">غير معتمد بعد</span>`
              }
            </div>
          </div>

          <div class="placement-box">
            <div class="sec-title">سقوط الطباعة — ${esc(POS_LABELS[pos.positionType] ?? pos.positionType)}</div>
            <div class="placement-flex">
              ${pos.diagramSvg}
              <div class="dims-list">
                <div>المقاس: <strong>${pos.widthCm} × ${pos.heightCm} سم</strong></div>
                <div>عن الياقة: <strong>${pos.offsetFromCollarCm} سم</strong></div>
                <div>الإزاحة: <strong>${pos.offsetFromCenterCm} سم</strong></div>
                <div>المرجع: <strong>${esc(pos.referencePoint)}</strong></div>
                <div>الدوران: <strong>${pos.rotationDeg}°</strong></div>
                ${pos.notes ? `<div>ملاحظة: ${esc(pos.notes)}</div>` : ''}
              </div>
            </div>
            ${perSizeHtml}
          </div>
        </div>

        <div class="card">
          <div class="sec-title">ألوان الخامات والطباعة</div>
          <table>
            <thead>
              <tr><th>لون التيشيرت</th><th>الكمية</th><th>الألوان المطلوب طباعتها بالترتيب</th><th>أندر بيس أبيض؟</th></tr>
            </thead>
            <tbody>
              ${garmentRowsHtml}
            </tbody>
          </table>
        </div>

        <div class="qty-garment-row">
          <div class="card">
            <div class="sec-title">الكميات — طباعة <strong>${data.grossQty}</strong> لتسليم <strong>${data.goodQty}</strong> سليمة</div>
            ${matrixHtml}
          </div>
          <div class="card">
            <div class="sec-title">بيانات الخامة والتشغيل</div>
            <div class="kv"><span>المنتج:</span><strong>${esc(data.productName)}</strong></div>
            <div class="kv"><span>القماش:</span><strong>${esc(data.fabricType)}</strong></div>
            <div class="kv"><span>ملكية التيشيرت:</span><strong>${primaryBlanksSource === 'own' ? '🏭 ملك المصنع' : `👤 أمانة عميل (${esc(data.customerName)})`}</strong></div>
            <div class="kv"><span>مرجع الرول/الكرتون:</span><strong>${esc(rollRefs || '—')}</strong></div>
            <div class="kv"><span>درجة/زمن التجفيف:</span><strong>${data.curingTempC}°م / ${data.curingTimeSec} ث</strong></div>
            <div class="kv"><span>الاسكويجي/الضغط:</span><strong>${esc(data.squeegeeNotes)}</strong></div>
          </div>
        </div>

        <div class="card">
          <div class="sec-title">ألوان الطباعة والشبلونات (${data.colors.length} لون — مرتبة مع الأرضية أولاً)</div>
          ${colorsHtml}
        </div>

        ${extraSectionsHtml}

        <div class="shopfloor-boxes">
          <div class="card">
            <div class="sec-title">اعتماد القطعة الأولى & ملاحظات الفني</div>
            <div class="write-line">اسم المشرف: .................... التوقيع: ............ الوقت: ........</div>
            <div class="write-line">ملاحظات الريجستريشن: ${esc(data.technicianNotes.join(' | ') || '........................................')}</div>
          </div>
          <div class="card">
            <div class="sec-title">تسجيل الإنتاج والأحبار بالورشة</div>
            <div class="write-line">سليم: ........ | معيب: ........ | هالك تيشيرتات: ........</div>
            <div class="write-line">حبر مصروف / مرتجع: ........................................</div>
            <div class="write-line">توقيع الفني: .................... توقيع المشرف: ....................</div>
          </div>
        </div>
      </section>`
    })
    .join('')

  const technicalInner = `        <div class="grid-two">
          <div class="card">
            <div class="sec-title">ضبط الشبلونات على الأذرع والسكويجي</div>
            <table>
              <thead>
                <tr><th>الذراع</th><th>اللون</th><th>الشبك (mesh)</th><th>الشبلونة</th><th>فلاش بعدها</th></tr>
              </thead>
              <tbody>
                ${data.colors
                  .map(
                    (c, i) => `<tr>
                      <td><strong>${i + 1}</strong></td>
                      <td>${esc(c.colorName)}${c.isUnderbase ? ' (أرضية)' : ''}</td>
                      <td>${c.meshCount}</td>
                      <td>${esc(c.screenCode || '—')}</td>
                      <td>${c.flashAfter ? 'نعم — تشخين' : 'لا'}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
            <div class="write-line">ضغط السكويجي: ............ كجم/بار &nbsp; زاوية السكويجي: ............° &nbsp; عدد المشاوير: ............</div>
            <div class="write-line">شدة الشبك (نيوتن/سم): ............ &nbsp; نوع الشبك: ............ &nbsp; نوع السكويجي: ............</div>
            <div class="write-line">ملاحظات الاسكويجي المسجلة على الأمر: ${esc(data.squeegeeNotes || '—')}</div>
          </div>

          <div class="card">
            <div class="sec-title">الإيمولشن والشبلونة</div>
            <div class="write-line">نوع الإيمولشن: ................................ عدد الشبلونات: <strong>${data.colors.length}</strong></div>
            <div class="write-line">طبقات الوش: ............ &nbsp; طبقات الضهر: ............</div>
            <div class="write-line">درجة التحميض: ............°م &nbsp; وقت التحميض: ............ دقيقة</div>
            <div class="write-line">طريقة التطوير: ................................</div>
            <div class="write-line">درجة/زمن التجفيف النهائي (كيورينج): <strong>${data.curingTempC}°م / ${data.curingTimeSec} ثانية</strong></div>
          </div>
        </div>

        <div class="card">
          <div class="sec-title">الحبر والخلط للكمية دي</div>
          <table>
            <thead>
              <tr><th>#</th><th>اللون</th><th>نوع الحبر / الوصفة</th><th>التغطية</th><th>كمية الحبر التقديرية</th><th>لزوجة الحبر</th></tr>
            </thead>
            <tbody>
              ${data.colors
                .map(
                  (c, i) => `<tr>
                    <td><strong>${i + 1}</strong></td>
                    <td>${esc(c.colorName)}</td>
                    <td>${esc(c.inkTypeName || '—')}${c.recipeName ? ` — ${esc(c.recipeName)}` : ''}</td>
                    <td>${c.coveragePct}%</td>
                    <td>............ جرام</td>
                    <td>............ ثانية (كوب)</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
          <div class="write-line">نسب الخلط — بيندر: ...... / بست: ...... / مخفف: ...... / ريتاردر: ......</div>
        </div>

        <div class="card">
          <div class="sec-title">نقط فحص الجودة قبل التسليم</div>
          <div class="check-grid">
            <div class="check">☐ تسجيل الألوان مظبوط على السقوط</div>
            <div class="check">☐ تغطية الحبر كاملة من غير نقط فاضية</div>
            <div class="check">☐ ثبات الطباعة بعد الغسيل</div>
            <div class="check">☐ نظافة الحواف ومفيش تسريب حبر</div>
            <div class="check">☐ الأندر بيس متساوي ومفيش تشقق</div>
            <div class="check">☐ القطعة الأولى معتمدة قبل التشغيل الكامل</div>
          </div>
          <div class="write-line">ملاحظات الفحص: ................................................................................</div>
          <div class="write-line">توقيع الفني: .................... &nbsp; توقيع المشرف: .................... &nbsp; التاريخ: ....................</div>
        </div>

`

  const technicalPageHtml = options.includeTechnical
    ? `<section class="page page-break">
        <header class="hdr">
          <div class="hdr-right">
            <div class="company">${companyName} — تفاصيل فنية لأمر ${esc(data.orderNumber)}</div>
            <div class="meta-line"><span>صفحة اختيارية للفني — مش جزء من الكارت الأساسي</span></div>
          </div>
        </header>
        ${technicalInner}
      </section>`
    : ''

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" />
<style>${PRINT_PAGE_CSS}
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #000; font-size: 15px; margin: 0; }
  .page { padding: 4px; }
  .page-break { page-break-after: always; }
  ${PRINT_LOGO_CSS}
  .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 10px; }
  .hdr-logo { height: 46px; object-fit: contain; display: block; margin-bottom: 4px; }
  .company { font-size: 24px; font-weight: 800; color: #000; margin-bottom: 6px; }
  .meta-line { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; margin-top: 2px; }
  .prio { padding: 1px 8px; border-radius: 999px; font-weight: 700; }
  .grid-top { display: grid; grid-template-columns: 1.1fr 1fr; gap: 10px; margin-bottom: 10px; }
  .design-box { border: 3px solid #111827; border-radius: 8px; overflow: hidden; background: #fff; }
  .swatch-banner { color: #fff; font-size: 11px; font-weight: 700; padding: 4px 8px; }
  .design-img { width: 100%; max-height: 210px; object-fit: contain; display: block; background: #f8fafc; }
  .design-meta { padding: 6px 8px; font-size: 11px; display: flex; justify-content: space-between; align-items: center; background: #f8fafc; }
  .approved-ok { color: #046c4e; font-weight: 700; }
  .missing-inline { color: #b45309; font-weight: 700; }
  .placement-box, .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; background: #fff; }
  .sec-title { font-size: 18px; font-weight: 800; color: #000; margin-bottom: 8px; border-bottom: 2px solid #000; padding-bottom: 4px; }
  .placement-flex { display: flex; gap: 8px; align-items: center; }
  .dims-list { font-size: 18px; line-height: 1.9; }
  .qty-garment-row { display: grid; grid-template-columns: 1.3fr 1fr; gap: 10px; margin-bottom: 10px; }
  .kv { display: flex; justify-content: space-between; font-size: 15px; padding: 4px 0; border-bottom: 1px dashed #94a3b8; }
  table { width: 100%; border-collapse: collapse; font-size: 16px; margin-top: 6px; }
  th, td { border: 1px solid #000; padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums; }
  th { background: #f1f5f9; font-weight: 700; }
  .total-row { background: #ecfdf5; font-weight: 700; }
  .swatch { display: inline-block; width: 11px; height: 11px; border-radius: 2px; border: 1px solid #475569; margin-left: 4px; vertical-align: middle; }
  .ub { background: #0f172a; color: #fff; font-size: 9px; padding: 1px 4px; border-radius: 4px; margin-right: 3px; }
  .shopfloor-boxes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
  .write-line { font-size: 15px; padding: 8px 0; color: #000; }
  .grid-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; }
  .check-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; font-size: 11px; padding: 4px 0; }
  .check { padding: 2px 0; }
  .missing-box { border: 2px dashed #d97706; background: #fffbeb; color: #92400e; padding: 8px; border-radius: 6px; font-weight: 700; text-align: center; }
</style></head>
<body>${pagesHtml}${technicalPageHtml}</body></html>`
}

export async function printTechnicianSheetToPdf(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number,
  filePath: string,
  copies = 1,
  options: TechnicianSheetOptions = {}
): Promise<SilkTechnicianPrintSheetDto> {
  const data = await buildTechnicianPrintSheetData(sqlite, orderId)
  const branding = getCompanyBranding(sqlite)
  const html = renderTechnicianPrintSheetHtml(data, {
    ...options,
    companyName: options.companyName ?? (branding.companyName.trim() || 'اسم الشركة غير مُعرَّف في الإعدادات'),
    logoDataUrl: options.logoDataUrl ?? branding.logoDataUrl
  })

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
    const printedAt = new Date().toLocaleString('ar-EG')
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape: false,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#475569;padding:0 10mm;display:flex;justify-content:space-between;direction:rtl;font-family:Tahoma,Arial,sans-serif;">
        <span>${data.orderNumber} — أمر تشغيل سلك سكرين</span>
        <span>طُبع: ${printedAt}</span>
        <span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span>
      </div>`
    })
    await writeFile(filePath, pdfBuffer)
  } finally {
    win.destroy()
  }

  sqlite
    .prepare(`UPDATE silkscreen_order_details SET print_count = print_count + ? WHERE production_order_id = ?`)
    .run(copies, orderId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PRINT_TECH_SHEET',
    tableName: 'silkscreen_order_details',
    recordId: String(orderId),
    newValue: {
      orderNumber: data.orderNumber,
      copies,
      totalPrints: data.printCount + copies,
      printedAt: new Date().toISOString()
    }
  })

  return data
}

/** سند التحصيل: بيبني الـHTML من الدفعة ويحفظه PDF A4. */
export async function printPaymentReceiptToPdf(
  sqlite: Database.Database,
  actorUserId: number,
  paymentId: number,
  filePath: string,
  companyName?: string
): Promise<PaymentReceiptDto> {
  const html = buildPaymentReceiptHtml(sqlite, paymentId, companyName)
  const receipt = getSilkPaymentReceipt(sqlite, paymentId)

  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PRINT_PAYMENT_RECEIPT',
    tableName: 'silk_order_payments',
    recordId: String(paymentId),
    newValue: { receiptNumber: receipt.receiptNumber, amountInt: receipt.amountInt, filePath }
  })

  return receipt
}

/**
 * خطة التشغيل اليومية (حل 22): ورقة واحدة لكل أوامر النهاردة، بتتحفظ PDF A4.
 * نفس محرّك الطباعة المستخدم في كارت الأمر — هوامش ورأس الشركة زي باقي الورق.
 */
export async function printDailyPlanToPdf(
  sqlite: Database.Database,
  actorUserId: number,
  workDate: string,
  filePath: string,
  company: PrintCompany
): Promise<SilkDailyPlanDto> {
  const plan = buildDailyWorkPlan(sqlite, workDate)
  const html = renderDailyWorkPlanHtml(plan, company)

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
    const printedAt = new Date().toLocaleString('ar-EG')
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape: false,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#475569;padding:0 10mm;display:flex;justify-content:space-between;direction:rtl;font-family:Tahoma,Arial,sans-serif;">
        <span>خطة تشغيل السلك سكرين — ${workDate}</span>
        <span>طُبع: ${printedAt}</span>
        <span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span>
      </div>`
    })
    await writeFile(filePath, pdfBuffer)
  } finally {
    win.destroy()
  }

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PRINT_DAILY_PLAN',
    tableName: 'production_orders',
    recordId: workDate,
    newValue: {
      workDate,
      orders: plan.totals.orders,
      remainingQty: plan.totals.remainingQty,
      printedAt: new Date().toISOString()
    }
  })

  return plan
}
