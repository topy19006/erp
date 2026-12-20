import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { captureOrderCostSnapshot } from '@main/modules/costing/service'
import {
  computePaymentTermLines,
  getPaymentTerms,
  parsePaymentTermsSetting
} from './paymentTerms'
import { writeFile } from 'fs/promises'
import { canViewCostAndProfit, type Department, type UserRole } from '@shared/constants'
import type {
  CostLineDto,
  ProductionOrderDetailsDto,
  ProductionOrderDto,
  ProductionStatus,
  ProfitabilityMetricsDto,
  SewingMode
} from '@shared/contracts'
import { MONEY_SCALE, fromMoneyInt, toMoneyInt } from '@shared/money'
import { code128Svg } from '@shared/code128'
import { orderCardCode } from '@shared/orderBarcode'
import { writeAuditLog } from '@main/services/audit'
import { getCompanyBranding } from '@main/modules/system/service'

export interface CostingResult {
  estimatedCostInt: number
  sellingPriceInt: number
  profitInt: number
  profitMarginPctInt: number // x10000
  profitability: ProfitabilityMetricsDto
  lines: Array<{
    category: string
    description: string
    estimatedInt: number
  }>
}

export interface CostingStrategy<Input, Result extends CostingResult = CostingResult> {
  readonly department: Department
  calculate(input: Input): Result
}

/**
 * Shared Production State Machine:
 * new -> in_progress -> completed -> delivered
 * (+ cancelled from any non-delivered state)
 */
