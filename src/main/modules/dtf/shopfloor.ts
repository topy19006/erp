import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { toMoneyInt, toQtyInt } from '@shared/money'
import { perHourToPerMinute } from '@shared/units'
import { writeAuditLog } from '@main/services/audit'
import { listDtfConsumables, listDtfConsumptionRates, saveDtfConsumptionRate } from './master'
import { resolveEntryShift } from '@main/modules/production/shiftDefaults'
import { packDtfGangSheet } from './nesting'
import { postDtfLaborAndOverheadToWip, postDtfWasteFromWip } from './postings'

export type DtfSheetStatus = 'planned' | 'printed' | 'cured' | 'cut_pressed' | 'done'

const SHEET_NEXT: Record<DtfSheetStatus, DtfSheetStatus[]> = {
  planned: ['printed'],
  printed: ['cured'],
  cured: ['cut_pressed', 'done'],
  cut_pressed: ['done'],
  done: []
}

function nextSheetNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(sheet_number, 9) AS INTEGER)), 0) + 1 AS nextSeq
       FROM dtf_sheets WHERE sheet_number LIKE ?`
    )
    .get(`SH-${yr}-%`) as { nextSeq: number }
  return `SH-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export function createDtfSheetFromOrders(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    orderIds: number[]
    rollItemId?: number | null
    rollId?: number | null
    printerId?: number | null
    qualityMode: 'draft' | 'normal' | 'high'
  }
) {
  if (input.orderIds.length === 0) throw new Error('يجب اختيار أمر واحد على الأقل')

  const designs: Array<{
    designKey: string
    orderRef: string
    name: string
    widthCm: number
    heightCm: number
    qty: number
    allowRotation: boolean
  }> = []

  for (const oid of input.orderIds) {
    const ord = sqlite
      .prepare(
        `SELECT id, order_number AS orderNumber, status
         FROM production_orders WHERE id = ? AND department = 'dtf'`
      )
      .get(oid) as { id: number; orderNumber: string; status: string } | undefined
    if (!ord) throw new Error(`الأمر غير موجود: ${oid}`)
    if (ord.status === 'draft' || ord.status === 'cancelled') {
      throw new Error(`يجب اعتماد الأمر ${ord.orderNumber} قبل إضافته للشيت`)
    }

    const ds = sqlite
      .prepare(
        `SELECT id, design_name AS designName, width_cm AS widthCm, height_cm AS heightCm,
                qty, allow_rotation AS allowRotation
         FROM dtf_order_designs WHERE production_order_id = ?`
      )
      .all(oid) as Array<{
      id: number
      designName: string
      widthCm: number
      heightCm: number
      qty: number
      allowRotation: number
    }>
    for (const d of ds) {
      designs.push({
        designKey: `${oid}-${d.id}`,
        orderRef: String(oid),
        name: d.designName,
        widthCm: d.widthCm,
        heightCm: d.heightCm,
        qty: d.qty,
        allowRotation: Boolean(d.allowRotation)
      })
    }
  }

  const sideMargin = getSettingNum(sqlite, 'dtf_side_margin_cm', 1)
  const topBottom = getSettingNum(sqlite, 'dtf_top_bottom_margin_cm', 1.5)
  const gap = getSettingNum(sqlite, 'dtf_design_gap_cm', 0.5)
  const maxLen = getSettingNum(sqlite, 'dtf_max_sheet_length_m', 5)

  const nest = packDtfGangSheet({
    designs,
    rollWidthCm: 60,
    sideMarginCm: sideMargin,
    topBottomMarginCm: topBottom,
    gapCm: gap,
    maxSheetLengthM: maxLen
  })

  const tx = sqlite.transaction(() => {
    const sheetNumber = nextSheetNumber(sqlite)
    const now = new Date().toISOString()
    const info = sqlite
      .prepare(
        `INSERT INTO dtf_sheets
         (sheet_number, roll_item_id, roll_id, printer_id, quality_mode, roll_width_cm,
          planned_length_m_int, used_length_m_int, spoiled_length_m_int, status, layout_svg, created_at)
         VALUES (?, ?, ?, ?, ?, 60, ?, 0, 0, 'planned', ?, ?)`
      )
      .run(
        sheetNumber,
        input.rollItemId ?? null,
        input.rollId ?? null,
        input.printerId ?? 1,
        input.qualityMode,
        toQtyInt(nest.totalFilmLengthM),
        nest.svgMarkup,
        now
      )
    const sheetId = Number(info.lastInsertRowid)

    const insOrd = sqlite.prepare(
      `INSERT INTO dtf_sheet_orders (sheet_id, production_order_id, design_area_m2_x10000, share_fraction_x10000)
       VALUES (?, ?, ?, ?)`
    )
    let runningShare = 0
    nest.orderShares.forEach((sh, idx) => {
      const isLast = idx === nest.orderShares.length - 1
      const shareX10000 = isLast
        ? 10000 - runningShare
        : Math.round(sh.shareFraction * 10000)
      runningShare += shareX10000
      insOrd.run(
        sheetId,
        Number(sh.orderRef),
        Math.round(sh.designAreaM2 * 10000),
        shareX10000
      )
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'dtf_sheets',
      recordId: String(sheetId),
      newValue: { sheetNumber, orders: input.orderIds, plannedLengthM: nest.totalFilmLengthM }
    })

    return { id: sheetId, sheetNumber, plannedLengthM: nest.totalFilmLengthM }
  })

  return tx()
}

