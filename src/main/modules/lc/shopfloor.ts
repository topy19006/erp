import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { mm2ToCm2, perHourToPerMinute } from '@shared/units'
import { writeAuditLog } from '@main/services/audit'
import { listLcMachines, listLcMaterials } from './master'
import { resolveEntryShift } from '@main/modules/production/shiftDefaults'
import { packLcMaterial } from './nesting'
import {
  postLcLaborAndOverheadToWip,
  postLcRemnantReturnToStock,
  postLcWasteFromWip
} from './postings'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

function nextLcSheetNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(sheet_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM lc_sheets WHERE sheet_number LIKE ?`
    )
    .get(`LCS-${yr}-%`) as { nextSeq: number }
  return `LCS-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export function createLcSheetFromOrders(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    orderIds: number[]
    machineId: number
    materialId: number
    ownerType?: 'own' | 'customer' | 'remnant'
    remnantId?: number | null
    issuedQty?: number
    overIssueReason?: string
  }
): { sheetId: number; sheetNumber: string; plannedQty: number; efficiencyPct: number } {
  if (input.orderIds.length === 0) throw new Error('يجب اختيار أمر واحد على الأقل')
  const machine = listLcMachines(sqlite).find((m) => m.id === input.machineId)
  if (!machine) throw new Error('الماكينة غير موجودة')
  const material = listLcMaterials(sqlite).find((m) => m.id === input.materialId)
  if (!material) throw new Error('الخامة غير موجودة')

  const lineRows: Array<{
    orderId: number
    orderNumber: string
    lineId: number
    designName: string
    widthMm: number
    heightMm: number
    qty: number
    allowRotation: boolean
    areaCm2: number
  }> = []

  for (const oid of input.orderIds) {
    const ord = sqlite
      .prepare(
        `SELECT id, order_number AS orderNumber, status
         FROM production_orders WHERE id = ? AND department = 'lc'`
      )
      .get(oid) as { id: number; orderNumber: string; status: string } | undefined
    if (!ord) throw new Error(`الأمر غير موجود: ${oid}`)
    if (ord.status === 'draft' || ord.status === 'cancelled') {
      throw new Error(`يجب اعتماد الأمر ${ord.orderNumber} قبل إضافته للوح`)
    }

    const lines = sqlite
      .prepare(
        `SELECT id, design_name AS designName, width_mm AS widthMm, height_mm AS heightMm,
                qty, allow_rotation AS allowRotation
         FROM lc_order_lines WHERE production_order_id = ?`
      )
      .all(oid) as Array<{
      id: number
      designName: string
      widthMm: number
      heightMm: number
      qty: number
      allowRotation: number
    }>
    for (const l of lines) {
      const areaCm2 = mm2ToCm2(l.widthMm * l.heightMm).toNumber() * l.qty
      lineRows.push({
        orderId: oid,
        orderNumber: ord.orderNumber,
        lineId: l.id,
        designName: l.designName,
        widthMm: l.widthMm,
        heightMm: l.heightMm,
        qty: l.qty,
        allowRotation: Boolean(l.allowRotation),
        areaCm2
      })
    }
  }

  const sideMarginMm = getSettingNum(sqlite, 'lc_side_margin_mm', 10)
  const minRemnantCm2 = getSettingNum(sqlite, 'lc_min_remnant_cm2', 100)

  const nest = packLcMaterial({
    designs: lineRows.map((l) => ({
      designKey: `${l.orderId}-${l.lineId}`,
      orderRef: String(l.orderId),
      name: l.designName,
      widthMm: l.widthMm,
      heightMm: l.heightMm,
      qty: l.qty,
      allowRotation: l.allowRotation
    })),
    formatType: material.formatType,
    stockWidthMm: material.widthMm,
    stockLengthMm: material.lengthMm,
    marginMm: sideMarginMm,
    kerfMm: 0.2,
    minRemnantCm2
  })

  const plannedQty = material.formatType === 'sheet' ? nest.sheetsCount : nest.rollLengthUsedM
  const issuedQty = input.issuedQty ?? plannedQty
  const thresholdPct = getSettingNum(sqlite, 'lc_over_issue_threshold_pct', 10)
  if (plannedQty > 0 && issuedQty > plannedQty * (1 + thresholdPct / 100)) {
    if (!input.overIssueReason?.trim()) {
      throw new Error(`تجاوز الصرف الحد المسموح (${thresholdPct}%) — يجب كتابة سبب التجاوز`)
    }
  }

  const totalAreaCm2 = lineRows.reduce((s, l) => s + l.areaCm2, 0)

  const tx = sqlite.transaction(() => {
    const sheetNumber = nextLcSheetNumber(sqlite)
    const now = new Date().toISOString()
    const sheetRes = sqlite
      .prepare(
        `INSERT INTO lc_sheets
           (sheet_number, machine_id, material_id, owner_type, remnant_id, status,
            planned_qty_x100, issued_qty_x100, over_issue_reason, packing_efficiency_pct_x100,
            layout_svg, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sheetNumber,
        input.machineId,
        input.materialId,
        input.ownerType ?? 'own',
        input.remnantId ?? null,
        Math.round(plannedQty * 100),
        Math.round(issuedQty * 100),
        input.overIssueReason ?? '',
        Math.round(nest.packingEfficiencyPct * 100),
        nest.svgMarkup,
        actorUserId,
        now
      )
    const sheetId = Number(sheetRes.lastInsertRowid)

    const insShare = sqlite.prepare(
      `INSERT INTO lc_sheet_shares
         (sheet_id, production_order_id, order_line_id, design_area_cm2_x100, area_share_pct_x100, allocated_cost_int)
       VALUES (?, ?, ?, ?, ?, 0)`
    )

    let runningPctX100 = 0
    lineRows.forEach((l, idx) => {
      const pctX100 =
        idx === lineRows.length - 1
          ? Math.max(0, 10000 - runningPctX100)
          : totalAreaCm2 > 0
            ? Math.round((l.areaCm2 / totalAreaCm2) * 10000)
            : Math.round(10000 / lineRows.length)
      runningPctX100 += pctX100
      insShare.run(sheetId, l.orderId, l.lineId, Math.round(l.areaCm2 * 100), pctX100)
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_SHEET_CREATE',
      tableName: 'lc_sheets',
      recordId: String(sheetId),
      newValue: { sheetNumber, orderIds: input.orderIds, plannedQty, issuedQty }
    })

    return {
      sheetId,
      sheetNumber,
      plannedQty,
      efficiencyPct: nest.packingEfficiencyPct
    }
  })

  return tx()
}

export function getLcSheetMaterialBalance(sqlite: Database.Database, sheetId: number) {
  const sheet = sqlite
    .prepare(
      `SELECT s.issued_qty_x100 AS issuedX100, m.width_mm AS widthMm, m.length_mm AS lengthMm,
              m.format_type AS formatType
       FROM lc_sheets s
       JOIN lc_materials m ON m.id = s.material_id
       WHERE s.id = ?`
    )
    .get(sheetId) as
    | { issuedX100: number; widthMm: number; lengthMm: number; formatType: 'sheet' | 'roll' }
    | undefined
  if (!sheet) throw new Error('اللوح غير موجود')

  const logs = sqlite
    .prepare(
      `SELECT COALESCE(SUM(used_qty_x100), 0) AS usedX100,
              COALESCE(SUM(spoiled_qty_x100), 0) AS spoiledX100,
              COALESCE(SUM(remnant_returned_area_cm2_x100), 0) AS remnantAreaX100
       FROM lc_shopfloor_logs WHERE sheet_id = ?`
    )
    .get(sheetId) as { usedX100: number; spoiledX100: number; remnantAreaX100: number }

  const unitAreaCm2 = (
    sheet.formatType === 'sheet'
      ? mm2ToCm2(sheet.widthMm * sheet.lengthMm)
      : mm2ToCm2(sheet.widthMm * 1000)
  ).toNumber() // per meter of roll
  const issued = new Decimal(sheet.issuedX100).div(100).toNumber()
  const used = new Decimal(logs.usedX100).div(100).toNumber()
  const spoiled = new Decimal(logs.spoiledX100).div(100).toNumber()
  const remnants =
    unitAreaCm2 > 0
      ? new Decimal(logs.remnantAreaX100).div(100).div(unitAreaCm2).toDecimalPlaces(4).toNumber()
      : 0
  const remaining = new Decimal(issued)
    .minus(used)
    .minus(spoiled)
    .minus(remnants)
    .toDecimalPlaces(4)
    .toNumber()

  return { issued, used, spoiled, remnants, remaining }
}

export interface RecordLcShopfloorInput {
  sheetId: number
  /** وردية سطر التشغيل. فاضية = بتتحسب من وقت التسجيل. */
  shiftName?: string
  productionOrderId?: number | null
  operatorName: string
  startedAt?: string
  endedAt?: string
  actualMinutes: number
  finishingMinutes?: number
  goodPieces: number
  defectPieces: number
  spoiledPieces: number
  spoilReason?: string
  usedQty: number
  spoiledQty: number
  remnantWidthMm?: number
  remnantLengthMm?: number
  actualSpeedMmS?: number | null
  actualPowerPct?: number | null
  actualCutMeters?: number
}

export function recordLcShopfloorLog(
  sqlite: Database.Database,
  actorUserId: number,
  input: RecordLcShopfloorInput
) {
  const sheet = sqlite
    .prepare(
      `SELECT s.id, s.sheet_number AS sheetNumber, s.machine_id AS machineId,
              s.material_id AS materialId, s.owner_type AS ownerType,
              s.issued_qty_x100 AS issuedX100, m.width_mm AS widthMm,
              m.length_mm AS lengthMm, m.format_type AS formatType,
              (SELECT unit_cost_int FROM v_lc_material_price WHERE material_id = m.id) AS unitCostInt
       FROM lc_sheets s
       JOIN lc_materials m ON m.id = s.material_id
       WHERE s.id = ?`
    )
    .get(input.sheetId) as
    | {
        id: number
        sheetNumber: string
        machineId: number
        materialId: number
        ownerType: 'own' | 'customer' | 'remnant'
        issuedX100: number
        widthMm: number
        lengthMm: number
        formatType: 'sheet' | 'roll'
        unitCostInt: number
      }
    | undefined
  if (!sheet) throw new Error('اللوح غير موجود')

  const machine = listLcMachines(sqlite).find((m) => m.id === sheet.machineId)
  if (!machine) throw new Error('الماكينة غير موجودة')

  const remW = input.remnantWidthMm ?? 0
  const remL = input.remnantLengthMm ?? 0
  const remAreaCm2 = remW > 0 && remL > 0 ? mm2ToCm2(remW * remL).toNumber() : 0
  const unitAreaCm2 = (
    sheet.formatType === 'sheet'
      ? mm2ToCm2(sheet.widthMm * sheet.lengthMm)
      : mm2ToCm2(sheet.widthMm * 1000)
  ).toNumber()
  const remUnits = unitAreaCm2 > 0 ? remAreaCm2 / unitAreaCm2 : 0

  const currentBalance = getLcSheetMaterialBalance(sqlite, input.sheetId)
  const projectedRemaining = new Decimal(currentBalance.remaining)
    .minus(input.usedQty)
    .minus(input.spoiledQty)
    .minus(remUnits)
    .toNumber()
  if (projectedRemaining < -0.001) {
    throw new Error('الكمية المستخدمة والتالفة والبواقي تتجاوز الكمية المصروفة للوح')
  }

  const laborRatePerHour = getSettingNum(sqlite, 'lc_labor_rate_per_hour_egp', 45)
  const overheadPct = getSettingNum(sqlite, 'lc_overhead_rate', 30)
  const minRemnantCm2 = getSettingNum(sqlite, 'lc_min_remnant_cm2', 100)
  const remnantCreditPct = getSettingNum(sqlite, 'lc_remnant_credit_pct', 60)

  const totalMins = input.actualMinutes + (input.finishingMinutes ?? 0)
  const laborEgp = new Decimal(totalMins).mul(perHourToPerMinute(laborRatePerHour))
  const overheadEgp = laborEgp.mul(overheadPct).div(100)
  const machineEgp = new Decimal(input.actualMinutes).mul(
    new Decimal(machine.derivedCostPerMinInt + machine.derivedWearPerMinInt).div(10000)
  )
  const bladeEgp = new Decimal(input.actualCutMeters ?? 0).mul(
    new Decimal(machine.derivedBladeWearPerMeterInt).div(10000)
  )

  const unitCostEgp = new Decimal(sheet.unitCostInt).div(10000)
  const matUsedEgp =
    sheet.ownerType === 'customer' ? new Decimal(0) : unitCostEgp.mul(input.usedQty)
  const wasteEgp =
    sheet.ownerType === 'customer' ? new Decimal(0) : unitCostEgp.mul(input.spoiledQty)
  const remValueEgp =
    sheet.ownerType === 'customer'
      ? new Decimal(0)
      : unitCostEgp.mul(remUnits).mul(remnantCreditPct).div(100)

  const actualCostInt = toMoneyInt(
    matUsedEgp.plus(wasteEgp).minus(remValueEgp).plus(laborEgp).plus(overheadEgp).plus(machineEgp).plus(bladeEgp)
  )
  const laborInt = toMoneyInt(laborEgp)
  const overheadInt = toMoneyInt(overheadEgp)
  const wasteInt = toMoneyInt(wasteEgp)
  const remValueInt = toMoneyInt(remValueEgp)

  const tx = sqlite.transaction(() => {
    const now = new Date().toISOString()
    const shares = sqlite
      .prepare(
        `SELECT id, production_order_id AS productionOrderId, area_share_pct_x100 AS sharePctX100
         FROM lc_sheet_shares WHERE sheet_id = ?`
      )
      .all(input.sheetId) as Array<{
      id: number
      productionOrderId: number
      sharePctX100: number
    }>

    const primaryOrderId =
      input.productionOrderId ?? (shares.length === 1 ? shares[0]!.productionOrderId : null)

    const logRes = sqlite
      .prepare(
        `INSERT INTO lc_shopfloor_logs
           (sheet_id, production_order_id, machine_id, operator_name, started_at, ended_at,
            actual_minutes_x100, finishing_minutes_x100, good_pieces, defect_pieces, spoiled_pieces,
            spoil_reason, used_qty_x100, spoiled_qty_x100, remnant_returned_area_cm2_x100,
            remnant_width_mm, remnant_length_mm, actual_speed_mm_s, actual_power_pct,
            actual_cut_meters_x100, actual_cost_int, created_by, shift_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.sheetId,
        primaryOrderId,
        sheet.machineId,
        input.operatorName,
        input.startedAt ?? now,
        input.endedAt ?? now,
        Math.round(input.actualMinutes * 100),
        Math.round((input.finishingMinutes ?? 0) * 100),
        input.goodPieces,
        input.defectPieces,
        input.spoiledPieces,
        input.spoilReason ?? '',
        Math.round(input.usedQty * 100),
        Math.round(input.spoiledQty * 100),
        Math.round(remAreaCm2 * 100),
        remW,
        remL,
        input.actualSpeedMmS ?? null,
        input.actualPowerPct ?? null,
        Math.round((input.actualCutMeters ?? 0) * 100),
        actualCostInt,
        actorUserId,
        resolveEntryShift(sqlite, input.shiftName),
        now
      )
    const logId = Number(logRes.lastInsertRowid)

    // Allocate actual cost across shared sheet orders by design-area share
    if (shares.length > 0 && actualCostInt > 0) {
      let allocatedSum = 0
      shares.forEach((sh, idx) => {
        const alloc =
          idx === shares.length - 1
            ? Math.max(0, actualCostInt - allocatedSum)
            : Math.round((actualCostInt * sh.sharePctX100) / 10000)
        allocatedSum += alloc
        sqlite
          .prepare(
            `UPDATE lc_sheet_shares
             SET allocated_cost_int = allocated_cost_int + ?
             WHERE id = ?`
          )
          .run(alloc, sh.id)
      })
    }

    // Return usable remnant to stock
    let remnantId: number | null = null
    if (remAreaCm2 >= minRemnantCm2 && remW > 0 && remL > 0) {
      const remRes = sqlite
        .prepare(
          `INSERT INTO lc_remnants
             (material_id, width_mm, length_mm, is_irregular, owner_type, owner_customer_id,
              location, is_usable, created_at)
           VALUES (?, ?, ?, 0, ?, NULL, 'LC', 1, ?)`
        )
        .run(sheet.materialId, remW, remL, sheet.ownerType === 'customer' ? 'customer' : 'own', now)
      remnantId = Number(remRes.lastInsertRowid)
      if (remValueInt > 0) {
        postLcRemnantReturnToStock(sqlite, sheet.sheetNumber, logId, remValueInt, sheet.ownerType)
      }
    }

    sqlite.prepare(`UPDATE lc_sheets SET status = 'done' WHERE id = ?`).run(input.sheetId)

    postLcLaborAndOverheadToWip(sqlite, sheet.sheetNumber, logId, laborInt, overheadInt)
    if (wasteInt > 0) {
      postLcWasteFromWip(sqlite, sheet.sheetNumber, logId, wasteInt, sheet.ownerType)
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_SHOPFLOOR_LOG',
      tableName: 'lc_shopfloor_logs',
      recordId: String(logId),
      newValue: { sheetId: input.sheetId, actualCostInt, remnantId }
    })

    return {
      logId,
      actualCostInt,
      remnantId,
      balance: getLcSheetMaterialBalance(sqlite, input.sheetId)
    }
  })

  return tx()
}

