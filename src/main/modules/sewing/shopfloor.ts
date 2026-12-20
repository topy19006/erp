import type Database from 'better-sqlite3'
import { resolveStageRate } from './stageRates'
import { resolveEntryShift } from '@main/modules/production/shiftDefaults'
import { z } from 'zod'
import {
  canViewCostAndProfit,
  SEWING_STAGES,
  type SewingStage,
  type UserRole
} from '@shared/constants'
import type {
  RecordCuttingLogSchema,
  RecordSewingDeliverySchema,
  RecordStageEntrySchema,
  SaveDefectReasonSchema,
  SavePackingCartonSchema,
  SewingDefectReasonDto,
  SewingMode,
  SewingPackingCartonDto,
  SewingReportExportSchema,
  SewingShopFloorSnapshotDto,
  SewingStageBalanceDto,
  SewingStageEntryResultDto,
  SewingWorkerOrderCardDto
} from '@shared/contracts'
import { fromMoneyInt, fromQtyInt, multiplyQtyByMoney, toQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { executeInventoryOperation } from '@main/modules/inventory/service'

function getSetting(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

function nextDeliveryNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(delivery_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM sewing_delivery_notes
       WHERE delivery_number LIKE ?`
    )
    .get(`DLV-${yr}-%`) as { nextSeq: number }
  return `DLV-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export function listDefectReasons(sqlite: Database.Database): SewingDefectReasonDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, code, name_ar AS nameAr, is_active AS isActive
       FROM sewing_defect_reasons
       WHERE is_active = 1
       ORDER BY code ASC`
    )
    .all() as Array<{ id: number; code: string; nameAr: string; isActive: number | boolean }>
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    nameAr: r.nameAr,
    isActive: Boolean(r.isActive)
  }))
}

export function saveDefectReason(
  sqlite: Database.Database,
  actorUserId: number,
  input: z.infer<typeof SaveDefectReasonSchema>
): SewingDefectReasonDto {
  if (input.id) {
    sqlite
      .prepare(`UPDATE sewing_defect_reasons SET code = ?, name_ar = ? WHERE id = ?`)
      .run(input.code.trim(), input.nameAr.trim(), input.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'sewing_defect_reasons',
      recordId: String(input.id),
      newValue: `Updated defect reason ${input.code}`
    })
    return { id: input.id, code: input.code.trim(), nameAr: input.nameAr.trim(), isActive: true }
  }

  const info = sqlite
    .prepare(`INSERT INTO sewing_defect_reasons (code, name_ar, is_active) VALUES (?, ?, 1)`)
    .run(input.code.trim(), input.nameAr.trim())
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'sewing_defect_reasons',
    recordId: String(id),
    newValue: `Created defect reason ${input.code}`
  })
  return { id, code: input.code.trim(), nameAr: input.nameAr.trim(), isActive: true }
}

export function getSewingShopFloorSnapshot(
  sqlite: Database.Database,
  orderId: number
): SewingShopFloorSnapshotDto {
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, sod.mode, po.qty AS orderedQty
       FROM production_orders po
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | { id: number; orderNumber: string; mode: SewingMode; orderedQty: number }
    | undefined

  if (!order) throw new Error('أمر التشغيل غير موجود')

  const cutRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(total_cut_qty), 0) AS totalCutQty,
              COALESCE(SUM(meters_consumed_int), 0) AS totalMetersConsumedInt
       FROM sewing_cutting_logs
       WHERE production_order_id = ?`
    )
    .get(orderId) as { totalCutQty: number; totalMetersConsumedInt: number }

  const totalCutQty = Number(cutRow.totalCutQty ?? 0)
  const totalMetersConsumedInt = Number(cutRow.totalMetersConsumedInt ?? 0)
  const cutVariance = totalCutQty - order.orderedQty
  const actualMetersPerPieceInt =
    totalCutQty > 0 ? Math.round(totalMetersConsumedInt / totalCutQty) : 0

  const stageRows = sqlite
    .prepare(
      `SELECT stage,
              COALESCE(SUM(qty_good), 0) AS goodQty,
              COALESCE(SUM(qty_defect), 0) AS defectQty,
              COALESCE(SUM(qty_rework), 0) AS reworkOutQty
       FROM sewing_operation_logs
       WHERE production_order_id = ?
       GROUP BY stage`
    )
    .all(orderId) as Array<{
    stage: SewingStage
    goodQty: number
    defectQty: number
    reworkOutQty: number
  }>

  const reworkInRows = sqlite
    .prepare(
      `SELECT rework_target_stage AS targetStage,
              COALESCE(SUM(qty_rework), 0) AS reworkInQty
       FROM sewing_operation_logs
       WHERE production_order_id = ? AND rework_target_stage IS NOT NULL
       GROUP BY rework_target_stage`
    )
    .all(orderId) as Array<{ targetStage: SewingStage; reworkInQty: number }>

  const stageMap = new Map(stageRows.map((r) => [r.stage, r]))
  const reworkInMap = new Map(reworkInRows.map((r) => [r.targetStage, Number(r.reworkInQty ?? 0)]))

  const stages: SewingStageBalanceDto[] = []
  let prevGood = totalCutQty > 0 ? totalCutQty : order.orderedQty
  let totalGoodAcrossStages = 0
  let defectCount = 0

  for (const st of SEWING_STAGES) {
    const rec = stageMap.get(st)
    const goodQty = Number(rec?.goodQty ?? 0)
    const defectQty = Number(rec?.defectQty ?? 0)
    const reworkOutQty = Number(rec?.reworkOutQty ?? 0)
    const reworkInQty = reworkInMap.get(st) ?? 0
    const inQty = prevGood + reworkInQty
    const remainingQty = inQty - goodQty - defectQty - reworkOutQty

    stages.push({
      stage: st,
      inQty,
      goodQty,
      defectQty,
      reworkOutQty,
      remainingQty
    })

    prevGood = goodQty
    totalGoodAcrossStages += Math.min(goodQty, order.orderedQty)
    defectCount += defectQty
  }

  const progressPct =
    order.orderedQty > 0
      ? Math.min(
          100,
          Math.round((totalGoodAcrossStages / (order.orderedQty * SEWING_STAGES.length)) * 100)
        )
      : 0

  const defectRatePct =
    order.orderedQty > 0 ? Number(((defectCount / order.orderedQty) * 100).toFixed(2)) : 0
  const defectThresholdPct = Number(getSetting(sqlite, 'sewing_defect_threshold_pct', '3'))
  const defectThresholdAlert = defectRatePct > defectThresholdPct

  const cartons = sqlite
    .prepare(
      `SELECT id, carton_no AS cartonNo, size, color, qty, net_weight_kg_int AS netWeightKgInt
       FROM sewing_packing_cartons
       WHERE production_order_id = ?
       ORDER BY id ASC`
    )
    .all(orderId) as SewingPackingCartonDto[]

  const totalPackedQty = cartons.reduce((acc, c) => acc + c.qty, 0)

  const delivRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(delivered_qty), 0) AS totalDeliveredQty
       FROM sewing_delivery_notes
       WHERE production_order_id = ?`
    )
    .get(orderId) as { totalDeliveredQty: number }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    mode: order.mode,
    orderedQty: order.orderedQty,
    totalCutQty,
    cutVariance,
    totalMetersConsumedInt,
    actualMetersPerPieceInt,
    progressPct,
    defectCount,
    defectRatePct,
    defectThresholdAlert,
    stages,
    cartons,
    totalPackedQty,
    totalDeliveredQty: Number(delivRow.totalDeliveredQty ?? 0)
  }
}

export function recordCuttingLog(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof RecordCuttingLogSchema>
): { id: number; totalCutQty: number } {
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              po.qty AS orderedQty, po.selling_price_int AS sellingPriceInt,
              po.actual_cost_int AS actualCostInt
       FROM production_orders po
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(input.productionOrderId) as
    | {
        id: number
        orderNumber: string
        customerId: number
        orderedQty: number
        sellingPriceInt: number
        actualCostInt: number
      }
    | undefined

  if (!order) throw new Error('أمر التشغيل غير موجود')

  const totalCutNow = input.details.reduce((acc, d) => acc + d.qty, 0)
  if (totalCutNow <= 0) throw new Error('يجب إدخال كمية مقصوصة أكبر من صفر')

  const prevCutRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(total_cut_qty), 0) AS prevCut
       FROM sewing_cutting_logs
       WHERE production_order_id = ?`
    )
    .get(order.id) as { prevCut: number }
  const cumulativeCut = Number(prevCutRow.prevCut ?? 0) + totalCutNow
  const overCutTolPct = Number(getSetting(sqlite, 'sewing_over_cut_tolerance_pct', '5'))
  const maxAllowed = order.orderedQty * (1 + overCutTolPct / 100)

  if (cumulativeCut > maxAllowed && !input.reason.trim()) {
    throw new Error(
      `تجاوزت كمية القص (${cumulativeCut}) الحد المسموح به (${overCutTolPct}%). يرجى كتابة السبب.`
    )
  }

  const item = sqlite
    .prepare(`SELECT id, COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'items' AND l.source_id = items.id AND l.component = '' AND cm.is_active = 1), avg_cost_int) AS avgCostInt FROM items WHERE id = ?`)
    .get(input.itemId) as { id: number; avgCostInt: number } | undefined
  if (!item) throw new Error('الصنف غير موجود')

  const tx = sqlite.transaction(() => {
    // Deduct fabric from SEWING store (own = WAC + journal, customer = custody only)
    executeInventoryOperation(sqlite, actorUserId, role, {
      operation: 'issue_to_order',
      itemId: input.itemId,
      locationCode: 'SEWING',
      ownerType: input.ownerType,
      ownerCustomerId: input.ownerType === 'customer' ? order.customerId : null,
      rollId: input.rollId ?? null,
      qty: input.metersConsumed,
      unitCost: 0,
      productionOrderId: order.id,
      deliveryNoteNo: '',
      reason: input.notes || input.reason || `قص أمر ${order.orderNumber}`,
      colorLot: '',
      paymentMethod: 'credit',
      date: input.cutDate
    })

    const now = new Date().toISOString()
    const metersInt = toQtyInt(input.metersConsumed)
    const wasteInt = toQtyInt(input.endBitsWaste)

    const info = sqlite
      .prepare(
        `INSERT INTO sewing_cutting_logs
         (production_order_id, cut_date, item_id, roll_id, owner_type,
          meters_consumed_int, end_bits_waste_int, total_cut_qty, notes,
          shift_name, machine_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        order.id,
        input.cutDate,
        input.itemId,
        input.rollId ?? null,
        input.ownerType,
        metersInt,
        wasteInt,
        totalCutNow,
        input.notes || input.reason || '',
        resolveEntryShift(sqlite, input.shiftName),
        (input.machineName ?? '').trim(),
        now
      )
    const cuttingLogId = Number(info.lastInsertRowid)

    const insertDetail = sqlite.prepare(
      `INSERT INTO sewing_cutting_details (cutting_log_id, size, color, cut_qty)
       VALUES (?, ?, ?, ?)`
    )
    for (const d of input.details) {
      if (d.qty > 0) {
        insertDetail.run(cuttingLogId, d.size, d.color, d.qty)
      }
    }

    if (input.ownerType === 'own') {
      const addedCostInt = multiplyQtyByMoney(metersInt, item.avgCostInt)
      const nextActualCost = order.actualCostInt + addedCostInt
      const nextProfit = order.sellingPriceInt - nextActualCost
      const nextMarginPct =
        order.sellingPriceInt > 0
          ? Math.round((nextProfit / order.sellingPriceInt) * 10000)
          : 0
      sqlite
        .prepare(
          `UPDATE production_orders
           SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ?
           WHERE id = ?`
        )
        .run(nextActualCost, nextProfit, nextMarginPct, order.id)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'sewing_cutting_logs',
      recordId: String(cuttingLogId),
      newValue: `Cutting log for ${order.orderNumber}: ${totalCutNow} pcs, ${input.metersConsumed}m (${input.ownerType})`
    })

    return { id: cuttingLogId, totalCutQty: totalCutNow }
  })

  return tx()
}

export function recordStageEntry(
  sqlite: Database.Database,
  actorUserId: number,
  input: z.infer<typeof RecordStageEntrySchema>
): SewingStageEntryResultDto {
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber
       FROM production_orders po
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(input.productionOrderId) as { id: number; orderNumber: string } | undefined
  if (!order) throw new Error('أمر التشغيل غير موجود')

  const month = input.workDate.slice(0, 7)
  const payrollRow = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM payroll_runs WHERE month = ?`)
    .get(month) as { cnt: number }
  const lockedLogRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM sewing_operation_logs
       WHERE substr(work_date, 1, 7) = ? AND payroll_locked = 1`
    )
    .get(month) as { cnt: number }

  if (payrollRow.cnt > 0 || lockedLogRow.cnt > 0) {
    throw new Error('تم اعتماد مسير الرواتب لهذا الشهر ولا يمكن إضافة سجلات إنتاج جديدة')
  }

  if (input.qtyRework > 0 && !input.reworkTargetStage) {
    throw new Error('يرجى تحديد مرحلة الإرجاع لإعادة التشغيل')
  }

  const emp = sqlite
    .prepare(`SELECT id, full_name AS fullName, pay_type AS payType FROM employees WHERE id = ?`)
    .get(input.employeeId) as { id: number; fullName: string; payType: string } | undefined
  if (!emp) throw new Error('الموظف غير موجود')

  let pieceRateInt = 0
  if (input.operationId) {
    const op = sqlite
      .prepare(`SELECT piece_rate_int AS pieceRateInt FROM sewing_operations WHERE id = ?`)
      .get(input.operationId) as { pieceRateInt: number } | undefined
    if (op) pieceRateInt = op.pieceRateInt
  }

  const wageInt = emp.payType === 'piecework' ? input.qtyGood * pieceRateInt : 0
  const now = new Date().toISOString()

  const info = sqlite
    .prepare(
      `INSERT INTO sewing_operation_logs
       (production_order_id, work_date, stage, employee_id, operation_id, bundle_code,
        qty_good, qty_defect, qty_rework, rework_target_stage, defect_reason_id,
        minutes_worked, piece_rate_int, wage_int, payroll_locked, notes,
        shift_name, machine_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    )
    .run(
      order.id,
      input.workDate,
      input.stage,
      input.employeeId,
      input.operationId ?? null,
      input.bundleCode ?? '',
      input.qtyGood,
      input.qtyDefect,
      input.qtyRework,
      input.reworkTargetStage ?? null,
      input.defectReasonId ?? null,
      input.minutesWorked,
      pieceRateInt,
      wageInt,
      input.notes ?? '',
      resolveEntryShift(sqlite, input.shiftName),
      (input.machineName ?? '').trim(),
      now
    )

  const id = Number(info.lastInsertRowid)

  const minRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(minutes_worked), 0) AS totalMinutes
       FROM sewing_operation_logs
       WHERE employee_id = ? AND work_date = ?`
    )
    .get(input.employeeId, input.workDate) as { totalMinutes: number }

  const shiftHours = Number(getSetting(sqlite, 'sewing_shift_hours', '8'))
  const maxShiftMinutes = shiftHours * 60
  const totalMinutes = Number(minRow.totalMinutes ?? 0)
  const shiftWarning =
    totalMinutes > maxShiftMinutes
      ? `تنبيه: إجمالي دقائق العامل (${totalMinutes} دقيقة) تجاوز ساعات الوردية (${maxShiftMinutes} دقيقة)`
      : null

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'sewing_operation_logs',
    recordId: String(id),
    newValue: `Stage ${input.stage} for ${order.orderNumber}: good=${input.qtyGood}, defect=${input.qtyDefect}, rework=${input.qtyRework}`
  })

  const snap = getSewingShopFloorSnapshot(sqlite, order.id)

  return {
    id,
    wageInt,
    shiftWarning,
    progressPct: snap.progressPct
  }
}

export function addPackingCarton(
  sqlite: Database.Database,
  actorUserId: number,
  input: z.infer<typeof SavePackingCartonSchema>
): SewingPackingCartonDto {
  const now = new Date().toISOString()
  const netWeightKgInt = toQtyInt(input.netWeightKg)
  const info = sqlite
    .prepare(
      `INSERT INTO sewing_packing_cartons
       (production_order_id, carton_no, size, color, qty, net_weight_kg_int, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.productionOrderId,
      input.cartonNo.trim(),
      input.size.trim(),
      input.color.trim(),
      input.qty,
      netWeightKgInt,
      now
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'sewing_packing_cartons',
    recordId: String(id),
    newValue: `Added carton ${input.cartonNo} (${input.qty} pcs)`
  })
  return {
    id,
    cartonNo: input.cartonNo.trim(),
    size: input.size.trim(),
    color: input.color.trim(),
    qty: input.qty,
    netWeightKgInt
  }
}

