import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { MONEY_SCALE, toMoneyInt } from '@shared/money'
import { gramsToKg, perHourToPerMinute } from '@shared/units'
import { writeAuditLog } from '@main/services/audit'
import { postSilkLaborAndOverheadToWip, postSilkWasteFromWip } from './postings'
import { getSilkDefectBreakdown, resolveSilkDefectReason } from './defects'
import { resolveEntryShift } from '@main/modules/production/shiftDefaults'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export interface RecordSilkStageLogInput {
  productionOrderId: number
  workDate: string
  shiftName: string
  /** الماكينة (ساقية/مكبس). فاضية = غير مسجل. */
  machineName?: string
  employeeId: number
  goodQty: number
  defectQty: number
  setupMinutes: number
  printMinutes: number
  cureMinutes: number
  finishingMinutes: number
  orderColorId?: number | null
  inkOutG: number
  inkReturnedG: number
  spoiledOwnQty: number
  spoiledCustomerQty: number
  /** سبب العيب من القائمة الثابتة (حل 16) — إلزامي لو فيه عيوب. */
  defectReasonId?: number | null
  /** نص حر قديم — بيتحول لاسم السبب من القائمة لو فيه سبب مختار. */
  defectReason: string
  /** أجر القطعة على السطر ده (حل 17) — صفر يعني مش محسوب. */
  pieceRateInt?: number
}

