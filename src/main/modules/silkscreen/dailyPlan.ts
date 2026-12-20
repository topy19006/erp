import type Database from 'better-sqlite3'
import {
  escapeHtml,
  printTable,
  printText,
  renderPrintShell,
  type PrintCompany
} from '@main/services/printShell'

/**
 * خطة التشغيل اليومية للصنايعي (حل 22).
 *
 * الورقة اللي كانت بتطلع من البرنامج لأمر واحد بس. الصنايعي على الساقية بيمسك
 * ٣–٤ أوامر في اليوم، وكان لازم يطبع ورقة لكل أمر ويرجع يفتح البرنامج عشان
 * يعرف الشبلونة والحبر. هنا ورقة واحدة فيها كل أوامر النهاردة: الأمر والعميل
 * والمتبقي والألوان والشبلونات وجرامات الحبر والملاحظات — بترتيب التسليم.
 *
 * مفيش أي أسعار أو تكاليف على الورقة: دي ورقة أرض، بتتعلق على الماكينة.
 */

const POSITION_LABELS: Record<string, string> = {
  front: 'أمامي',
  back: 'خلفي',
  sleeve: 'كم',
  pocket: 'جيب',
  hem: 'ذيل'
}

export interface SilkDailyPlanColorDto {
  colorName: string
  hexCode: string
  isUnderbase: boolean
  meshCount: number
  screenCode: string
  screenMode: string
  inkTypeName: string
  recipeName: string
  plannedInkG: number
  flashAfter: boolean
  notes: string
}

export interface SilkDailyPlanOrderDto {
  orderId: number
  orderNumber: string
  customerName: string
  status: string
  priority: string
  dueDate: string
  qty: number
  printedQty: number
  remainingQty: number
  pressType: string
  fabricType: string
  designName: string
  productName: string
  curingTempC: number
  curingTimeSec: number
  squeegeeNotes: string
  positions: string[]
  colors: SilkDailyPlanColorDto[]
  plannedInkG: number
  screenCount: number
  notes: string[]
}

export interface SilkDailyPlanDto {
  workDate: string
  orders: SilkDailyPlanOrderDto[]
  totals: {
    orders: number
    remainingQty: number
    plannedInkG: number
    screens: number
    colors: number
  }
}

/**
 * كل أوامر السلك اللي المفروض تتشغل في يوم معيّن: بدأت خلاص (أو هتبدأ النهاردة)
 * ولسه ما اتسلّمتش. الأمر المتأخر بيفضل ظاهر — ده بالظبط اللي محتاج يتشغل النهاردة.
 */