export const VALID_STATUS_TRANSITIONS: Record<ProductionStatus, readonly ProductionStatus[]> = {
  draft: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled'],
  new: ['confirmed', 'in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: []
}

export function assertValidStatusTransition(
  current: ProductionStatus,
  next: ProductionStatus
): void {
  const allowed = VALID_STATUS_TRANSITIONS[current]
  if (!allowed.includes(next)) {
    throw new Error(`انتقال غير مسموح لحالة الأمر: ${current} → ${next}`)
  }
}

export function computeProfitAndMargin(
  sellingPriceInt: number,
  costInt: number
): { profitInt: number; profitMarginPctInt: number } {
  const profitInt = sellingPriceInt - costInt
  if (sellingPriceInt <= 0) {
    return {
      profitInt,
      profitMarginPctInt: profitInt < 0 ? -100 * MONEY_SCALE : 0
    }
  }
  const marginPct = fromMoneyInt(profitInt)
    .div(fromMoneyInt(sellingPriceInt))
    .times(100)
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  return { profitInt, profitMarginPctInt: marginPct }
}

/**
 * Compute per-unit cost, break-even price, and recommended selling prices at 20/30/40/50% margins
 * matching the reference ERP calculations (no early intermediate rounding).
 */
export function computeProfitabilityMetrics(params: {
  qty: number
  estimatedCostInt: number
  sellingPriceInt: number
  profitInt: number
  profitMarginPctInt: number
  lowMarginThresholdPct: number
}): ProfitabilityMetricsDto {
  const { qty, estimatedCostInt, sellingPriceInt, profitInt, profitMarginPctInt, lowMarginThresholdPct } = params
  if (qty <= 0) {
    return {
      unitCostInt: 0,
      profitPerPieceInt: 0,
      breakEvenPriceInt: 0,
      recommendedPrice20Int: 0,
      recommendedPrice30Int: 0,
      recommendedPrice40Int: 0,
      recommendedPrice50Int: 0,
      isLoss: false,
      isLowMargin: false,
      lowMarginThresholdPct
    }
  }

  const qtyDec = new Decimal(qty)
  const totalCost = fromMoneyInt(estimatedCostInt)
  const totalSelling = fromMoneyInt(sellingPriceInt)
  const unitCost = totalCost.div(qtyDec)
  const unitSelling = totalSelling.div(qtyDec)

  const toInt = (d: Decimal) =>
    d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

  const unitCostInt = toInt(unitCost)
  const profitPerPieceInt = toInt(unitSelling.minus(unitCost))
  const marginPct = fromMoneyInt(profitMarginPctInt).toNumber()
  const isLoss = profitInt < 0
  const isLowMargin = !isLoss && marginPct < lowMarginThresholdPct

  const recPrice = (divisor: number) =>
    unitCost.gt(0) ? toInt(unitCost.div(divisor)) : 0

  return {
    unitCostInt,
    profitPerPieceInt,
    breakEvenPriceInt: unitCostInt,
    recommendedPrice20Int: recPrice(0.8),
    recommendedPrice30Int: recPrice(0.7),
    recommendedPrice40Int: recPrice(0.6),
    recommendedPrice50Int: recPrice(0.5),
    isLoss,
    isLowMargin,
    lowMarginThresholdPct
  }
}

export function createProductionOrderWithStrategy<Input>(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  params: {
    orderNumber: string
    customerId: number
    startDate: string
    dueDate: string
    qty: number
    strategy: CostingStrategy<Input>
    input: Input
    insertDetails: (productionOrderId: number) => void
  }
): ProductionOrderDto {
  const result = params.strategy.calculate(params.input)
  const nowIso = new Date().toISOString()

  const orderId = sqlite.transaction(() => {
    const info = sqlite
      .prepare(
        `INSERT INTO production_orders (
          order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int,
          created_at
        ) VALUES (?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.orderNumber,
        params.customerId,
        params.strategy.department,
        params.startDate,
        params.dueDate,
        params.qty,
        result.estimatedCostInt,
        result.estimatedCostInt,
        result.sellingPriceInt,
        result.profitInt,
        result.profitMarginPctInt,
        nowIso
      )

    const id = Number(info.lastInsertRowid)

    // شروط الدفع الافتراضية من الإعدادات (30/40/30) على كل أمر جديد
    const termsSetting = (
      sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'payment_terms_default'`).get() as
        | { value: string }
        | undefined
    )?.value
    const defaultTerms = parsePaymentTermsSetting(termsSetting)
    sqlite
      .prepare(
        `UPDATE production_orders SET deposit_pct_int = ?, mid_pct_int = ?, final_pct_int = ? WHERE id = ?`
      )
      .run(defaultTerms.depositPctInt, defaultTerms.midPctInt, defaultTerms.finalPctInt, id)

    const insertLine = sqlite.prepare(
      `INSERT INTO order_cost_lines (production_order_id, category, description, estimated_int, actual_int)
       VALUES (?, ?, ?, ?, ?)`
    )
    for (const line of result.lines) {
      insertLine.run(id, line.category, line.description, line.estimatedInt, line.estimatedInt)
    }

    params.insertDetails(id)

    captureOrderCostSnapshot(sqlite, id, actorUserId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_PRODUCTION_ORDER',
      tableName: 'production_orders',
      recordId: String(id),
      newValue: {
        orderNumber: params.orderNumber,
        department: params.strategy.department,
        qty: params.qty
      }
    })

    return id
  })()

  const orders = listProductionOrders(sqlite, role, params.strategy.department)
  const created = orders.find((o) => o.id === orderId)
  if (!created) throw new Error('تعذر استرجاع أمر الإنتاج بعد الحفظ')
  return created
}