export function listDtfSheets(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT id, sheet_number AS sheetNumber, printer_id AS printerId, quality_mode AS qualityMode,
              roll_width_cm AS rollWidthCm, planned_length_m_int AS plannedLengthMInt,
              used_length_m_int AS usedLengthMInt, spoiled_length_m_int AS spoiledLengthMInt,
              status, created_at AS createdAt
       FROM dtf_sheets ORDER BY id DESC`
    )
    .all() as Array<{
    id: number
    sheetNumber: string
    printerId: number | null
    qualityMode: string
    rollWidthCm: number
    plannedLengthMInt: number
    usedLengthMInt: number
    spoiledLengthMInt: number
    status: DtfSheetStatus
    createdAt: string
  }>
}

export function transitionDtfSheetStatus(
  sqlite: Database.Database,
  actorUserId: number,
  sheetId: number,
  nextStatus: DtfSheetStatus
) {
  const row = sqlite
    .prepare(`SELECT id, status FROM dtf_sheets WHERE id = ?`)
    .get(sheetId) as { id: number; status: DtfSheetStatus } | undefined
  if (!row) throw new Error('الشيت غير موجود')
  if (!(SHEET_NEXT[row.status] ?? []).includes(nextStatus)) {
    throw new Error(`انتقال حالة الشيت غير مسموح من (${row.status}) إلى (${nextStatus})`)
  }
  sqlite.prepare(`UPDATE dtf_sheets SET status = ? WHERE id = ?`).run(nextStatus, sheetId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'STATUS_TRANSITION',
    tableName: 'dtf_sheets',
    recordId: String(sheetId),
    newValue: { from: row.status, to: nextStatus }
  })
}

export interface RecordDtfSheetLogInput {
  sheetId: number
  workDate: string
  employeeId: number
  startTime: string
  endTime: string
  metersPrinted: number
  metersSpoiled: number
  spoilReason: string
  cmykInkMl: number
  whiteInkMl: number
  powderOutG: number
  powderReturnedG: number
  curingMinutes: number
  pressedGoodQty: number
  pressedDefectQty: number
  spoiledOwnGarments: number
  spoiledCustGarments: number
  /** وردية سطر التشغيل. فاضية = بتتحسب من وقت التسجيل. */
  shiftName?: string
}

export function recordDtfSheetLog(
  sqlite: Database.Database,
  actorUserId: number,
  input: RecordDtfSheetLogInput
) {
  const sheet = sqlite
    .prepare(
      `SELECT id, sheet_number AS sheetNumber, roll_id AS rollId, planned_length_m_int AS plannedMInt
       FROM dtf_sheets WHERE id = ?`
    )
    .get(input.sheetId) as
    | { id: number; sheetNumber: string; rollId: number | null; plannedMInt: number }
    | undefined
  if (!sheet) throw new Error('الشيت غير موجود')
  if (input.powderReturnedG > input.powderOutG) {
    throw new Error('البودرة المرتجعة لا يمكن أن تتجاوز المصروفة')
  }

  const tx = sqlite.transaction(() => {
    const now = new Date().toISOString()
    const printedInt = toQtyInt(input.metersPrinted)
    const spoiledInt = toQtyInt(input.metersSpoiled)

    const info = sqlite
      .prepare(
        `INSERT INTO dtf_sheet_logs
         (sheet_id, work_date, employee_id, start_time, end_time, meters_printed_int,
          meters_spoiled_int, spoil_reason, cmyk_ink_ml, white_ink_ml, powder_out_g,
          powder_returned_g, curing_minutes, pressed_good_qty, pressed_defect_qty,
          spoiled_own_garments, spoiled_cust_garments, shift_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sheet.id,
        input.workDate,
        input.employeeId,
        input.startTime,
        input.endTime,
        printedInt,
        spoiledInt,
        input.spoilReason,
        input.cmykInkMl,
        input.whiteInkMl,
        input.powderOutG,
        input.powderReturnedG,
        input.curingMinutes,
        input.pressedGoodQty,
        input.pressedDefectQty,
        input.spoiledOwnGarments,
        input.spoiledCustGarments,
        resolveEntryShift(sqlite, input.shiftName),
        now
      )
    const logId = Number(info.lastInsertRowid)

    sqlite
      .prepare(
        `UPDATE dtf_sheets
         SET used_length_m_int = used_length_m_int + ?,
             spoiled_length_m_int = spoiled_length_m_int + ?
         WHERE id = ?`
      )
      .run(printedInt, spoiledInt, sheet.id)

    // Compute real-event actual cost for this log & allocate across sheet orders by shareFraction
    const consumables = listDtfConsumables(sqlite)
    const filmPriceInt = consumables.find((c) => c.kind === 'film')?.effectiveUnitCostInt ?? 450000
    const cmykPerMlInt = consumables.find((c) => c.kind === 'cmyk_ink')?.derivedPerMlOrGInt ?? 6500
    const whitePerMlInt = consumables.find((c) => c.kind === 'white_ink')?.derivedPerMlOrGInt ?? 8000
    const powderPerGInt = consumables.find((c) => c.kind === 'powder')?.derivedPerMlOrGInt ?? 3500

    const filmCostInt = Math.round((input.metersPrinted + input.metersSpoiled) * filmPriceInt)
    const inkCostInt = input.cmykInkMl * cmykPerMlInt + input.whiteInkMl * whitePerMlInt
    const netPowderG = input.powderOutG - input.powderReturnedG
    const powderCostInt = netPowderG * powderPerGInt

    const laborPerHr = getSettingNum(sqlite, 'dtf_labor_rate_per_hour_egp', 50)
    const laborInt = toMoneyInt(
      new Decimal(input.curingMinutes).times(perHourToPerMinute(laborPerHr))
    )
    const overheadPerPc = getSettingNum(sqlite, 'overhead_per_piece_egp', 1.5)
    const overheadInt = toMoneyInt(new Decimal(input.pressedGoodQty).times(overheadPerPc))

    if (laborInt > 0 || overheadInt > 0) {
      postDtfLaborAndOverheadToWip(sqlite, sheet.sheetNumber, sheet.id, laborInt, overheadInt)
    }

    const spoilFilmInt = Math.round(input.metersSpoiled * filmPriceInt)
    if (spoilFilmInt > 0) {
      postDtfWasteFromWip(sqlite, sheet.sheetNumber, sheet.id, spoilFilmInt, 'own')
    }

    const totalActualInt = filmCostInt + inkCostInt + powderCostInt + laborInt + overheadInt

    const sheetOrders = sqlite
      .prepare(
        `SELECT production_order_id AS orderId, share_fraction_x10000 AS shareX10000
         FROM dtf_sheet_orders WHERE sheet_id = ? ORDER BY id ASC`
      )
      .all(sheet.id) as Array<{ orderId: number; shareX10000: number }>

    let runningAlloc = 0
    sheetOrders.forEach((so, idx) => {
      const isLast = idx === sheetOrders.length - 1
      const alloc = isLast
        ? totalActualInt - runningAlloc
        : Math.round((totalActualInt * so.shareX10000) / 10000)
      runningAlloc += alloc

      const ord = sqlite
        .prepare(`SELECT actual_cost_int AS actualInt, selling_price_int AS sellInt FROM production_orders WHERE id = ?`)
        .get(so.orderId) as { actualInt: number; sellInt: number }
      const nextActual = ord.actualInt + alloc
      const nextProfit = ord.sellInt - nextActual
      const nextMargin = ord.sellInt > 0 ? Math.round((nextProfit / ord.sellInt) * 10000) : 0
      sqlite
        .prepare(
          `UPDATE production_orders SET actual_cost_int = ?, profit_int = ?, profit_margin_pct_int = ? WHERE id = ?`
        )
        .run(nextActual, nextProfit, nextMargin, so.orderId)
      sqlite
        .prepare(`UPDATE dtf_order_details SET has_actual_data = 1 WHERE production_order_id = ?`)
        .run(so.orderId)
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE',
      tableName: 'dtf_sheet_logs',
      recordId: String(logId),
      newValue: { sheetNumber: sheet.sheetNumber, metersPrinted: input.metersPrinted }
    })

    return { id: logId }
  })

  return tx()
}