export function getLcMaintenanceStatus(sqlite: Database.Database) {
  const tubeAlertHours = getSettingNum(sqlite, 'lc_tube_alert_hours', 3500)
  const lensAlertHours = getSettingNum(sqlite, 'lc_lens_alert_hours', 400)
  const bladeAlertMeters = getSettingNum(sqlite, 'lc_blade_alert_meters', 800)

  const machines = listLcMachines(sqlite)
  const alerts: Array<{
    machineId: number
    machineName: string
    kind: 'tube_replacement' | 'lens_cleaning' | 'blade_change'
    message: string
    currentValue: number
    threshold: number
  }> = []

  const summary = machines.map((m) => {
    const lastTube = sqlite
      .prepare(
        `SELECT COALESCE(MAX(performed_at), '') AS dt
         FROM lc_maintenance_logs WHERE machine_id = ? AND event_type = 'tube_replacement'`
      )
      .get(m.id) as { dt: string }
    const lastLens = sqlite
      .prepare(
        `SELECT COALESCE(MAX(performed_at), '') AS dt
         FROM lc_maintenance_logs WHERE machine_id = ? AND event_type = 'lens_cleaning'`
      )
      .get(m.id) as { dt: string }
    const lastBlade = sqlite
      .prepare(
        `SELECT COALESCE(MAX(performed_at), '') AS dt
         FROM lc_maintenance_logs WHERE machine_id = ? AND event_type = 'blade_change'`
      )
      .get(m.id) as { dt: string }

    const tubeRow = sqlite
      .prepare(
        `SELECT COALESCE(SUM(actual_minutes_x100), 0) AS minsX100
         FROM lc_shopfloor_logs WHERE machine_id = ? AND created_at > ?`
      )
      .get(m.id, lastTube.dt) as { minsX100: number }
    const lensRow = sqlite
      .prepare(
        `SELECT COALESCE(SUM(actual_minutes_x100), 0) AS minsX100
         FROM lc_shopfloor_logs WHERE machine_id = ? AND created_at > ?`
      )
      .get(m.id, lastLens.dt) as { minsX100: number }
    const bladeRow = sqlite
      .prepare(
        `SELECT COALESCE(SUM(actual_cut_meters_x100), 0) AS metersX100
         FROM lc_shopfloor_logs WHERE machine_id = ? AND created_at > ?`
      )
      .get(m.id, lastBlade.dt) as { metersX100: number }

    const tubeHours = new Decimal(tubeRow.minsX100).div(100).div(60).toDecimalPlaces(2).toNumber()
    const lensHours = new Decimal(lensRow.minsX100).div(100).div(60).toDecimalPlaces(2).toNumber()
    const bladeMeters = new Decimal(bladeRow.metersX100).div(100).toDecimalPlaces(2).toNumber()

    if (m.machineType === 'co2_laser' && tubeHours >= tubeAlertHours) {
      alerts.push({
        machineId: m.id,
        machineName: m.name,
        kind: 'tube_replacement',
        message: `تنبيه صيانة أنبوب الليزر للماكينة ${m.name}: ${tubeHours} ساعة من أصل ${tubeAlertHours}`,
        currentValue: tubeHours,
        threshold: tubeAlertHours
      })
    }
    if (m.machineType === 'co2_laser' && lensHours >= lensAlertHours) {
      alerts.push({
        machineId: m.id,
        machineName: m.name,
        kind: 'lens_cleaning',
        message: `تنبيه تنظيف العدسات/المرايا للماكينة ${m.name}: ${lensHours} ساعة`,
        currentValue: lensHours,
        threshold: lensAlertHours
      })
    }
    if (m.machineType === 'cutter_plotter' && bladeMeters >= bladeAlertMeters) {
      alerts.push({
        machineId: m.id,
        machineName: m.name,
        kind: 'blade_change',
        message: `تنبيه تغيير شفرة البلوتر للماكينة ${m.name}: ${bladeMeters} متر`,
        currentValue: bladeMeters,
        threshold: bladeAlertMeters
      })
    }

    return {
      machineId: m.id,
      machineName: m.name,
      machineType: m.machineType,
      tubeHours,
      lensHours,
      bladeMeters
    }
  })

  const logs = sqlite
    .prepare(
      `SELECT l.id, l.machine_id AS machineId, m.name AS machineName, l.event_type AS eventType,
              l.cost_int AS costInt, l.notes, l.performed_at AS performedAt
       FROM lc_maintenance_logs l
       JOIN lc_machines m ON m.id = l.machine_id
       ORDER BY l.id DESC LIMIT 50`
    )
    .all()

  return { summary, alerts, logs }
}