export function recordSilkStageLog(
  sqlite: Database.Database,
  actorUserId: number,
  input: RecordSilkStageLogInput
) {
  const order = sqlite
    .prepare(
      `SELECT id, order_number AS orderNumber, status, qty, selling_price_int AS sellingPriceInt,
              actual_cost_int AS actualCostInt
       FROM production_orders
       WHERE id = ? AND department = 'silk_screen'`
    )
    .get(input.productionOrderId) as
    | {
        id: number
        orderNumber: string
        status: string
        qty: number
        sellingPriceInt: number
        actualCostInt: number
      }
    | undefined
  if (!order) throw new Error('أمر السلك سكرين غير موجود')
  if (order.status === 'draft' || order.status === 'cancelled') {
    throw new Error('يجب اعتماد الأمر قبل تسجيل الإنتاج')
  }
  if (input.inkReturnedG > input.inkOutG) {
    throw new Error('وزن الحبر المرتجع لا يمكن أن يتجاوز الحبر المصروف')
  }

  // العيب لازم يكون على سبب من القائمة الثابتة (حل 16): بيمنع تكرار النص الحر
  // اللي مابيتجمعش في تقرير، وبيمنع تسجيل عيب على سبب موقوف.
  let defectReasonId: number | null = null
  let defectReasonName = ''
  if (input.defectQty > 0) {
    if (!input.defectReasonId) {
      throw new Error('اختار سبب العيب من القائمة قبل تسجيل الكمية التالفة')
    }
    const reason = resolveSilkDefectReason(sqlite, input.defectReasonId)
    defectReasonId = reason.id
    defectReasonName = reason.nameAr
  }

  const totalDayMinsBefore = (
    sqlite
      .prepare(
        `SELECT COALESCE(SUM(setup_minutes + print_minutes + cure_minutes + finishing_minutes), 0) AS mins
         FROM silk_stage_logs
         WHERE employee_id = ? AND work_date = ?`
      )
      .get(input.employeeId, input.workDate) as { mins: number }
  ).mins

  const addedMins =
    input.setupMinutes + input.printMinutes + input.cureMinutes + input.finishingMinutes
  const shiftHours = getSettingNum(sqlite, 'silk_shift_hours', 8)
  const maxShiftMins = shiftHours * 60
  const shiftWarning =
    totalDayMinsBefore + addedMins > maxShiftMins
      ? `تنبيه: إجمالي دقائق العامل (${totalDayMinsBefore + addedMins} دقيقة) تجاوز ساعات الوردية (${maxShiftMins} دقيقة)`
      : null

  const tx = sqlite.transaction(() => {
    const now = new Date().toISOString()
    const info = sqlite
      .prepare(
        `INSERT INTO silk_stage_logs (production_order_id, work_date, shift_name, machine_name, employee_id, good_qty, defect_qty,
          setup_minutes, print_minutes, cure_minutes, finishing_minutes,
          order_color_id, ink_out_g, ink_returned_g, spoiled_own_qty, spoiled_customer_qty,
          defect_reason, defect_reason_id, piece_rate_int, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        order.id,
        input.workDate,
        resolveEntryShift(sqlite, input.shiftName),
        (input.machineName ?? '').trim(),
        input.employeeId,
        input.goodQty,
        input.defectQty,
        input.setupMinutes,
        input.printMinutes,
        input.cureMinutes,
        input.finishingMinutes,
        input.orderColorId ?? null,
        input.inkOutG,
        input.inkReturnedG,
        input.spoiledOwnQty,
        input.spoiledCustomerQty,
        defectReasonName,
        defectReasonId,
        Math.max(0, Math.round(input.pieceRateInt ?? 0)),
        now
      )
    const id = Number(info.lastInsertRowid)

    // Real-event actual cost calculation
    const laborPerHour = getSettingNum(sqlite, 'silk_labor_rate_per_hour_egp', 45)
    const laborEgp = new Decimal(addedMins).times(perHourToPerMinute(laborPerHour))
    const laborInt = toMoneyInt(laborEgp)
    const overheadPerPc = getSettingNum(sqlite, 'overhead_per_piece_egp', 1.5)
    const overheadInt = toMoneyInt(new Decimal(input.goodQty).times(overheadPerPc))

    let inkCostInt = 0
    const netInkG = input.inkOutG - input.inkReturnedG
    if (netInkG > 0 && input.orderColorId) {
      const col = sqlite
        .prepare(
          `SELECT t.fallback_price_per_kg_int AS fallbackInt, i.avg_cost_int AS itemCostInt
           FROM silk_order_colors oc
           LEFT JOIN silk_ink_types t ON t.id = oc.ink_type_id
           LEFT JOIN items i ON i.id = t.item_id
           WHERE oc.id = ?`
        )
        .get(input.orderColorId) as
        | { fallbackInt: number | null; itemCostInt: number | null }
        | undefined
      const priceInt = col?.itemCostInt || col?.fallbackInt || 3200000
      inkCostInt = toMoneyInt(gramsToKg(netInkG).times(new Decimal(priceInt).div(MONEY_SCALE)))
    }

    if (laborInt > 0 || overheadInt > 0) {
      postSilkLaborAndOverheadToWip(sqlite, order.orderNumber, order.id, laborInt, overheadInt)
    }

    let wasteInt = 0
    if (input.spoiledOwnQty > 0) {
      const matRow = sqlite
        .prepare(
          `SELECT i.avg_cost_int AS avgCostInt
           FROM silk_order_matrix m
           JOIN items i ON i.id = m.blank_item_id
           WHERE m.production_order_id = ? AND m.blanks_source = 'own'
           LIMIT 1`
        )
        .get(order.id) as { avgCostInt: number } | undefined
      if (matRow) {
        wasteInt = matRow.avgCostInt * input.spoiledOwnQty
        postSilkWasteFromWip(sqlite, order.orderNumber, order.id, wasteInt, 'own')
      }
    }

    const totalAddedActualInt = laborInt + overheadInt + inkCostInt + wasteInt
    const nextActual = order.actualCostInt + totalAddedActualInt
    const nextProfit = order.sellingPriceInt - nextActual
    const nextMargin =
      order.sellingPriceInt > 0 ? Math.round((nextProfit / order.sellingPriceInt) * 10000) : 0

    sqlite
      .prepare(
        `UPDATE production_orders
         SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ?
         WHERE id = ?`
      )
      .run(nextActual, nextProfit, nextMargin, order.id)
    sqlite
      .prepare(
        `UPDATE silkscreen_order_details SET has_actual_data = 1 WHERE production_order_id = ?`
      )
      .run(order.id)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'silk_stage_logs',
      recordId: String(id),
      newValue: { orderNumber: order.orderNumber, goodQty: input.goodQty, defectQty: input.defectQty }
    })

    return { id, shiftWarning }
  })

  return tx()
}

export function recordInkBatch(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    productionOrderId: number
    recipeId?: number | null
    inkTypeId?: number | null
    mixDate: string
    batchWeightG: number
    notes: string
  }
) {
  const now = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO silk_ink_batches
       (production_order_id, recipe_id, ink_type_id, mix_date, batch_weight_g, leftover_g, leftover_action, notes, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 'none', ?, ?)`
    )
    .run(
      input.productionOrderId,
      input.recipeId ?? null,
      input.inkTypeId ?? null,
      input.mixDate,
      input.batchWeightG,
      input.notes ?? '',
      now
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'silk_ink_batches',
    recordId: String(id),
    newValue: { batchWeightG: input.batchWeightG }
  })
  return { id }
}

export function closeInkBatch(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    batchId: number
    leftoverG: number
    leftoverAction: 'return_to_stock' | 'scrapped'
  }
) {
  sqlite
    .prepare(
      `UPDATE silk_ink_batches SET leftover_g = ?, leftover_action = ? WHERE id = ?`
    )
    .run(input.leftoverG, input.leftoverAction, input.batchId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE',
    tableName: 'silk_ink_batches',
    recordId: String(input.batchId),
    newValue: { leftoverG: input.leftoverG, leftoverAction: input.leftoverAction }
  })
}

