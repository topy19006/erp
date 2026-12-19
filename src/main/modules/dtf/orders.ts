import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { captureOrderCostSnapshot } from '@main/modules/costing/service'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { MONEY_SCALE, multiplyQtyByMoney, toMoneyInt, toQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { executeInventoryOperation } from '@main/modules/inventory/service'
import {
  buildDtfEngineInputFromDb,
  calculateDtfCost,
  type DtfEngineOutput,
  type DtfQualityMode
} from './costEngine'
import { postDtfCompletion, postDtfMaterialIssueToWip } from './postings'

export type DtfOrderStatus =
  | 'draft'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'delivered'
  | 'cancelled'

const ALLOWED_TRANSITIONS: Record<DtfOrderStatus, DtfOrderStatus[]> = {
  draft: ['approved', 'cancelled'],
  approved: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['delivered'],
  delivered: [],
  cancelled: []
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function nextDtfOrderNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(order_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM production_orders
       WHERE order_number LIKE ?`
    )
    .get(`DTF-${yr}-%`) as { nextSeq: number }
  return `DTF-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export interface CreateDtfOrderV2Input {
  serviceType: 'film_only' | 'pressing'
  sourceType: 'internal_sewing' | 'external'
  sewingOrderId?: number | null
  customerId: number
  jobName: string
  printerId?: number | null
  qualityMode: DtfQualityMode
  whiteInkMode: boolean
  priority: 'normal' | 'urgent' | 'critical'
  shiftName: string
  supervisorName: string
  startDate: string
  dueDate: string
  isRush: boolean
  isSpecialFilm: boolean
  sellingPriceTotal: number
  approveImmediately: boolean
  pressTempC?: number
  pressSeconds?: number
  pressPressure?: string
  designs: Array<{
    designName: string
    imagePath: string
    widthCm: number
    heightCm: number
    qty: number
    allowRotation: boolean
    customerApproved: boolean
    notes: string
  }>
  garments?: Array<{
    garmentType: string
    fabricType: string
    size: string
    garmentColor: string
    garmentHex?: string
    qty: number
    blanksSource: 'own' | 'customer'
    blankItemId?: number | null
  }>
}

export function createDtfOrderV2(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: CreateDtfOrderV2Input
) {
  if (input.designs.length === 0) throw new Error('يجب إدخال تصميم واحد على الأقل')
  const totalDesignQty = input.designs.reduce((acc, d) => acc + d.qty, 0)
  const totalQty =
    input.serviceType === 'pressing' && input.garments && input.garments.length > 0
      ? input.garments.reduce((acc, g) => acc + g.qty, 0)
      : totalDesignQty

  const ownGarment = input.garments?.find((g) => g.blanksSource === 'own' && g.blankItemId)
  const engineInput = buildDtfEngineInputFromDb(sqlite, {
    printerId: input.printerId ?? null,
    qualityMode: input.qualityMode,
    includePressing: input.serviceType === 'pressing',
    blanksSource: ownGarment ? 'own' : 'customer',
    blankItemId: ownGarment?.blankItemId ?? null,
    isRush: input.isRush,
    isSpecialFilm: input.isSpecialFilm,
    sellingPriceTotal: input.sellingPriceTotal,
    designs: input.designs.map((d, idx) => ({
      designKey: `D${idx + 1}`,
      orderRef: 'NEW',
      name: d.designName,
      widthCm: d.widthCm,
      heightCm: d.heightCm,
      qty: d.qty,
      allowRotation: d.allowRotation
    }))
  })
  const calc = calculateDtfCost(engineInput)

  const tx = sqlite.transaction(() => {
    const orderNumber = nextDtfOrderNumber(sqlite, Number(input.startDate.slice(0, 4)))
    const status: DtfOrderStatus = input.approveImmediately ? 'approved' : 'draft'
    const now = new Date().toISOString()

    const poInfo = sqlite
      .prepare(
        `INSERT INTO production_orders
         (order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES (?, ?, 'dtf', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .run(
        orderNumber,
        input.customerId,
        status,
        input.startDate,
        input.dueDate,
        totalQty,
        calc.estimatedCostInt,
        calc.sellingPriceInt,
        calc.profitInt,
        calc.profitMarginPctInt,
        now
      )
    const orderId = Number(poInfo.lastInsertRowid)

    const snapshotJson = input.approveImmediately ? JSON.stringify(calc) : '{}'

    sqlite
      .prepare(
        `INSERT INTO dtf_order_details (
          production_order_id, job_name, roll_width_cm, linear_meters_int,
          film_price_per_meter_int, powder_cost_per_meter_int, ink_cost_per_meter_int, waste_pct_int,
          service_type, source_type, sewing_order_id, printer_id, quality_mode, white_ink_mode,
          priority, shift_name, supervisor_name, estimated_snapshot_json, has_actual_data,
          press_temp_c, press_seconds, press_pressure
        ) VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .run(
        orderId,
        input.jobName,
        engineInput.rollWidthCm,
        toQtyInt(calc.grossFilmLengthM),
        toMoneyInt(engineInput.defectRatePct),
        input.serviceType,
        input.sourceType,
        input.sewingOrderId ?? null,
        input.printerId ?? 1,
        input.qualityMode,
        input.whiteInkMode ? 1 : 0,
        input.priority,
        input.shiftName,
        input.supervisorName,
        snapshotJson,
        input.pressTempC ?? getSettingNum(sqlite, 'dtf_default_press_temp_c', 160),
        input.pressSeconds ?? getSettingNum(sqlite, 'dtf_default_press_seconds', 15),
        input.pressPressure ?? 'ضغط متوسط'
      )

    const insDes = sqlite.prepare(
      `INSERT INTO dtf_order_designs
       (production_order_id, design_name, image_path, width_cm, height_cm, qty, allow_rotation, customer_approved, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const d of input.designs) {
      insDes.run(
        orderId,
        d.designName,
        d.imagePath,
        d.widthCm,
        d.heightCm,
        d.qty,
        d.allowRotation ? 1 : 0,
        d.customerApproved ? 1 : 0,
        d.notes
      )
    }

    if (input.garments && input.garments.length > 0) {
      const insGar = sqlite.prepare(
        `INSERT INTO dtf_order_garments
         (production_order_id, garment_type, fabric_type, size, garment_color, garment_hex, qty, blanks_source, blank_item_id, issued_qty)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      for (const g of input.garments) {
        insGar.run(
          orderId,
          g.garmentType,
          g.fabricType,
          g.size,
          g.garmentColor,
          g.garmentHex ?? '#111827',
          g.qty,
          g.blanksSource,
          g.blankItemId ?? null
        )
      }
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'production_orders',
      recordId: String(orderId),
      newValue: { orderNumber, status, totalQty }
    })

    captureOrderCostSnapshot(sqlite, orderId, actorUserId)

    return getDtfOrderDetailV2(sqlite, role, orderId)
  })

  return tx()
}

export function listDtfOrdersV2(sqlite: Database.Database, role: UserRole) {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              c.name AS customerName, po.status, po.start_date AS startDate,
              po.due_date AS dueDate, po.qty,
              po.estimated_cost_int AS estimatedCostInt,
              po.actual_cost_int AS actualCostInt,
              po.selling_price_int AS sellingPriceInt,
              po.profit_int AS profitInt,
              po.profit_margin_pct_int AS profitMarginPctInt,
              dod.job_name AS jobName, dod.service_type AS serviceType,
              dod.source_type AS sourceType, dod.quality_mode AS qualityMode,
              dod.priority, dod.has_actual_data AS hasActualData
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN dtf_order_details dod ON dod.production_order_id = po.id
       WHERE po.department = 'dtf' AND po.deleted_at IS NULL
       ORDER BY po.id DESC`
    )
    .all() as Array<{
    id: number
    orderNumber: string
    customerId: number
    customerName: string
    status: DtfOrderStatus
    startDate: string
    dueDate: string
    qty: number
    estimatedCostInt: number
    actualCostInt: number
    sellingPriceInt: number
    profitInt: number
    profitMarginPctInt: number
    jobName: string
    serviceType: 'film_only' | 'pressing'
    sourceType: 'internal_sewing' | 'external'
    qualityMode: DtfQualityMode
    priority: 'normal' | 'urgent' | 'critical'
    hasActualData: number
  }>

  return rows.map((r) => ({
    ...r,
    hasActualData: Boolean(r.hasActualData),
    estimatedCostInt: showCost ? r.estimatedCostInt : null,
    actualCostInt: showCost && r.hasActualData ? r.actualCostInt : null,
    sellingPriceInt: showCost ? r.sellingPriceInt : null,
    profitInt: showCost ? r.profitInt : null,
    profitMarginPctInt: showCost ? r.profitMarginPctInt : null
  }))
}

export function getDtfOrderDetailV2(sqlite: Database.Database, role: UserRole, orderId: number) {
  const showCost = canViewCostAndProfit(role)
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              c.name AS customerName, po.status, po.start_date AS startDate,
              po.due_date AS dueDate, po.qty,
              po.estimated_cost_int AS estimatedCostInt,
              po.actual_cost_int AS actualCostInt,
              po.selling_price_int AS sellingPriceInt,
              po.profit_int AS profitInt,
              po.profit_margin_pct_int AS profitMarginPctInt,
              dod.job_name AS jobName, dod.service_type AS serviceType,
              dod.source_type AS sourceType, dod.sewing_order_id AS sewingOrderId,
              dod.printer_id AS printerId, dod.quality_mode AS qualityMode,
              dod.white_ink_mode AS whiteInkMode, dod.priority,
              dod.shift_name AS shiftName, dod.supervisor_name AS supervisorName,
              dod.estimated_snapshot_json AS estimatedSnapshotJson,
              dod.has_actual_data AS hasActualData, dod.cancel_reason AS cancelReason,
              dod.press_temp_c AS pressTempC, dod.press_seconds AS pressSeconds,
              dod.press_pressure AS pressPressure, dod.print_count AS printCount,
              dod.linear_meters_int AS linearMetersInt
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN dtf_order_details dod ON dod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        customerId: number
        customerName: string
        status: DtfOrderStatus
        startDate: string
        dueDate: string
        qty: number
        estimatedCostInt: number
        actualCostInt: number
        sellingPriceInt: number
        profitInt: number
        profitMarginPctInt: number
        jobName: string
        serviceType: 'film_only' | 'pressing'
        sourceType: 'internal_sewing' | 'external'
        sewingOrderId: number | null
        printerId: number | null
        qualityMode: DtfQualityMode
        whiteInkMode: number
        priority: 'normal' | 'urgent' | 'critical'
        shiftName: string
        supervisorName: string
        estimatedSnapshotJson: string
        hasActualData: number
        cancelReason: string
        pressTempC: number
        pressSeconds: number
        pressPressure: string
        printCount: number
        linearMetersInt: number
      }
    | undefined

  if (!row) throw new Error('أمر الـ DTF غير موجود')

  const designs = sqlite
    .prepare(
      `SELECT id, design_name AS designName, image_path AS imagePath, width_cm AS widthCm,
              height_cm AS heightCm, qty, allow_rotation AS allowRotation,
              customer_approved AS customerApproved, notes
       FROM dtf_order_designs WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    id: number
    designName: string
    imagePath: string
    widthCm: number
    heightCm: number
    qty: number
    allowRotation: number
    customerApproved: number
    notes: string
  }>

  const garments = sqlite
    .prepare(
      `SELECT id, garment_type AS garmentType, fabric_type AS fabricType, size,
              garment_color AS garmentColor, garment_hex AS garmentHex, qty,
              blanks_source AS blanksSource, blank_item_id AS blankItemId, issued_qty AS issuedQty
       FROM dtf_order_garments WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    id: number
    garmentType: string
    fabricType: string
    size: string
    garmentColor: string
    garmentHex: string
    qty: number
    blanksSource: 'own' | 'customer'
    blankItemId: number | null
    issuedQty: number
  }>

  return {
    ...row,
    whiteInkMode: Boolean(row.whiteInkMode),
    hasActualData: Boolean(row.hasActualData),
    estimatedCostInt: showCost ? row.estimatedCostInt : null,
    actualCostInt: showCost && row.hasActualData ? row.actualCostInt : null,
    sellingPriceInt: showCost ? row.sellingPriceInt : null,
    profitInt: showCost ? row.profitInt : null,
    profitMarginPctInt: showCost ? row.profitMarginPctInt : null,
    estimatedSnapshotJson: showCost ? row.estimatedSnapshotJson : '{}',
    designs: designs.map((d) => ({
      ...d,
      allowRotation: Boolean(d.allowRotation),
      customerApproved: Boolean(d.customerApproved)
    })),
    garments
  }
}

export function transitionDtfOrderStatus(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: { orderId: number; nextStatus: DtfOrderStatus; reason?: string }
) {
  const order = getDtfOrderDetailV2(sqlite, 'admin', input.orderId)
  const allowed = ALLOWED_TRANSITIONS[order.status] ?? []
  if (!allowed.includes(input.nextStatus)) {
    throw new Error(`انتقال الحالة غير مسموح من (${order.status}) إلى (${input.nextStatus})`)
  }
  if (input.nextStatus === 'cancelled' && !(input.reason ?? '').trim()) {
    throw new Error('يجب كتابة سبب الإلغاء')
  }

  const tx = sqlite.transaction(() => {
    if (input.nextStatus === 'in_progress') {
      const reqRow = sqlite
        .prepare(`SELECT value FROM app_settings WHERE key = 'dtf_require_print_sheet_fields'`)
        .get() as { value: string } | undefined
      if ((reqRow?.value ?? 'true') === 'true') {
        if (order.designs.length === 0 || order.qty <= 0) {
          throw new Error('لا يمكن بدء التنفيذ بدون تصاميم ومقاسات وكمية صالحة')
        }
      }
    }

    if (input.nextStatus === 'completed') {
      const actualInt = order.actualCostInt ?? 0
      if (actualInt > 0) {
        postDtfCompletion(sqlite, order.orderNumber, order.id, actualInt, order.sourceType)
      }
    }

    if (input.nextStatus === 'cancelled') {
      sqlite
        .prepare(
          `UPDATE dtf_order_details SET cancel_reason = ? WHERE production_order_id = ?`
        )
        .run(input.reason!.trim(), order.id)

      for (const g of order.garments) {
        if (g.issuedQty > 0 && g.blankItemId) {
          executeInventoryOperation(sqlite, actorUserId, role, {
            operation: 'return_from_order',
            itemId: g.blankItemId,
            locationCode: 'DTF',
            ownerType: g.blanksSource,
            ownerCustomerId: g.blanksSource === 'customer' ? order.customerId : null,
            qty: g.issuedQty,
            unitCost: 0,
            productionOrderId: order.id,
            deliveryNoteNo: '',
            reason: `إرجاع تيشيرتات عند إلغاء الأمر: ${input.reason}`,
            colorLot: '',
            paymentMethod: 'credit'
          })
          sqlite.prepare(`UPDATE dtf_order_garments SET issued_qty = 0 WHERE id = ?`).run(g.id)
        }
      }
    }

    sqlite
      .prepare(`UPDATE production_orders SET status = ? WHERE id = ?`)
      .run(input.nextStatus, order.id)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'STATUS_TRANSITION',
      tableName: 'production_orders',
      recordId: String(order.id),
      newValue: { from: order.status, to: input.nextStatus, reason: input.reason ?? '' }
    })
  })

  tx()
  return getDtfOrderDetailV2(sqlite, role, order.id)
}

export function deleteDtfOrder(sqlite: Database.Database, actorUserId: number, orderId: number): void {
  const issuedGar = (
    sqlite
      .prepare(
        `SELECT COALESCE(SUM(issued_qty), 0) AS qty FROM dtf_order_garments WHERE production_order_id = ?`
      )
      .get(orderId) as { qty: number }
  ).qty
  const movCnt = (
    sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM stock_movements WHERE production_order_id = ?`)
      .get(orderId) as { cnt: number }
  ).cnt

  if (issuedGar > 0 || movCnt > 0) {
    throw new Error('لا يمكن حذف أمر الـ DTF بعد صرف خامات')
  }

  sqlite
    .prepare(`UPDATE production_orders SET deleted_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), orderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE',
    tableName: 'production_orders',
    recordId: String(orderId),
    newValue: { deleted: true }
  })
}

export function issueDtfMaterial(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    orderId: number
    garmentId?: number | null
    itemId: number
    ownerType: 'own' | 'customer'
    qty: number
    reason?: string
  }
): void {
  const order = getDtfOrderDetailV2(sqlite, 'admin', input.orderId)
  if (order.status === 'draft' || order.status === 'cancelled') {
    throw new Error('يجب اعتماد الأمر قبل صرف الخامات')
  }

  const thresholdPct = getSettingNum(sqlite, 'dtf_over_issue_threshold_pct', 10)
  if (input.garmentId) {
    const line = order.garments.find((g) => g.id === input.garmentId)
    if (line && line.issuedQty + input.qty > line.qty * (1 + thresholdPct / 100) && !(input.reason ?? '').trim()) {
      throw new Error(`تجاوز الصرف الحد المسموح (${thresholdPct}%). يرجى كتابة السبب.`)
    }
  }

  const item = sqlite
    .prepare(`SELECT avg_cost_int AS avgCostInt FROM items WHERE id = ?`)
    .get(input.itemId) as { avgCostInt: number } | undefined
  if (!item) throw new Error('الصنف غير موجود')

  const tx = sqlite.transaction(() => {
    executeInventoryOperation(sqlite, actorUserId, role, {
      operation: 'issue_to_order',
      itemId: input.itemId,
      locationCode: 'DTF',
      ownerType: input.ownerType,
      ownerCustomerId: input.ownerType === 'customer' ? order.customerId : null,
      qty: input.qty,
      unitCost: 0,
      productionOrderId: order.id,
      deliveryNoteNo: '',
      reason: input.reason || `صرف DTF لأمر ${order.orderNumber}`,
      colorLot: '',
      paymentMethod: 'credit'
    })

    if (input.garmentId) {
      sqlite
        .prepare(`UPDATE dtf_order_garments SET issued_qty = issued_qty + ? WHERE id = ?`)
        .run(input.qty, input.garmentId)
    }

    if (input.ownerType === 'own') {
      const costInt = multiplyQtyByMoney(toQtyInt(input.qty), item.avgCostInt)
      postDtfMaterialIssueToWip(sqlite, order.orderNumber, order.id, costInt, 'own')
      const nextActual = (order.actualCostInt ?? 0) + costInt
      const nextProfit = (order.sellingPriceInt ?? 0) - nextActual
      const nextMargin =
        (order.sellingPriceInt ?? 0) > 0
          ? Math.round((nextProfit / (order.sellingPriceInt ?? 1)) * 10000)
          : 0
      sqlite
        .prepare(
          `UPDATE production_orders SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ? WHERE id = ?`
        )
        .run(nextActual, nextProfit, nextMargin, order.id)
      sqlite
        .prepare(`UPDATE dtf_order_details SET has_actual_data = 1 WHERE production_order_id = ?`)
        .run(order.id)
    }
  })

  tx()
}

export function getDtfOrderVariance(sqlite: Database.Database, orderId: number) {
  const order = getDtfOrderDetailV2(sqlite, 'admin', orderId)
  const greenPct = getSettingNum(sqlite, 'dtf_variance_green_pct', 5)
  const orangePct = getSettingNum(sqlite, 'dtf_variance_orange_pct', 15)

  let snap: DtfEngineOutput | null = null
  try {
    if (order.estimatedSnapshotJson && order.estimatedSnapshotJson !== '{}') {
      snap = JSON.parse(order.estimatedSnapshotJson) as DtfEngineOutput
    }
  } catch {
    snap = null
  }

  const plannedMeters = snap ? snap.grossFilmLengthM : order.linearMetersInt / 1000
  const plannedCost = order.estimatedCostInt ?? 0

  const sheetAgg = sqlite
    .prepare(
      `SELECT COALESCE(SUM(sl.meters_printed_int * dso.share_fraction_x10000 / 10000.0), 0) AS actualMetersInt,
              COALESCE(SUM(sl.meters_spoiled_int * dso.share_fraction_x10000 / 10000.0), 0) AS spoiledMetersInt
       FROM dtf_sheet_orders dso
       JOIN dtf_sheet_logs sl ON sl.sheet_id = dso.sheet_id
       WHERE dso.production_order_id = ?`
    )
    .get(orderId) as { actualMetersInt: number; spoiledMetersInt: number }

  const classify = (est: number, act: number): { pct: number; status: 'green' | 'orange' | 'red' } => {
    if (est <= 0) return { pct: 0, status: 'green' }
    const pct = new Decimal(act - est).div(est).times(100).toDecimalPlaces(2).toNumber()
    const absPct = Math.abs(pct)
    return {
      pct,
      status: absPct <= greenPct ? 'green' : absPct <= orangePct ? 'orange' : 'red'
    }
  }

  const items = [
    {
      metric: 'film_m',
      label: 'أمتار الفيلم (م)',
      est: Number(plannedMeters.toFixed(3)),
      act: Number((sheetAgg.actualMetersInt / 1000).toFixed(3))
    },
    {
      metric: 'spoiled_m',
      label: 'أمتار الهالك (م)',
      est: Number((plannedMeters * 0.03).toFixed(3)),
      act: Number((sheetAgg.spoiledMetersInt / 1000).toFixed(3))
    },
    {
      metric: 'total_cost',
      label: 'التكلفة الإجمالية (ج.م)',
      est: Number((plannedCost / MONEY_SCALE).toFixed(2)),
      act: Number(((order.actualCostInt ?? 0) / MONEY_SCALE).toFixed(2))
    }
  ]

  return items.map((i) => {
    const c = classify(i.est, i.act)
    return {
      metric: i.metric,
      label: i.label,
      estimated: i.est,
      actual: i.act,
      variancePct: c.pct,
      status: c.status
    }
  })
}