export function recordLcMaintenanceLog(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    machineId: number
    eventType: 'tube_replacement' | 'lens_cleaning' | 'blade_change' | 'general'
    costEgp: number
    notes?: string
  }
) {
  const statusBefore = getLcMaintenanceStatus(sqlite).summary.find(
    (s) => s.machineId === input.machineId
  )
  const res = sqlite
    .prepare(
      `INSERT INTO lc_maintenance_logs
         (machine_id, event_type, cost_int, hours_at_event_x100, meters_at_event_x100, notes, performed_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.machineId,
      input.eventType,
      toMoneyInt(input.costEgp),
      Math.round((statusBefore?.tubeHours ?? 0) * 100),
      Math.round((statusBefore?.bladeMeters ?? 0) * 100),
      input.notes ?? '',
      new Date().toISOString(),
      actorUserId
    )
  const id = Number(res.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'LC_MAINTENANCE_LOG',
    tableName: 'lc_maintenance_logs',
    recordId: String(id),
    newValue: input
  })
  return { id }
}

export function suggestLcCalibration(
  sqlite: Database.Database,
  input: { machineId: number; materialId: number; operation: 'cut' | 'engrave' | 'plotter_cut' }
) {
  const rows = sqlite
    .prepare(
      `SELECT sf.actual_minutes_x100 AS actualMinsX100, sf.finishing_minutes_x100 AS finMinsX100,
              sf.good_pieces AS goodPieces, sf.defect_pieces AS defectPieces,
              sf.spoiled_pieces AS spoiledPieces, sf.actual_speed_mm_s AS actualSpeed,
              sh.packing_efficiency_pct_x100 AS effX100,
              COALESCE(ol.est_minutes_x100, sf.actual_minutes_x100) AS estMinsX100
       FROM lc_shopfloor_logs sf
       JOIN lc_sheets sh ON sh.id = sf.sheet_id
       LEFT JOIN lc_order_lines ol ON ol.production_order_id = sf.production_order_id
       WHERE sf.machine_id = ? AND sh.material_id = ?`
    )
    .all(input.machineId, input.materialId) as Array<{
    actualMinsX100: number
    finMinsX100: number
    goodPieces: number
    defectPieces: number
    spoiledPieces: number
    actualSpeed: number | null
    effX100: number
    estMinsX100: number
  }>

  if (rows.length === 0) {
    throw new Error('لا توجد بيانات فعلية كافية للمعايرة لهذا الزوج من الماكينة والخامة')
  }

  const param = sqlite
    .prepare(
      `SELECT speed_mm_s AS speedMmS FROM lc_process_params
       WHERE machine_id = ? AND material_id = ? AND operation = ?`
    )
    .get(input.machineId, input.materialId, input.operation) as { speedMmS: number } | undefined

  const baseSpeed = param?.speedMmS ?? 20
  const avgEst = rows.reduce((s, r) => s + r.estMinsX100, 0) / rows.length / 100
  const avgAct = rows.reduce((s, r) => s + r.actualMinsX100, 0) / rows.length / 100
  const avgFin = rows.reduce((s, r) => s + r.finMinsX100, 0) / rows.length / 100
  const avgEff = rows.reduce((s, r) => s + r.effX100, 0) / rows.length / 100

  const totalPieces = rows.reduce((s, r) => s + r.goodPieces + r.defectPieces + r.spoiledPieces, 0)
  const badPieces = rows.reduce((s, r) => s + r.defectPieces + r.spoiledPieces, 0)
  const defectRatePct = totalPieces > 0 ? (badPieces / totalPieces) * 100 : 0

  const speeds = rows.map((r) => r.actualSpeed).filter((v): v is number => v !== null && v > 0)
  const suggestedSpeed =
    speeds.length > 0
      ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length)
      : avgAct > 0
        ? Math.max(1, Math.round(baseSpeed * (avgEst / avgAct)))
        : baseSpeed

  const res = sqlite
    .prepare(
      `INSERT INTO lc_calibration_runs
         (machine_id, material_id, operation, sample_size, avg_est_minutes_x100,
          avg_actual_minutes_x100, suggested_speed_mm_s, actual_defect_rate_pct_x100,
          actual_nesting_efficiency_pct_x100, avg_finishing_minutes_x100, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'suggested', ?)`
    )
    .run(
      input.machineId,
      input.materialId,
      input.operation,
      rows.length,
      Math.round(avgEst * 100),
      Math.round(avgAct * 100),
      suggestedSpeed,
      Math.round(defectRatePct * 100),
      Math.round(avgEff * 100),
      Math.round(avgFin * 100),
      new Date().toISOString()
    )

  return {
    calibrationId: Number(res.lastInsertRowid),
    sampleSize: rows.length,
    avgEstMinutes: Number(avgEst.toFixed(2)),
    avgActualMinutes: Number(avgAct.toFixed(2)),
    suggestedSpeedMmS: suggestedSpeed,
    actualDefectRatePct: Number(defectRatePct.toFixed(2)),
    actualNestingEfficiencyPct: Number(avgEff.toFixed(2)),
    avgFinishingMinutes: Number(avgFin.toFixed(2))
  }
}

export function approveLcCalibration(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  calibrationId: number
) {
  if (actorRole !== 'admin' && actorRole !== 'manager') {
    throw new Error('اعتماد المعايرة متاح للمدير أو المسؤول فقط')
  }
  const run = sqlite
    .prepare(
      `SELECT id, machine_id AS machineId, material_id AS materialId, operation,
              suggested_speed_mm_s AS suggestedSpeedMmS, status
       FROM lc_calibration_runs WHERE id = ?`
    )
    .get(calibrationId) as
    | {
        id: number
        machineId: number
        materialId: number
        operation: string
        suggestedSpeedMmS: number
        status: string
      }
    | undefined
  if (!run) throw new Error('سجل المعايرة غير موجود')
  if (run.status !== 'suggested') throw new Error('تم التعامل مع هذا السجل مسبقاً')

  const tx = sqlite.transaction(() => {
    const now = new Date().toISOString()
    sqlite
      .prepare(
        `UPDATE lc_process_params
         SET speed_mm_s = ?, source = 'calibrated', calibrated_at = ?
         WHERE machine_id = ? AND material_id = ? AND operation = ?`
      )
      .run(run.suggestedSpeedMmS, now.slice(0, 10), run.machineId, run.materialId, run.operation)

    sqlite
      .prepare(
        `UPDATE lc_calibration_runs
         SET status = 'approved', approved_by = ?, approved_at = ?
         WHERE id = ?`
      )
      .run(actorUserId, now, calibrationId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_CALIBRATION_APPROVE',
      tableName: 'lc_calibration_runs',
      recordId: String(calibrationId),
      newValue: { suggestedSpeedMmS: run.suggestedSpeedMmS }
    })
  })
  tx()
}