export function recordSewingDelivery(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof RecordSewingDeliverySchema>
): { deliveryNumber: string } {
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              sod.mode, po.qty AS orderedQty, po.status
       FROM production_orders po
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(input.productionOrderId) as
    | {
        id: number
        orderNumber: string
        customerId: number
        mode: SewingMode
        orderedQty: number
        status: string
      }
    | undefined
  if (!order) throw new Error('أمر التشغيل غير موجود')

  const tx = sqlite.transaction(() => {
    const deliveryNumber = nextDeliveryNumber(sqlite, Number(input.deliveredDate.slice(0, 4)))
    const now = new Date().toISOString()

    sqlite
      .prepare(
        `INSERT INTO sewing_delivery_notes
         (delivery_number, production_order_id, delivered_date, delivered_qty, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(deliveryNumber, order.id, input.deliveredDate, input.deliveredQty, input.notes ?? '', now)

    if (input.closeCustodyAction !== 'none' && (order.mode === 'cmt' || order.mode === 'mixed')) {
      const custodyBalances = sqlite
        .prepare(
          `SELECT sb.item_id AS itemId, sb.qty_int AS qtyInt
           FROM stock_balances sb
           JOIN stock_locations sl ON sl.id = sb.location_id
           WHERE sl.code = 'SEWING'
             AND sb.owner_type = 'customer'
             AND sb.owner_customer_id = ?
             AND sb.qty_int > 0`
        )
        .all(order.customerId) as Array<{ itemId: number; qtyInt: number }>

      for (const bal of custodyBalances) {
        const qty = fromQtyInt(bal.qtyInt).toNumber()
        if (qty <= 0) continue
        executeInventoryOperation(sqlite, actorUserId, role, {
          operation: input.closeCustodyAction === 'return' ? 'customer_return' : 'waste',
          itemId: bal.itemId,
          locationCode: 'SEWING',
          ownerType: 'customer',
          ownerCustomerId: order.customerId,
          rollId: null,
          qty,
          unitCost: 0,
          productionOrderId: order.id,
          deliveryNoteNo: deliveryNumber,
          reason:
            input.closeCustodyAction === 'return'
              ? `إرجاع متبقي أمانة - ${deliveryNumber}`
              : input.wasteReason || `هالك أمانة عند التسليم - ${deliveryNumber}`,
          colorLot: '',
          paymentMethod: 'credit',
          date: input.deliveredDate
        })
      }
    }

    const totalDeliv = sqlite
      .prepare(
        `SELECT COALESCE(SUM(delivered_qty), 0) AS total
         FROM sewing_delivery_notes
         WHERE production_order_id = ?`
      )
      .get(order.id) as { total: number }

    if (Number(totalDeliv.total) >= order.orderedQty && order.status !== 'completed') {
      sqlite
        .prepare(`UPDATE production_orders SET status = 'completed' WHERE id = ?`)
        .run(order.id)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'sewing_delivery_notes',
      recordId: String(order.id),
      newValue: `Delivery ${deliveryNumber} for ${order.orderNumber}: ${input.deliveredQty} pcs`
    })

    return { deliveryNumber }
  })

  return tx()
}

export function buildWorkerOrderCardData(
  sqlite: Database.Database,
  orderId: number
): SewingWorkerOrderCardDto {
  // Strictly NO prices, costs, margins, or piece rates in this DTO
  const order = sqlite
    .prepare(
      `SELECT po.order_number AS orderNumber,
              p.name AS customerName,
              COALESCE(s.name, sod.garment_model) AS styleName,
              COALESCE(sv.version_no, 'v1') AS versionNo,
              sod.mode,
              po.start_date AS startDate,
              po.due_date AS dueDate,
              po.qty AS totalQty,
              '' AS notes,
              sod.style_version_id AS styleVersionId
       FROM production_orders po
       JOIN customers p ON p.id = po.customer_id
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       LEFT JOIN style_versions sv ON sv.id = sod.style_version_id
       LEFT JOIN styles s ON s.id = sv.style_id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | {
        orderNumber: string
        customerName: string
        styleName: string | null
        versionNo: string | null
        mode: SewingMode
        startDate: string
        dueDate: string
        totalQty: number
        notes: string
        styleVersionId: number | null
      }
    | undefined

  if (!order) throw new Error('أمر التشغيل غير موجود')

  const matrix = sqlite
    .prepare(
      `SELECT size, color, qty
       FROM sewing_order_matrix
       WHERE production_order_id = ?
       ORDER BY id ASC`
    )
    .all(orderId) as Array<{ size: string; color: string; qty: number }>

  const routing = order.styleVersionId
    ? (sqlite
        .prepare(
          `SELECT sr.step_order AS stepOrder, so.code, so.name,
                  (so.sam_minutes_x100 / 100.0) AS samMinutes
           FROM style_routing_steps sr
           JOIN sewing_operations so ON so.id = sr.operation_id
           WHERE sr.style_version_id = ?
           ORDER BY sr.step_order ASC`
        )
        .all(order.styleVersionId) as Array<{
        stepOrder: number
        code: string
        name: string
        samMinutes: number
      }>)
    : []

  return {
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    styleName: order.styleName ?? '',
    versionNo: order.versionNo ?? '',
    mode: order.mode,
    startDate: order.startDate,
    dueDate: order.dueDate,
    totalQty: order.totalQty,
    matrix,
    routing,
    notes: order.notes
  }
}

export interface SewingReportPayload {
  title: string
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, string | number>>
}

export function getSewingReportData(
  sqlite: Database.Database,
  role: UserRole,
  reportKind: z.infer<typeof SewingReportExportSchema>['reportKind']
): SewingReportPayload {
  const showCost = canViewCostAndProfit(role)

  if (reportKind === 'order_profit') {
    const orders = sqlite
      .prepare(
        `SELECT po.order_number AS orderNumber, p.name AS customerName, sod.mode,
                po.qty AS orderedQty, po.selling_price_int AS sellingPriceInt,
                po.estimated_cost_int AS estimatedCostInt, po.actual_cost_int AS actualCostInt,
                po.profit_int AS profitInt
         FROM production_orders po
         JOIN customers p ON p.id = po.customer_id
         JOIN sewing_order_details sod ON sod.production_order_id = po.id
         ORDER BY po.id DESC`
      )
      .all() as Array<{
      orderNumber: string
      customerName: string
      mode: string
      orderedQty: number
      sellingPriceInt: number
      estimatedCostInt: number
      actualCostInt: number
      profitInt: number
    }>

    return {
      title: 'تقرير ربحية أوامر الخياطة (تقديري مقابل فعلي)',
      columns: [
        { key: 'orderNumber', label: 'رقم الأمر' },
        { key: 'customerName', label: 'العميل' },
        { key: 'mode', label: 'النوع' },
        { key: 'orderedQty', label: 'الكمية' },
        { key: 'sellingPrice', label: 'قيمة البيع' },
        { key: 'estimatedCost', label: 'التكلفة التقديرية' },
        { key: 'actualCost', label: 'التكلفة الفعلية' },
        { key: 'profit', label: 'الربح' }
      ],
      rows: orders.map((o) => ({
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        mode: o.mode,
        orderedQty: o.orderedQty,
        sellingPrice: showCost ? fromMoneyInt(o.sellingPriceInt).toNumber() : '-',
        estimatedCost: showCost ? fromMoneyInt(o.estimatedCostInt).toNumber() : '-',
        actualCost: showCost ? fromMoneyInt(o.actualCostInt).toNumber() : '-',
        profit: showCost ? fromMoneyInt(o.profitInt).toNumber() : '-'
      }))
    }
  }

  if (reportKind === 'fabric_yield') {
    const rows = sqlite
      .prepare(
        `SELECT po.order_number AS orderNumber,
                COALESCE(s.name, sod.garment_model, '-') AS styleName,
                po.qty AS orderedQty,
                COALESCE(SUM(scl.total_cut_qty), 0) AS totalCutQty,
                COALESCE(SUM(scl.meters_consumed_int), 0) AS metersInt,
                COALESCE(SUM(scl.end_bits_waste_int), 0) AS wasteInt
         FROM production_orders po
         JOIN sewing_order_details sod ON sod.production_order_id = po.id
         LEFT JOIN style_versions sv ON sv.id = sod.style_version_id
         LEFT JOIN styles s ON s.id = sv.style_id
         LEFT JOIN sewing_cutting_logs scl ON scl.production_order_id = po.id
         GROUP BY po.id
         ORDER BY po.id DESC`
      )
      .all() as Array<{
      orderNumber: string
      styleName: string
      orderedQty: number
      totalCutQty: number
      metersInt: number
      wasteInt: number
    }>

    return {
      title: 'تقرير استهلاك وهالك القماش حسب الموديل',
      columns: [
        { key: 'orderNumber', label: 'رقم الأمر' },
        { key: 'styleName', label: 'الموديل' },
        { key: 'orderedQty', label: 'المطلوب' },
        { key: 'totalCutQty', label: 'المقصوص' },
        { key: 'metersConsumed', label: 'الأمتار المستهلكة' },
        { key: 'endBitsWaste', label: 'الهالك / الفضلات (م)' },
        { key: 'metersPerPiece', label: 'متر / قطعة' }
      ],
      rows: rows.map((r) => {
        const meters = fromQtyInt(r.metersInt).toNumber()
        return {
          orderNumber: r.orderNumber,
          styleName: r.styleName,
          orderedQty: r.orderedQty,
          totalCutQty: r.totalCutQty,
          metersConsumed: meters,
          endBitsWaste: fromQtyInt(r.wasteInt).toNumber(),
          metersPerPiece: r.totalCutQty > 0 ? Number((meters / r.totalCutQty).toFixed(3)) : 0
        }
      })
    }
  }

  if (reportKind === 'piecework_earnings') {
    const rows = sqlite
      .prepare(
        `SELECT e.code AS employeeCode,
                e.full_name AS employeeName,
                e.pay_type AS payType,
                substr(sol.work_date, 1, 7) AS month,
                COALESCE(SUM(sol.qty_good), 0) AS totalGoodQty,
                COALESCE(SUM(sol.minutes_worked), 0) AS totalMinutes,
                COALESCE(SUM(sol.wage_int), 0) AS totalWageInt
         FROM sewing_operation_logs sol
         JOIN employees e ON e.id = sol.employee_id
         GROUP BY e.id, substr(sol.work_date, 1, 7)
         ORDER BY month DESC, e.code ASC`
      )
      .all() as Array<{
      employeeCode: string
      employeeName: string
      payType: string
      month: string
      totalGoodQty: number
      totalMinutes: number
      totalWageInt: number
    }>

    return {
      title: 'تقرير مستحقات الإنتاج بالقطعة للعمال',
      columns: [
        { key: 'employeeCode', label: 'الكود' },
        { key: 'employeeName', label: 'العامل' },
        { key: 'payType', label: 'نظام الأجر' },
        { key: 'month', label: 'الشهر' },
        { key: 'totalGoodQty', label: 'القطع السليمة' },
        { key: 'totalMinutes', label: 'الدقائق' },
        { key: 'totalWage', label: 'المستحق' }
      ],
      rows: rows.map((r) => ({
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        payType: r.payType,
        month: r.month,
        totalGoodQty: r.totalGoodQty,
        totalMinutes: r.totalMinutes,
        totalWage: showCost ? fromMoneyInt(r.totalWageInt).toNumber() : '-'
      }))
    }
  }

  if (reportKind === 'wip_by_stage') {
    const orders = sqlite
      .prepare(
        `SELECT po.id, po.order_number AS orderNumber
         FROM production_orders po
         JOIN sewing_order_details sod ON sod.production_order_id = po.id
         WHERE po.status != 'cancelled'
         ORDER BY po.id DESC`
      )
      .all() as Array<{ id: number; orderNumber: string }>

    return {
      title: 'تقرير التشغيل الجاري حسب المرحلة (WIP)',
      columns: [
        { key: 'orderNumber', label: 'رقم الأمر' },
        { key: 'orderedQty', label: 'الكمية' },
        { key: 'cutting', label: 'قص (متبقي)' },
        { key: 'sewing', label: 'خياطة (متبقي)' },
        { key: 'finishing', label: 'تشطيب (متبقي)' },
        { key: 'ironing', label: 'كي (متبقي)' },
        { key: 'packing', label: 'تعبئة (متبقي)' },
        { key: 'progressPct', label: 'نسبة الإنجاز %' }
      ],
      rows: orders.map((o) => {
        const snap = getSewingShopFloorSnapshot(sqlite, o.id)
        const byStage = new Map(snap.stages.map((s) => [s.stage, s.remainingQty]))
        return {
          orderNumber: snap.orderNumber,
          orderedQty: snap.orderedQty,
          cutting: byStage.get('cutting') ?? 0,
          sewing: byStage.get('sewing') ?? 0,
          finishing: byStage.get('finishing') ?? 0,
          ironing: byStage.get('ironing') ?? 0,
          packing: byStage.get('packing') ?? 0,
          progressPct: snap.progressPct
        }
      })
    }
  }

  // customer_reconciliation
  const custRows = sqlite
    .prepare(
      `SELECT p.name AS customerName,
              i.sku AS itemSku,
              i.name AS itemName,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_receipt' THEN sm.qty_int ELSE 0 END), 0) AS receivedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'issue_to_order' THEN sm.qty_int ELSE 0 END), 0) AS usedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'customer_return' THEN sm.qty_int ELSE 0 END), 0) AS returnedInt,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'waste' THEN sm.qty_int ELSE 0 END), 0) AS wasteInt
       FROM stock_movements sm
       JOIN customers p ON p.id = sm.owner_customer_id
       JOIN items i ON i.id = sm.item_id
       WHERE sm.owner_type = 'customer'
       GROUP BY sm.owner_customer_id, sm.item_id
       ORDER BY p.name ASC, i.sku ASC`
    )
    .all() as Array<{
    customerName: string
    itemSku: string
    itemName: string
    receivedInt: number
    usedInt: number
    returnedInt: number
    wasteInt: number
  }>

  return {
    title: 'تقرير تسوية أمانة قماش العملاء',
    columns: [
      { key: 'customerName', label: 'العميل' },
      { key: 'itemSku', label: 'كود الصنف' },
      { key: 'itemName', label: 'الصنف' },
      { key: 'received', label: 'المستلم' },
      { key: 'used', label: 'المستخدم' },
      { key: 'returned', label: 'المرتجع' },
      { key: 'waste', label: 'الهالك' },
      { key: 'remaining', label: 'المتبقي' }
    ],
    rows: custRows.map((r) => {
      const remainingInt = r.receivedInt - r.usedInt - r.returnedInt - r.wasteInt
      return {
        customerName: r.customerName,
        itemSku: r.itemSku,
        itemName: r.itemName,
        received: fromQtyInt(r.receivedInt).toNumber(),
        used: fromQtyInt(r.usedInt).toNumber(),
        returned: fromQtyInt(r.returnedInt).toNumber(),
        waste: fromQtyInt(r.wasteInt).toNumber(),
        remaining: fromQtyInt(remainingInt).toNumber()
      }
    })
  }
}

export interface SewingPipelineStageDto {
  stage: SewingStage
  stageNameAr: string
  qtyCompleted: number
  qtyDefect: number
  completionPct: number
  availableBuffer: number
  isBottleneck: boolean
}

export interface SewingPipelineOrderDto {
  orderId: number
  orderNumber: string
  customerName: string
  totalQty: number
  totalCompletionPct: number
  stages: SewingPipelineStageDto[]
}

const STAGE_AR_NAMES: Record<SewingStage, string> = {
  cutting: 'قص',
  sewing: 'خياطة',
  finishing: 'تشطيب',
  ironing: 'كي',
  packing: 'تعبئة'
}

export function getSewingPipelineFlow(sqlite: Database.Database): SewingPipelineOrderDto[] {
  const orders = sqlite
    .prepare(
      `SELECT po.id AS orderId, po.order_number AS orderNumber,
              COALESCE(c.name, '') AS customerName, po.qty AS totalQty
       FROM production_orders po
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       LEFT JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL AND po.status NOT IN ('delivered', 'cancelled')
       ORDER BY po.id DESC`
    )
    .all() as Array<{ orderId: number; orderNumber: string; customerName: string; totalQty: number }>

  const aggStmt = sqlite.prepare(
    `SELECT stage, COALESCE(SUM(qty_good), 0) AS qtyGood, COALESCE(SUM(qty_defect), 0) AS qtyDefect
     FROM sewing_operation_logs
     WHERE production_order_id = ?
     GROUP BY stage`
  )

  return orders.map((o) => {
    const rows = aggStmt.all(o.orderId) as Array<{ stage: SewingStage; qtyGood: number; qtyDefect: number }>
    const map = new Map(rows.map((r) => [r.stage, r]))
    const safeTotal = Math.max(1, o.totalQty)

    const stages: SewingPipelineStageDto[] = []
    for (let i = 0; i < SEWING_STAGES.length; i++) {
      const st = SEWING_STAGES[i]!
      const agg = map.get(st)
      const qtyCompleted = agg?.qtyGood ?? 0
      const qtyDefect = agg?.qtyDefect ?? 0
      const completionPct = Number(Math.min(100, (qtyCompleted / safeTotal) * 100).toFixed(1))

      const prevCompleted = i === 0 ? o.totalQty : stages[i - 1]!.qtyCompleted
      const prevPct = i === 0 ? 100 : stages[i - 1]!.completionPct
      const availableBuffer = Math.max(0, prevCompleted - qtyCompleted)
      const isBottleneck = i > 0 && prevCompleted > qtyCompleted && completionPct < prevPct - 15

      stages.push({
        stage: st,
        stageNameAr: STAGE_AR_NAMES[st],
        qtyCompleted,
        qtyDefect,
        completionPct,
        availableBuffer,
        isBottleneck
      })
    }

    const avgPct = stages.reduce((s, st) => s + st.completionPct, 0) / SEWING_STAGES.length
    return {
      orderId: o.orderId,
      orderNumber: o.orderNumber,
      customerName: o.customerName,
      totalQty: o.totalQty,
      totalCompletionPct: Number(avgPct.toFixed(1)),
      stages
    }
  })
}

export interface BatchFiveStageEntryInput {
  stage: SewingStage
  employeeId: number
  /** لو فاضي أو صفر، السعر بيتحدد تلقائيًا من ملف الموظف (مرحلة/قطعة/شهري). */
  pieceRateEgp?: number
  qtyGood: number
  qtyDefect: number
  defectReasonId?: number | null
  deductDefects?: boolean
  minutesWorked?: number
  notes?: string
}

export interface SkippedBatchRow {
  employeeId: number
  employeeName: string
  stage: SewingStage
  reason: string
}

export interface BatchSheetResult {
  insertedCount: number
  totalWageInt: number
  /** الصفوف اللي اتخطّت مع سببها بالعربي — الكشف بيقبل الجزء السليم. */
  skipped: SkippedBatchRow[]
}

export function recordBatchFiveStages(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    productionOrderId: number
    workDate: string
    entries: BatchFiveStageEntryInput[]
  }
): BatchSheetResult {
  if (input.entries.length === 0) {
    throw new Error('يجب إدخال سجل واحد على الأقل في كشف خط المراحل')
  }

  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.qty
       FROM production_orders po
       JOIN sewing_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ?`
    )
    .get(input.productionOrderId) as { id: number; orderNumber: string; qty: number } | undefined
  if (!order) throw new Error('أمر التشغيل غير موجود')

  const month = input.workDate.slice(0, 7)
  const payrollRow = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM payroll_runs WHERE month = ? AND status != 'reversed'`)
    .get(month) as { cnt: number }
  const lockedLogRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM sewing_operation_logs
       WHERE substr(work_date, 1, 7) = ? AND payroll_locked = 1`
    )
    .get(month) as { cnt: number }

  if (payrollRow.cnt > 0 || lockedLogRow.cnt > 0) {
    throw new Error('تم اعتماد مسير الرواتب لهذا الشهر ولا يمكن إضافة سجلات إنتاج جديدة')
  }

  const employeeRows = sqlite
    .prepare(`SELECT id, full_name AS fullName FROM employees WHERE deleted_at IS NULL`)
    .all() as Array<{ id: number; fullName: string }>
  const employeeNames = new Map(employeeRows.map((e) => [e.id, e.fullName]))

  const stageRows = sqlite
    .prepare(
      `SELECT stage, SUM(qty_good) AS qty FROM sewing_operation_logs
       WHERE production_order_id = ? GROUP BY stage`
    )
    .all(order.id) as Array<{ stage: string; qty: number }>
  const doneByStage = new Map<string, number>(stageRows.map((r) => [r.stage, r.qty ?? 0]))
  const doneTotal = stageRows.reduce((sum, r) => sum + (r.qty ?? 0), 0)

  const pendingByStage = new Map<string, number>()
  let pendingTotal = 0

  const now = new Date().toISOString()
  let insertedCount = 0
  let totalWageInt = 0
  const skipped: SkippedBatchRow[] = []

  sqlite.transaction(() => {
    const ins = sqlite.prepare(
      `INSERT INTO sewing_operation_logs
       (production_order_id, work_date, stage, employee_id, operation_id, bundle_code,
        qty_good, qty_defect, qty_rework, rework_target_stage, defect_reason_id,
        minutes_worked, piece_rate_int, wage_int, payroll_locked, notes,
        shift_name, machine_name, created_at)
       VALUES (?, ?, ?, ?, NULL, '', ?, ?, 0, NULL, ?, ?, ?, ?, 0, ?, '', '', ?)`
    )

    input.entries.forEach((e, index) => {
      const employeeName = employeeNames.get(e.employeeId) ?? ''
      const skip = (reason: string): void => {
        skipped.push({
          employeeId: e.employeeId,
          employeeName: employeeName || `عامل #${index + 1}`,
          stage: e.stage,
          reason
        })
      }

      if (!employeeName) {
        skip('الموظف المحدد غير موجود أو غير نشط')
        return
      }

      const qtyGood = Math.max(0, Math.round(e.qtyGood))
      const qtyDefect = Math.max(0, Math.round(e.qtyDefect))
      if (qtyGood <= 0) {
        skip('كمية الإنتاج يجب أن تكون أكبر من صفر')
        return
      }

      const resolved = resolveStageRate(sqlite, e.employeeId, e.stage, e.pieceRateEgp)
      if (resolved.missingReason) {
        skip(resolved.missingReason)
        return
      }

      const stageDone = (doneByStage.get(e.stage) ?? 0) + (pendingByStage.get(e.stage) ?? 0)
      const stageRemaining = Math.max(0, order.qty - stageDone)
      if (stageDone >= order.qty) {
        skip(
          `هذه المرحلة مكتملة بالفعل لهذا الأوردر (تم إنجاز ${stageDone} من ${order.qty} قطعة)`
        )
        return
      }
      if (qtyGood > stageRemaining) {
        skip(
          `الكمية المدخلة (${qtyGood}) تتجاوز الكمية المتبقية لإكمال هذه المرحلة في الأوردر (${stageRemaining})`
        )
        return
      }

      // سعة الأوردر الكلية بتُفحص لعمال الأجر بالقطعة الكاملة (بيشتغلوا على القطعة نفسها مرة واحدة)،
      // أما خط المراحل الخمسة فالقطعة بتعدي على كل مرحلة، والسعة بتتحسب لكل مرحلة لوحدها.
      const orderRemaining = resolved.source === 'full_piece' ? Math.max(0, order.qty - (doneTotal + pendingTotal)) : Number.POSITIVE_INFINITY
      if (resolved.source === 'full_piece' && orderRemaining <= 0) {
        skip(`الأوردر مكتمل بالفعل (${doneTotal} قطعة مسجلة من أصل ${order.qty}) — لا يمكن تسجيل إنتاج إضافي`)
        return
      }
      if (resolved.source === 'full_piece' && qtyGood > orderRemaining) {
        skip(`الكمية المدخلة (${qtyGood}) تتجاوز الكمية المتبقية لهذا الأوردر (${orderRemaining})`)
        return
      }

      const payablePcs = e.deductDefects
        ? Math.max(0, qtyGood - qtyDefect)
        : Math.max(0, qtyGood)
      const wageInt = payablePcs * resolved.rateInt

      ins.run(
        order.id,
        input.workDate,
        e.stage,
        e.employeeId,
        qtyGood,
        qtyDefect,
        e.defectReasonId ?? null,
        Math.max(0, e.minutesWorked ?? 0),
        resolved.rateInt,
        wageInt,
        e.notes ?? '',
        now
      )
      insertedCount++
      totalWageInt += wageInt
      pendingByStage.set(e.stage, (pendingByStage.get(e.stage) ?? 0) + qtyGood)
      pendingTotal += qtyGood
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'RECORD_BATCH_FIVE_STAGES',
      tableName: 'sewing_operation_logs',
      recordId: String(order.id),
      newValue: {
        orderId: order.id,
        workDate: input.workDate,
        insertedCount,
        totalWageInt,
        skippedCount: skipped.length
      }
    })
  })()

  return { insertedCount, totalWageInt, skipped }
}