export function buildDailyWorkPlan(sqlite: Database.Database, workDate: string): SilkDailyPlanDto {
  if (!workDate) throw new Error('تاريخ الخطة مطلوب')

  const orders = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.status, po.qty,
              po.start_date AS startDate, po.due_date AS dueDate, c.name AS customerName,
              COALESCE(sod.design_name, '') AS designName,
              COALESCE(sod.product_name, '') AS productName,
              COALESCE(sod.press_type, 'manual_carousel') AS pressType,
              COALESCE(sod.fabric_type, 'cotton') AS fabricType,
              COALESCE(sod.priority, 'normal') AS priority,
              COALESCE(sod.curing_temp_c, 0) AS curingTempC,
              COALESCE(sod.curing_time_sec, 0) AS curingTimeSec,
              COALESCE(sod.squeegee_notes, '') AS squeegeeNotes,
              COALESCE((
                SELECT SUM(sl.good_qty + sl.defect_qty) FROM silk_stage_logs sl
                WHERE sl.production_order_id = po.id
              ), 0) AS printedQty
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       LEFT JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.department = 'silk_screen'
         AND po.status NOT IN ('draft', 'cancelled', 'completed', 'delivered')
         AND COALESCE(po.start_date, '') <= ?
       ORDER BY CASE COALESCE(sod.priority, 'normal')
                  WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END,
                COALESCE(po.due_date, '9999-12-31') ASC,
                po.id ASC`
    )
    .all(workDate) as Array<{
    id: number
    orderNumber: string
    status: string
    qty: number
    startDate: string
    dueDate: string
    customerName: string
    designName: string
    productName: string
    pressType: string
    fabricType: string
    priority: string
    curingTempC: number
    curingTimeSec: number
    squeegeeNotes: string
    printedQty: number
  }>

  const colorsStmt = sqlite.prepare(
    `SELECT oc.color_name AS colorName, oc.hex_code AS hexCode,
            oc.is_underbase AS isUnderbase, oc.mesh_count AS meshCount,
            oc.screen_mode AS screenMode, oc.planned_ink_g AS plannedInkG,
            oc.flash_after AS flashAfter, oc.notes,
            COALESCE(s.code, '') AS screenCode,
            COALESCE(t.name, '') AS inkTypeName,
            COALESCE(r.name, '') AS recipeName
     FROM silk_order_colors oc
     LEFT JOIN silk_screens s ON s.id = oc.screen_id
     LEFT JOIN silk_ink_types t ON t.id = oc.ink_type_id
     LEFT JOIN silk_color_recipes r ON r.id = oc.recipe_id
     WHERE oc.production_order_id = ?
     ORDER BY oc.is_underbase DESC, oc.sort_order ASC`
  )

  const positionsStmt = sqlite.prepare(
    `SELECT position_type AS positionType, width_cm AS widthCm, height_cm AS heightCm
     FROM silk_order_positions WHERE production_order_id = ? ORDER BY id ASC`
  )

  const notesStmt = sqlite.prepare(
    `SELECT note_text AS noteText FROM silk_order_notes
     WHERE production_order_id = ? ORDER BY id DESC LIMIT 3`
  )

  const planOrders: SilkDailyPlanOrderDto[] = orders.map((order) => {
    const colors = (colorsStmt.all(order.id) as Array<{
      colorName: string
      hexCode: string
      isUnderbase: number
      meshCount: number
      screenMode: string
      plannedInkG: number
      flashAfter: number
      notes: string
      screenCode: string
      inkTypeName: string
      recipeName: string
    }>).map((c) => ({
      colorName: c.colorName,
      hexCode: c.hexCode,
      isUnderbase: Boolean(c.isUnderbase),
      meshCount: c.meshCount,
      screenCode: c.screenCode,
      screenMode: c.screenMode,
      inkTypeName: c.inkTypeName,
      recipeName: c.recipeName,
      plannedInkG: c.plannedInkG,
      flashAfter: Boolean(c.flashAfter),
      notes: c.notes
    }))

    const positions = (positionsStmt.all(order.id) as Array<{
      positionType: string
      widthCm: number
      heightCm: number
    }>).map((p) => `${POSITION_LABELS[p.positionType] ?? p.positionType} ${p.widthCm}×${p.heightCm}`)

    const notes = (notesStmt.all(order.id) as Array<{ noteText: string }>).map((n) => n.noteText)

    const printedQty = Number(order.printedQty ?? 0)
    const plannedInkG = colors.reduce((sum, c) => sum + c.plannedInkG, 0)
    const screenCodes = new Set(colors.map((c) => c.screenCode).filter((code) => code !== ''))

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      status: order.status,
      priority: order.priority,
      dueDate: order.dueDate,
      qty: order.qty,
      printedQty,
      remainingQty: Math.max(0, order.qty - printedQty),
      pressType: order.pressType,
      fabricType: order.fabricType,
      designName: order.designName,
      productName: order.productName,
      curingTempC: order.curingTempC,
      curingTimeSec: order.curingTimeSec,
      squeegeeNotes: order.squeegeeNotes,
      positions,
      colors,
      plannedInkG,
      screenCount: screenCodes.size > 0 ? screenCodes.size : colors.length,
      notes
    }
  })

  return {
    workDate,
    orders: planOrders,
    totals: {
      orders: planOrders.length,
      remainingQty: planOrders.reduce((sum, o) => sum + o.remainingQty, 0),
      plannedInkG: planOrders.reduce((sum, o) => sum + o.plannedInkG, 0),
      screens: planOrders.reduce((sum, o) => sum + o.screenCount, 0),
      colors: planOrders.reduce((sum, o) => sum + o.colors.length, 0)
    }
  }
}

const PRIORITY_LABELS: Record<string, string> = {
  critical: 'عاجل جدًا',
  urgent: 'عاجل',
  normal: 'عادي'
}

/** ورقة A4 واحدة: ملخص الأوامر فوق، وتحتها جدول ألوان وشبلونات لكل أمر. */
export function renderDailyWorkPlanHtml(
  plan: SilkDailyPlanDto,
  company: PrintCompany
): string {
  if (plan.orders.length === 0) {
    return renderPrintShell({
      title: 'خطة التشغيل اليومية — السلك سكرين',
      subtitle: plan.workDate,
      meta: [['التاريخ', plan.workDate]],
      bodyHtml: '<p class="note">لا توجد أوامر سلك سكرين مفتوحة لهذا اليوم.</p>',
      company,
      docCode: 'SILK-DAILY-PLAN'
    })
  }

  const summaryRows: string[][] = [
    ['#', 'الأمر', 'العميل', 'التسليم', 'المطلوب', 'المطبوع', 'المتبقي', 'ألوان', 'شبلونات', 'حبر (جم)'],
    ...plan.orders.map((order, index) => [
      String(index + 1),
      order.orderNumber,
      order.customerName,
      order.dueDate,
      String(order.qty),
      String(order.printedQty),
      String(order.remainingQty),
      String(order.colors.length),
      String(order.screenCount),
      String(order.plannedInkG)
    ]),
    [
      '',
      'الإجمالي',
      '',
      '',
      String(plan.totals.remainingQty),
      '',
      String(plan.totals.remainingQty),
      String(plan.totals.colors),
      String(plan.totals.screens),
      String(plan.totals.plannedInkG)
    ]
  ]

  const sections = plan.orders
    .map((order, index) => {
      const head = [
        `${index + 1}. ${printText(order.orderNumber)} — ${printText(order.customerName)}`,
        order.priority !== 'normal'
          ? `<span style="color:#b91c1c;font-weight:700">${escapeHtml(PRIORITY_LABELS[order.priority] ?? order.priority)}</span>`
          : ''
      ]
        .filter(Boolean)
        .join(' ')

      const facts: string[] = [
        `التسليم: ${order.dueDate || '—'}`,
        `المتبقي: ${order.remainingQty} من ${order.qty}`,
        order.positions.length > 0 ? `المواضع: ${order.positions.join(' / ')}` : '',
        order.designName ? `التصميم: ${order.designName}` : '',
        order.productName ? `المنتج: ${order.productName}` : '',
        order.curingTempC > 0 ? `التجفيف: ${order.curingTempC}° لمدة ${order.curingTimeSec} ثانية` : '',
        order.squeegeeNotes ? `السكويجي: ${order.squeegeeNotes}` : ''
      ].filter(Boolean)

      const colorTable =
        order.colors.length > 0
          ? printTable([
              ['#', 'اللون', 'نوع الحبر', 'الوصفة', 'الشبلونة', 'المش', 'حبر مخطط (جم)', 'فلاش'],
              ...order.colors.map((color, colorIndex) => [
                String(colorIndex + 1),
                `${color.isUnderbase ? '(تحتية) ' : ''}${color.colorName}`,
                color.inkTypeName || '—',
                color.recipeName || '—',
                color.screenCode || (color.screenMode === 'reuse' ? 'إعادة استخدام' : 'جديدة'),
                String(color.meshCount),
                String(color.plannedInkG),
                color.flashAfter ? 'نعم' : 'لا'
              ])
            ])
          : '<p class="note">مفيش ألوان مسجلة على الأمر — راجع كارت الأمر قبل التشغيل.</p>'

      const notesHtml =
        order.notes.length > 0
          ? `<p class="note">ملاحظات: ${order.notes.map((note) => escapeHtml(note)).join(' · ')}</p>`
          : ''

      return `<div class="no-split" style="margin-bottom:14px">
        <h2>${head}</h2>
        <p class="note">${facts.map((fact) => escapeHtml(fact)).join(' — ')}</p>
        ${colorTable}
        ${notesHtml}
      </div>`
    })
    .join('')

  const body = `
    <h2>ملخص أوامر اليوم</h2>
    ${printTable(summaryRows, { footRows: 1 })}
    <p class="note">الترتيب حسب الأهمية ثم أقرب تسليم. المتبقي = الكمية المطلوبة ناقص اللي اتسجل طبعه على الأمر.</p>
    ${sections}
  `

  return renderPrintShell({
    title: 'خطة التشغيل اليومية — السلك سكرين',
    subtitle: plan.workDate,
    meta: [
      ['التاريخ', plan.workDate],
      ['أوامر', String(plan.totals.orders)],
      ['إجمالي المتبقي', `${plan.totals.remainingQty} قطعة`]
    ],
    bodyHtml: body,
    company,
    docCode: 'SILK-DAILY-PLAN'
  })
}