export function listProductionOrders(
  sqlite: Database.Database,
  role: UserRole,
  department?: Department
): ProductionOrderDto[] {
  const showCost = canViewCostAndProfit(role)
  const deptFilter = department ? 'AND po.department = ?' : ''
  const params = department ? [department] : []

  const rows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              c.name AS customerName, po.department, po.status,
              po.start_date AS startDate, po.due_date AS dueDate, po.qty,
              po.estimated_cost_int AS estimatedCostInt, po.actual_cost_int AS actualCostInt,
              po.selling_price_int AS sellingPriceInt,
              -- الربح بيتحسب من السعر ناقص التكلفة الفعلية (أو التقديرية لو الفعلية لسه فاضية)،
              -- مش من العمود المخزّن: العمود ده بيفضل صفر للأوامر الجديدة وبيبقى قديم
              -- لما التكلفة تتغير، فالأمر كان بيطلع «ربح ٠.٠٠» والتكلفة والسعر مختلفين.
              (po.selling_price_int -
                COALESCE(NULLIF(po.actual_cost_int, 0), po.estimated_cost_int)) AS profitInt,
              po.profit_margin_pct_int AS profitMarginPctInt,
              sod.garment_model AS garmentModel, sod.mode AS sewingMode
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       LEFT JOIN sewing_order_details sod ON sod.production_order_id = po.id
       WHERE po.deleted_at IS NULL AND po.archived_at IS NULL ${deptFilter}
       ORDER BY po.id DESC`
    )
    .all(...params) as Array<{
    id: number
    orderNumber: string
    customerId: number
    customerName: string
    department: Department
    status: ProductionStatus
    startDate: string
    dueDate: string
    qty: number
    estimatedCostInt: number
    actualCostInt: number
    sellingPriceInt: number
    profitInt: number
    profitMarginPctInt: number
    garmentModel: string | null
    sewingMode: SewingMode | null
  }>

  return rows.map((r) => ({
    id: r.id,
    orderNumber: r.orderNumber,
    customerId: r.customerId,
    customerName: r.customerName,
    department: r.department,
    status: r.status,
    startDate: r.startDate,
    dueDate: r.dueDate,
    qty: r.qty,
    estimatedCostInt: showCost ? r.estimatedCostInt : null,
    actualCostInt: showCost ? r.actualCostInt : null,
    sellingPriceInt: r.sellingPriceInt,
    // الربح مش معروف قبل ما التكلفة الفعلية تتحمل على الأمر: صفر هنا معناه
    // «ربح صفر» وده رقم غلط، فبنرجّع null + علم إن التكلفة لسه ماتحسبتش.
    profitInt: showCost && r.actualCostInt > 0 ? r.profitInt : null,
    profitMarginPctInt: showCost && r.actualCostInt > 0 ? r.profitMarginPctInt : null,
    profitKnown: showCost && r.actualCostInt > 0,
    garmentModel: r.garmentModel ?? undefined,
    sewingMode: r.sewingMode ?? undefined
  }))
}

export function transitionProductionOrderStatus(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  orderId: number,
  nextStatus: ProductionStatus
): ProductionOrderDto {
  const current = sqlite
    .prepare(`SELECT status, department FROM production_orders WHERE id = ? AND deleted_at IS NULL`)
    .get(orderId) as { status: ProductionStatus; department: Department } | undefined

  if (!current) {
    throw new Error('أمر الإنتاج غير موجود')
  }

  assertValidStatusTransition(current.status, nextStatus)

  sqlite.prepare(`UPDATE production_orders SET status = ? WHERE id = ?`).run(nextStatus, orderId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'TRANSITION_ORDER_STATUS',
    tableName: 'production_orders',
    recordId: String(orderId),
    oldValue: { status: current.status },
    newValue: { status: nextStatus }
  })

  const updated = listProductionOrders(sqlite, role).find((o) => o.id === orderId)
  if (!updated) throw new Error('تعذر استرجاع الأمر')
  return updated
}

export function redactCostLines(
  lines: Array<{ category: string; description: string; estimatedInt: number; actualInt?: number }>,
  role: UserRole
): CostLineDto[] {
  const showCost = canViewCostAndProfit(role)
  return lines.map((l) => ({
    category: l.category,
    description: l.description,
    estimatedInt: showCost ? l.estimatedInt : null,
    actualInt: showCost ? (l.actualInt ?? l.estimatedInt) : null
  }))
}

export function getProductionOrderDetails(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): ProductionOrderDetailsDto {
  const order = listProductionOrders(sqlite, role).find((o) => o.id === orderId)
  if (!order) throw new Error('أمر الإنتاج غير موجود')

  const rawLines = sqlite
    .prepare(
      `SELECT category, description, estimated_int AS estimatedInt, actual_int AS actualInt
       FROM order_cost_lines WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    category: string
    description: string
    estimatedInt: number
    actualInt: number
  }>

  let summaryLabel = order.garmentModel ?? ''
  if (order.department === 'silk_screen') {
    const silk = sqlite
      .prepare(`SELECT design_name AS designName, color_count AS colorCount FROM silkscreen_order_details WHERE production_order_id = ?`)
      .get(orderId) as { designName: string; colorCount: number } | undefined
    if (silk) summaryLabel = `${silk.designName} (${silk.colorCount} ألوان)`
  } else if (order.department === 'dtf') {
    const dtf = sqlite
      .prepare(`SELECT job_name AS jobName, roll_width_cm AS rollWidthCm FROM dtf_order_details WHERE production_order_id = ?`)
      .get(orderId) as { jobName: string; rollWidthCm: number } | undefined
    if (dtf) summaryLabel = `${dtf.jobName} (${dtf.rollWidthCm} سم)`
  }

  return {
    order,
    costLines: redactCostLines(rawLines, role),
    summaryLabel
  }
}