export function getDtfSheetSnapshot(sqlite: Database.Database, sheetId: number) {
  const sheet = sqlite
    .prepare(
      `SELECT id, sheet_number AS sheetNumber, status, planned_length_m_int AS plannedMInt,
              used_length_m_int AS usedMInt, spoiled_length_m_int AS spoiledMInt,
              roll_id AS rollId
       FROM dtf_sheets WHERE id = ?`
    )
    .get(sheetId) as
    | {
        id: number
        sheetNumber: string
        status: DtfSheetStatus
        plannedMInt: number
        usedMInt: number
        spoiledMInt: number
        rollId: number | null
      }
    | undefined
  if (!sheet) throw new Error('الشيت غير موجود')

  let issuedMeters = sheet.plannedMInt / 1000
  if (sheet.rollId) {
    const roll = sqlite
      .prepare(`SELECT initial_qty_int AS initInt FROM fabric_rolls WHERE id = ?`)
      .get(sheet.rollId) as { initInt: number } | undefined
    if (roll) issuedMeters = roll.initInt / 1000
  }

  const usedMeters = sheet.usedMInt / 1000
  const spoiledMeters = sheet.spoiledMInt / 1000
  const remainingMeters = Number((issuedMeters - usedMeters - spoiledMeters).toFixed(3))

  return {
    sheetId: sheet.id,
    sheetNumber: sheet.sheetNumber,
    status: sheet.status,
    issuedMeters,
    usedMeters,
    spoiledMeters,
    remainingMeters
  }
}