export function getSilkShopFloorSnapshot(sqlite: Database.Database, orderId: number) {
  const order = sqlite
    .prepare(`SELECT id, order_number AS orderNumber, qty FROM production_orders WHERE id = ?`)
    .get(orderId) as { id: number; orderNumber: string; qty: number } | undefined
  if (!order) throw new Error('أمر السلك سكرين غير موجود')

  const matAgg = sqlite
    .prepare(
      `SELECT COALESCE(SUM(issued_qty), 0) AS issuedQty
       FROM silk_order_matrix WHERE production_order_id = ?`
    )
    .get(orderId) as { issuedQty: number }

  const blanksIn = matAgg.issuedQty > 0 ? matAgg.issuedQty : order.qty

  const logAgg = sqlite
    .prepare(
      `SELECT COALESCE(SUM(good_qty), 0) AS goodQty,
              COALESCE(SUM(defect_qty), 0) AS defectQty,
              COALESCE(SUM(setup_minutes + print_minutes + cure_minutes + finishing_minutes), 0) AS totalMinutes,
              COALESCE(SUM(ink_out_g - ink_returned_g), 0) AS netInkG
       FROM silk_stage_logs WHERE production_order_id = ?`
    )
    .get(orderId) as {
    goodQty: number
    defectQty: number
    totalMinutes: number
    netInkG: number
  }

  const remainingQty = blanksIn - logAgg.goodQty - logAgg.defectQty

  const colorConsumption = sqlite
    .prepare(
      `SELECT oc.id, oc.color_name AS colorName, oc.planned_ink_g AS plannedInkG,
              COALESCE(SUM(sl.ink_out_g - sl.ink_returned_g), 0) AS actualInkG
       FROM silk_order_colors oc
       LEFT JOIN silk_stage_logs sl ON sl.order_color_id = oc.id
       WHERE oc.production_order_id = ?
       GROUP BY oc.id
       ORDER BY oc.sort_order ASC`
    )
    .all(orderId) as Array<{
    id: number
    colorName: string
    plannedInkG: number
    actualInkG: number
  }>

  const batches = sqlite
    .prepare(
      `SELECT id, recipe_id AS recipeId, ink_type_id AS inkTypeId, mix_date AS mixDate,
              batch_weight_g AS batchWeightG, leftover_g AS leftoverG,
              leftover_action AS leftoverAction, notes
       FROM silk_ink_batches WHERE production_order_id = ? ORDER BY id DESC`
    )
    .all(orderId) as Array<{
    id: number
    recipeId: number | null
    inkTypeId: number | null
    mixDate: string
    batchWeightG: number
    leftoverG: number
    leftoverAction: string
    notes: string
  }>

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    blanksIn,
    goodQty: logAgg.goodQty,
    defectQty: logAgg.defectQty,
    remainingQty,
    totalMinutes: logAgg.totalMinutes,
    netInkG: logAgg.netInkG,
    colorConsumption,
    batches,
    /** توزيع العيوب على الأسباب — عشان يعرف العيب اللي بيتكرر سببه إيه. */
    defectsByReason: getSilkDefectBreakdown(sqlite, orderId)
  }
}

export interface SilkCalibrationSuggestionDto {
  inkTypeId: number
  inkName: string
  meshCount: number
  fabricType: string
  sampleSize: number
  currentDepositGPerCm2: number
  suggestedDepositGPerCm2: number
  suggestedDefectPct: number
  suggestedPiecesPerHour: number
}