export function updateProductionOrderActualCost(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  orderId: number,
  actualCostEgp: number
): ProductionOrderDto {
  const row = sqlite
    .prepare(
      `SELECT actual_cost_int AS actualCostInt, selling_price_int AS sellingPriceInt
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(orderId) as { actualCostInt: number; sellingPriceInt: number } | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')

  const actualCostInt = toMoneyInt(actualCostEgp)
  const { profitInt, profitMarginPctInt } = computeProfitAndMargin(row.sellingPriceInt, actualCostInt)

  sqlite
    .prepare(
      `UPDATE production_orders
       SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ?
       WHERE id = ?`
    )
    .run(actualCostInt, profitInt, profitMarginPctInt, orderId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE_ACTUAL_COST',
    tableName: 'production_orders',
    recordId: String(orderId),
    oldValue: { actualCostInt: row.actualCostInt },
    newValue: { actualCostInt, profitInt }
  })

  const updated = listProductionOrders(sqlite, role).find((o) => o.id === orderId)
  if (!updated) throw new Error('تعذر استرجاع الأمر')
  return updated
}

export async function printProductionJobCardPdf(
  sqlite: Database.Database,
  orderId: number,
  filePath: string
): Promise<void> {
  const row = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber, po.department, po.status,
              po.start_date AS startDate, po.due_date AS dueDate, po.qty,
              c.name AS customerName
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ? AND po.deleted_at IS NULL`
    )
    .get(orderId) as
    | {
        orderNumber: string
        department: Department
        status: ProductionStatus
        startDate: string
        dueDate: string
        qty: number
        customerName: string
      }
    | undefined
  if (!row) throw new Error('أمر الإنتاج غير موجود')

  let specRows = ''
  if (row.department === 'silk_screen') {
    const s = sqlite
      .prepare(`SELECT design_name AS designName, color_count AS colorCount FROM silkscreen_order_details WHERE production_order_id = ?`)
      .get(orderId) as { designName: string; colorCount: number } | undefined
    if (s) {
      specRows = `<tr><th>اسم التصميم</th><td>${s.designName}</td><th>عدد الألوان</th><td>${s.colorCount}</td></tr>`
    }
  } else if (row.department === 'dtf') {
    const d = sqlite
      .prepare(`SELECT job_name AS jobName, roll_width_cm AS rollWidthCm FROM dtf_order_details WHERE production_order_id = ?`)
      .get(orderId) as { jobName: string; rollWidthCm: number } | undefined
    if (d) {
      specRows = `<tr><th>اسم التشغيلة</th><td>${d.jobName}</td><th>عرض الرول</th><td>${d.rollWidthCm} سم</td></tr>`
    }
  } else {
    const sew = sqlite
      .prepare(`SELECT garment_model AS garmentModel, mode FROM sewing_order_details WHERE production_order_id = ?`)
      .get(orderId) as { garmentModel: string; mode: string } | undefined
    if (sew) {
      specRows = `<tr><th>الموديل</th><td>${sew.garmentModel}</td><th>نوع التشغيل</th><td>${sew.mode === 'own' ? 'إنتاج خاص' : 'تشغيل للغير CMT'}</td></tr>`
    }
  }

  const jobCardBrand =
    getCompanyBranding(sqlite).companyName.trim() || 'اسم الشركة غير مُعرَّف في الإعدادات'
  const deptMap: Record<Department, string> = {
    silk_screen: 'سلك سكرين حرير',
    dtf: 'طباعة DTF',
    sewing_own: 'خياطة (إنتاج خاص)',
    sewing_cmt: 'خياطة (CMT)',
    lc: 'قسم القص والنقش'
  }
  // الكارت بيتطبع للورشة، فالحالة لازم تكون عربي مش قيمة إنجليزي خام.
  const statusMap: Record<string, string> = {
    new: 'جديد',
    draft: 'مسودة',
    approved: 'معتمد',
    in_progress: 'تحت التشغيل',
    completed: 'منتهي',
    delivered: 'تم التسليم',
    cancelled: 'ملغي'
  }

  // شروط الدفع وشرط فحص الجودة بيتطبعوا على كارت التشغيل كمان (الكارت نفسه بدون أسعار)
  const sellingTotalInt =
    (sqlite
      .prepare(`SELECT selling_price_int AS v FROM production_orders WHERE id = ?`)
      .get(orderId) as { v: number } | undefined)?.v ?? 0
  const terms = getPaymentTerms(sqlite, orderId)
  const termsRows = computePaymentTermLines(sellingTotalInt, terms)
    .map((l) => `<tr><th>${l.label}</th><td>${(l.pctInt / 10000).toFixed(0)}%</td></tr>`)
    .join('')
  const termsBlock = `<table>
    <tr><th colspan="2">شروط الدفع المرحلية</th><th colspan="2">شرط الاستلام</th></tr>
    ${termsRows}
    <tr><th colspan="2">مجموع النسب</th><td colspan="2">${(terms.totalPctInt / 10000).toFixed(0)}%</td></tr>
    <tr><td colspan="4"><strong>شرط فحص الجودة:</strong> ${terms.qualityClause}</td></tr>
  </table>`

  // باركود كارت الأمر (حل 20): المشرف بيمسح الكارت على شاشة أرض الورشة
  // بدل ما يدور على الأمر في القائمة ويكتب الكميات من الأول.
  let barcodeBlock = ''
  try {
    const svg = code128Svg(orderCardCode(row.orderNumber), {
      height: 52,
      moduleWidth: 2,
      caption: row.orderNumber
    })
    barcodeBlock = `<div class="barcode-box">${svg}<div class="barcode-hint">امسح الكود ده من شاشة أرض الورشة لتسجيل الإنتاج والمراحل</div></div>`
  } catch {
    barcodeBlock = `<div class="barcode-box"><div class="barcode-hint">رقم الأمر مش قابل للطباعة كباركود — سجّل الإنتاج باختيار الأمر من القائمة</div></div>`
  }

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: 'Cairo', 'Tahoma', sans-serif; color: #191c1e; direction: rtl; font-size: 13px; }
    .hdr { border-bottom: 3px solid #00288e; padding-bottom: 10px; margin-bottom: 16px; display: flex; justify-content: space-between; }
    .title { font-size: 20px; font-weight: 700; color: #00288e; }
    .sub { color: #565e74; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: right; }
    th { background: #f1f5f9; width: 22%; }
    .sign-box { margin-top: 28px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; }
    .sign { border: 1px dashed #94a3b8; padding: 16px; height: 70px; border-radius: 6px; font-weight: 700; color: #475569; }
    .barcode-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-top: 12px; text-align: center; }
    .barcode-hint { font-size: 11px; color: #565e74; margin-top: 4px; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="title">بطاقة أمر تشغيل إنتاجي (Job Card)</div>
      <div class="sub">${jobCardBrand} — نسخة صالة الإنتاج (بدون أسعار)</div>
    </div>
    <div style="text-align:left">
      <div style="font-size:18px;font-weight:700">${row.orderNumber}</div>
      <div class="sub">${new Date().toISOString().slice(0, 10)}</div>
    </div>
  </div>
  <table>
    <tr><th>العميل</th><td>${row.customerName}</td><th>القسم</th><td>${deptMap[row.department]}</td></tr>
    <tr><th>الكمية المطلوبة</th><td><strong>${row.qty}</strong> قطعة</td><th>تاريخ التسليم</th><td><strong>${row.dueDate}</strong></td></tr>
    <tr><th>تاريخ البدء</th><td>${row.startDate}</td><th>الحالة</th><td>${statusMap[row.status] ?? row.status}</td></tr>
    ${specRows}
  </table>
  ${barcodeBlock}
  ${termsBlock}
  <div class="sign-box">
    <div class="sign">مسؤول القص / التجهيز</div>
    <div class="sign">مشرف خط الإنتاج / الطباعة</div>
    <div class="sign">مراقب الجودة والتسليم</div>
  </div>
</body>
</html>`

  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}