export function recordDtfMaintenance(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    printerId: number
    maintType: 'head_clean' | 'head_replace' | 'white_ink_maint'
    maintDate: string
    cost: number
    metersSinceLast: number
    notes: string
  }
) {
  const now = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO dtf_maintenance_logs
       (printer_id, maint_type, maint_date, cost_int, meters_since_last_int, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.printerId,
      input.maintType,
      input.maintDate,
      toMoneyInt(input.cost),
      toQtyInt(input.metersSinceLast),
      input.notes,
      now
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'dtf_maintenance_logs',
    recordId: String(id),
    newValue: input
  })
  return { id }
}

export function listDtfMaintenance(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT m.id, m.printer_id AS printerId, p.name AS printerName, m.maint_type AS maintType,
              m.maint_date AS maintDate, m.cost_int AS costInt,
              m.meters_since_last_int AS metersSinceLastInt, m.notes
       FROM dtf_maintenance_logs m
       JOIN dtf_printers p ON p.id = m.printer_id
       ORDER BY m.id DESC`
    )
    .all() as Array<{
    id: number
    printerId: number
    printerName: string
    maintType: string
    maintDate: string
    costInt: number
    metersSinceLastInt: number
    notes: string
  }>
}

export interface DtfCalibrationSuggestionDto {
  qualityMode: 'draft' | 'normal' | 'high'
  sampleSize: number
  suggestedCmykMlPerM2: number
  suggestedWhiteMlPerM2: number
  suggestedPowderGPerM2: number
  suggestedSpeedM2Hr: number
  suggestedDefectPct: number
}

export function getDtfCalibrationSuggestions(
  sqlite: Database.Database
): DtfCalibrationSuggestionDto[] {
  const rows = sqlite
    .prepare(
      `SELECT s.quality_mode AS qualityMode,
              COUNT(DISTINCT s.id) AS sampleSize,
              SUM(sl.cmyk_ink_ml) AS totalCmykMl,
              SUM(sl.white_ink_ml) AS totalWhiteMl,
              SUM(sl.powder_out_g - sl.powder_returned_g) AS totalPowderG,
              SUM(sl.meters_printed_int) / 1000.0 AS totalPrintedM,
              SUM(sl.meters_spoiled_int) / 1000.0 AS totalSpoiledM,
              SUM(sl.curing_minutes) AS totalMins,
              AVG(s.roll_width_cm) / 100.0 AS widthM
       FROM dtf_sheet_logs sl
       JOIN dtf_sheets s ON s.id = sl.sheet_id
       WHERE s.status = 'done'
       GROUP BY s.quality_mode
       HAVING totalPrintedM > 0`
    )
    .all() as Array<{
    qualityMode: 'draft' | 'normal' | 'high'
    sampleSize: number
    totalCmykMl: number
    totalWhiteMl: number
    totalPowderG: number
    totalPrintedM: number
    totalSpoiledM: number
    totalMins: number
    widthM: number
  }>

  return rows.map((r) => {
    const areaM2 = Math.max(0.01, r.totalPrintedM * r.widthM)
    const totalM = r.totalPrintedM + r.totalSpoiledM
    const hours = r.totalMins > 0 ? r.totalMins / 60 : 1
    return {
      qualityMode: r.qualityMode,
      sampleSize: r.sampleSize,
      suggestedCmykMlPerM2: Number((r.totalCmykMl / areaM2).toFixed(2)),
      suggestedWhiteMlPerM2: Number((r.totalWhiteMl / areaM2).toFixed(2)),
      suggestedPowderGPerM2: Number((r.totalPowderG / areaM2).toFixed(2)),
      suggestedSpeedM2Hr: Number((areaM2 / hours).toFixed(2)),
      suggestedDefectPct: totalM > 0 ? Number(((r.totalSpoiledM / totalM) * 100).toFixed(2)) : 0
    }
  })
}

export function applyDtfCalibration(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: DtfCalibrationSuggestionDto
): void {
  if (role !== 'admin' && role !== 'manager') {
    throw new Error('اعتماد معايرة DTF متاح للمدير أو مدير النظام فقط')
  }
  const existing = listDtfConsumptionRates(sqlite).find((r) => r.qualityMode === input.qualityMode)
  const now = new Date().toISOString()

  saveDtfConsumptionRate(sqlite, actorUserId, {
    qualityMode: input.qualityMode,
    cmykMlPerM2: input.suggestedCmykMlPerM2,
    whiteMlPerM2: input.suggestedWhiteMlPerM2,
    powderGPerM2: input.suggestedPowderGPerM2,
    defaultWhiteCoveragePct: existing?.defaultWhiteCoveragePct ?? 80,
    inkLossPct: existing?.inkLossPct ?? 5,
    powderLossPct: existing?.powderLossPct ?? 8,
    source: 'calibration_approved',
    calibratedAt: now.slice(0, 10),
    notes: `عينة ${input.sampleSize} شيت`
  })

  sqlite
    .prepare(
      `INSERT INTO dtf_calibration_logs
       (quality_mode, suggested_cmyk_ml_m2_x100, suggested_white_ml_m2_x100,
        suggested_powder_g_m2_x100, suggested_speed_m2_hr_x100, suggested_defect_pct_x100,
        sample_size, approved_by, approved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.qualityMode,
      Math.round(input.suggestedCmykMlPerM2 * 100),
      Math.round(input.suggestedWhiteMlPerM2 * 100),
      Math.round(input.suggestedPowderGPerM2 * 100),
      Math.round(input.suggestedSpeedM2Hr * 100),
      Math.round(input.suggestedDefectPct * 100),
      input.sampleSize,
      actorUserId,
      now
    )
}