export interface SewingWorkerCardDto {
  employeeId: number
  employeeName: string
  payType: string
  pieceRateInt: number
  /** قطع اليوم وأجر اليوم (من سجلات الإنتاج). */
  todayPieces: number
  todayWageInt: number
  /** قطع الشهر وأجر الشهر. */
  monthPieces: number
  monthWageInt: number
}

/**
 * بطاقة العامل: إنتاج وأجر اليوم والشهر — بتظهر جوه نافذة/كشف التسجيل
 * عشان اللي بيكتب الكشف يشوف العامل قبل ما يسجّل له.
 */
export function getSewingWorkerCards(
  sqlite: Database.Database,
  workDate: string
): SewingWorkerCardDto[] {
  const month = workDate.slice(0, 7)
  const rows = sqlite
    .prepare(
      `SELECT e.id AS employeeId, e.full_name AS employeeName, e.pay_type AS payType,
              COALESCE(e.base_salary_or_rate_int, 0) AS pieceRateInt,
              COALESCE(SUM(CASE WHEN l.work_date = @workDate THEN l.qty_good ELSE 0 END), 0) AS todayPieces,
              COALESCE(SUM(CASE WHEN l.work_date = @workDate THEN l.wage_int ELSE 0 END), 0) AS todayWageInt,
              COALESCE(SUM(l.qty_good), 0) AS monthPieces,
              COALESCE(SUM(l.wage_int), 0) AS monthWageInt
       FROM employees e
       LEFT JOIN sewing_operation_logs l
         ON l.employee_id = e.id AND substr(l.work_date, 1, 7) = @month
       WHERE e.deleted_at IS NULL AND e.status != 'terminated'
       GROUP BY e.id
       ORDER BY e.full_name ASC`
    )
    .all({ workDate, month }) as SewingWorkerCardDto[]
  return rows
}