export function getSilkCalibrationSuggestions(
  sqlite: Database.Database
): SilkCalibrationSuggestionDto[] {
  const rows = sqlite
    .prepare(
      `SELECT oc.ink_type_id AS inkTypeId,
              t.name AS inkName,
              oc.mesh_count AS meshCount,
              sod.fabric_type AS fabricType,
              COUNT(DISTINCT po.id) AS sampleSize,
              SUM(sl.ink_out_g - sl.ink_returned_g) AS totalInkG,
              SUM(sl.good_qty + sl.defect_qty) AS totalG,
              SUM(sl.defect_qty) AS totalDefect,
              SUM(sl.print_minutes) AS totalPrintMin,
              AVG(oc.area_cm2 * (oc.coverage_pct / 100.0)) AS avgEffectiveArea
       FROM silk_stage_logs sl
       JOIN production_orders po ON po.id = sl.production_order_id
       JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       JOIN silk_order_colors oc ON oc.id = sl.order_color_id
       JOIN silk_ink_types t ON t.id = oc.ink_type_id
       WHERE po.status IN ('completed', 'delivered')
         AND sl.order_color_id IS NOT NULL
       GROUP BY oc.ink_type_id, oc.mesh_count, sod.fabric_type
       HAVING totalG > 0 AND totalInkG > 0`
    )
    .all() as Array<{
    inkTypeId: number
    inkName: string
    meshCount: number
    fabricType: string
    sampleSize: number
    totalInkG: number
    totalG: number
    totalDefect: number
    totalPrintMin: number
    avgEffectiveArea: number
  }>

  return rows.map((r) => {
    const depRow = sqlite
      .prepare(
        `SELECT grams_per_cm2_x10000 AS gX10000
         FROM silk_ink_deposits
         WHERE ink_type_id = ? AND mesh_count = ? AND fabric_type = ?
         LIMIT 1`
      )
      .get(r.inkTypeId, r.meshCount, r.fabricType) as { gX10000: number } | undefined

    const denom = r.totalG * Math.max(1, r.avgEffectiveArea)
    const suggestedDepositGPerCm2 = Number((r.totalInkG / denom).toFixed(4))
    const suggestedDefectPct = Number(((r.totalDefect / r.totalG) * 100).toFixed(2))
    const suggestedPiecesPerHour =
      r.totalPrintMin > 0 ? Math.round((r.totalG / r.totalPrintMin) * 60) : 120

    return {
      inkTypeId: r.inkTypeId,
      inkName: r.inkName,
      meshCount: r.meshCount,
      fabricType: r.fabricType,
      sampleSize: r.sampleSize,
      currentDepositGPerCm2: depRow ? depRow.gX10000 / 10000 : 0.0045,
      suggestedDepositGPerCm2,
      suggestedDefectPct,
      suggestedPiecesPerHour
    }
  })
}

export function applyCalibrationSuggestion(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: {
    inkTypeId: number
    meshCount: number
    fabricType: string
    suggestedDepositGPerCm2: number
    suggestedDefectPct: number
    suggestedPiecesPerHour: number
    sampleSize: number
  }
): void {
  if (role !== 'admin' && role !== 'manager') {
    throw new Error('اعتماد المعايرة متاح للمدير أو مدير النظام فقط')
  }

  const gX10000 = Math.round(input.suggestedDepositGPerCm2 * 10000)
  const now = new Date().toISOString()

  const tx = sqlite.transaction(() => {
    const existing = sqlite
      .prepare(
        `SELECT id FROM silk_ink_deposits
         WHERE ink_type_id = ? AND mesh_count = ? AND fabric_type = ?`
      )
      .get(input.inkTypeId, input.meshCount, input.fabricType) as { id: number } | undefined

    if (existing) {
      sqlite
        .prepare(
          `UPDATE silk_ink_deposits
           SET grams_per_cm2_x10000 = ?, source = 'calibration_approved', calibrated_at = ?, is_example = 0
           WHERE id = ?`
        )
        .run(gX10000, now.slice(0, 10), existing.id)
    } else {
      sqlite
        .prepare(
          `INSERT INTO silk_ink_deposits
           (ink_type_id, mesh_count, fabric_type, grams_per_cm2_x10000, source, calibrated_at, notes, is_example)
           VALUES (?, ?, ?, ?, 'calibration_approved', ?, 'معايرة معتمدة من أوامر منتهية', 0)`
        )
        .run(input.inkTypeId, input.meshCount, input.fabricType, gX10000, now.slice(0, 10))
    }

    sqlite
      .prepare(
        `INSERT INTO silk_calibration_logs
         (ink_type_id, mesh_count, fabric_type, suggested_deposit_g_x10000,
          suggested_defect_pct_x100, suggested_pieces_per_hour, sample_size, approved_by, approved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.inkTypeId,
        input.meshCount,
        input.fabricType,
        gX10000,
        Math.round(input.suggestedDefectPct * 100),
        input.suggestedPiecesPerHour,
        input.sampleSize,
        actorUserId,
        now
      )

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CALIBRATE',
      tableName: 'silk_ink_deposits',
      recordId: `${input.inkTypeId}-${input.meshCount}-${input.fabricType}`,
      newValue: input
    })
  })

  tx()
}
