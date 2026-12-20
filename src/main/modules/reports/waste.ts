import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import {
  WASTE_COST_BASIS_LABELS,
  WASTE_NOT_RECORDED,
  WASTE_SOURCE_LABELS,
  WASTE_SOURCES,
  WASTE_UNIT_LABELS,
  type WasteBreakdownRow,
  type WasteCostBasis,
  type WasteCoverageRow,
  type WasteReportInput,
  type WasteReportResult,
  type WasteSourceRow,
  type WasteUnit,
  type WasteUnitTotals
} from '@shared/wasteReport'

/**
 * تجميع الهالك من الحركات المسجّلة (بند 8).
 *
 * كل صف هنا مصدره جدول فيه حركة فعلية سجّلها المستخدم:
 *   silk_stage_logs      → عيوب + تالف ملك الورشة + تالف ملك العميل
 *   silk_quality_issues  → إعادة تشغيل/شكاوى (كمية + تكلفة مسجّلة)
 *   dtf_sheet_logs       → أمتار فيلم تالفة + قطع مكبوسة معيبة + قطع تالفة
 *   sewing_cutting_logs  → هوالك أطراف القماش (أمتار)
 *   sewing_operation_logs→ قطع معيبة بالمرحلة
 *   lc_shopfloor_logs    → قطع معيبة/تالفة على ماكينة القص
 *   stock_movements      → حركات مخزن من نوع waste (كمية + تكلفة وحدة)
 *
 * أي بُعد مش موجود في المصدر بيتسجّل null، والواجهة بتعرضه «غير مسجل».
 * التكلفة بتتحسب من رقم مسجّل بس (تكلفة الحركة، تكلفة الشكوى، متوسط تكلفة
 * الصنف)، ولو مفيش أساس تكلفة بتفضل null — مش صفر.
 */

const DAY_MS = 86400000

function isoAddDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  return new Date(d.getTime() + days * DAY_MS).toISOString().slice(0, 10)
}

function daySpan(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`).getTime()
  const b = new Date(`${to}T00:00:00Z`).getTime()
  return Math.max(1, Math.round((b - a) / DAY_MS) + 1)
}

/** نفس طول الفترة، اللي قبلها بالظبط. */
export function wasteReportWindow(from: string, to: string): {
  from: string
  to: string
  prevFrom: string
  prevTo: string
} {
  const span = daySpan(from, to)
  const prevTo = isoAddDays(from, -1)
  const prevFrom = isoAddDays(prevTo, -(span - 1))
  return { from, to, prevFrom, prevTo }
}

function pctInt(waste: number, good: number): number | null {
  const total = waste + good
  if (!(total > 0)) return null
  return Math.round((waste / total) * 100 * 100)
}

function deltaPctInt(cur: number, prev: number): number | null {
  if (!(prev > 0)) return null
  return Math.round(((cur - prev) / prev) * 100 * 100)
}

function money(qtyInt: number, unitCostInt: number): number | null {
  if (!(unitCostInt > 0)) return null
  return Math.round((qtyInt * unitCostInt) / 1000)
}

function text(value: unknown): string | null {
  const s = typeof value === 'string' ? value.trim() : ''
  return s ? s : null
}

/** قسم أمر التشغيل ممكن يكون أكتر من واحد (ورقة DTF مشتركة بين أوامر). */
function deptMatches(raw: string | null | undefined, department?: string): boolean {
  if (!department) return true
  const value = raw ?? ''
  return value
    .split(',')
    .map((d) => d.trim())
    .includes(department)
}

// ── المصادر ──────────────────────────────────────────────────────────────────

function silkRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT l.work_date AS workDate, l.shift_name AS shiftName, l.machine_name AS machineName,
              e.full_name AS worker,
              l.good_qty AS goodQty, l.defect_qty AS defectQty,
              l.spoiled_own_qty AS spoiledOwnQty, l.spoiled_customer_qty AS spoiledCustomerQty,
              l.defect_reason AS defectReason, po.order_number AS orderNumber,
              sod.product_name AS productName, sod.design_name AS designName,
              po.department AS department
       FROM silk_stage_logs l
       LEFT JOIN employees e ON e.id = l.employee_id
       LEFT JOIN production_orders po ON po.id = l.production_order_id
       LEFT JOIN silkscreen_order_details sod ON sod.production_order_id = l.production_order_id
       WHERE l.work_date BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    workDate: string
    shiftName: string | null
    machineName: string | null
    worker: string | null
    goodQty: number
    defectQty: number
    spoiledOwnQty: number
    spoiledCustomerQty: number
    defectReason: string | null
    orderNumber: string | null
    productName: string | null
    designName: string | null
    department: string | null
  }>

  return rows
    .filter((r) => deptMatches(r.department, department))
    .map((r) => ({
      source: 'silk_screen' as const,
      workDate: r.workDate,
      machine: text(r.machineName),
      shift: text(r.shiftName),
      worker: text(r.worker),
      item: text(r.productName) ?? text(r.designName) ?? text(r.orderNumber),
      reason: text(r.defectReason),
      unit: 'piece' as const,
      unitLabel: WASTE_UNIT_LABELS.piece,
      goodQty: r.goodQty ?? 0,
      wasteQty: (r.defectQty ?? 0) + (r.spoiledOwnQty ?? 0) + (r.spoiledCustomerQty ?? 0),
      reworkQty: 0,
      ratioEligible: true,
      costInt: null,
      costBasis: null
    }))
}

function silkQualityRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT q.issue_date AS issueDate, q.reason AS reason, q.qty AS qty,
              q.cost_int AS costInt, q.charged_to AS chargedTo, po.order_number AS orderNumber,
              po.department AS department
       FROM silk_quality_issues q
       LEFT JOIN production_orders po ON po.id = q.production_order_id
       WHERE q.issue_date BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    issueDate: string
    reason: string | null
    qty: number
    costInt: number
    chargedTo: string
    orderNumber: string | null
    department: string | null
  }>

  return rows
    .filter((r) => deptMatches(r.department, department))
    .map((r) => ({
      source: 'silk_quality' as const,
      workDate: r.issueDate,
      machine: null,
      shift: null,
      worker: null,
      item: text(r.orderNumber),
      reason: text(r.reason),
      unit: 'piece' as const,
      unitLabel: WASTE_UNIT_LABELS.piece,
      goodQty: 0,
      wasteQty: r.qty ?? 0,
      reworkQty: 0,
      // المصدر ده بيسجّل كمية الشكوى بس، من غير كمية سليمة جنبها.
      ratioEligible: false,
      // المحمّل على العميل بيتحصّل، فمش خسارة على الورشة.
      costInt: r.chargedTo === 'shop' && r.costInt > 0 ? r.costInt : null,
      costBasis:
        r.chargedTo === 'shop' && r.costInt > 0 ? ('quality_issue' as WasteCostBasis) : null
    }))
}

function dtfRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT l.work_date AS workDate, e.full_name AS worker, p.name AS machineName,
              l.shift_name AS shiftName,
              l.meters_printed_int AS metersPrintedInt, l.meters_spoiled_int AS metersSpoiledInt,
              l.pressed_good_qty AS pressedGoodQty, l.pressed_defect_qty AS pressedDefectQty,
              l.spoiled_own_garments AS spoiledOwn, l.spoiled_cust_garments AS spoiledCust,
              l.spoil_reason AS spoilReason, s.sheet_number AS sheetNumber,
              (SELECT GROUP_CONCAT(DISTINCT po.order_number)
                 FROM dtf_sheet_orders dso
                 JOIN production_orders po ON po.id = dso.production_order_id
                WHERE dso.sheet_id = s.id) AS orderNumbers,
              (SELECT GROUP_CONCAT(DISTINCT po.department)
                 FROM dtf_sheet_orders dso
                 JOIN production_orders po ON po.id = dso.production_order_id
                WHERE dso.sheet_id = s.id) AS departments
       FROM dtf_sheet_logs l
       JOIN dtf_sheets s ON s.id = l.sheet_id
       LEFT JOIN dtf_printers p ON p.id = s.printer_id
       LEFT JOIN employees e ON e.id = l.employee_id
       WHERE l.work_date BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    workDate: string
    worker: string | null
    machineName: string | null
    shiftName: string | null
    metersPrintedInt: number
    metersSpoiledInt: number
    pressedGoodQty: number
    pressedDefectQty: number
    spoiledOwn: number
    spoiledCust: number
    spoilReason: string | null
    sheetNumber: string
    orderNumbers: string | null
    departments: string | null
  }>

  const out: WasteSourceRow[] = []
  for (const r of rows) {
    if (!deptMatches(r.departments, department)) continue
    const base = {
      source: 'dtf' as const,
      workDate: r.workDate,
      machine: text(r.machineName),
      shift: text(r.shiftName),
      worker: text(r.worker),
      item: text(r.orderNumbers) ?? text(r.sheetNumber),
      reason: text(r.spoilReason),
      costInt: null,
      costBasis: null,
      reworkQty: 0
    }
    const metersPrinted = (r.metersPrintedInt ?? 0) / 1000
    const metersSpoiled = (r.metersSpoiledInt ?? 0) / 1000
    if (metersPrinted > 0 || metersSpoiled > 0) {
      out.push({
        ...base,
        unit: 'meter',
        unitLabel: `${WASTE_UNIT_LABELS.meter} فيلم`,
        goodQty: metersPrinted,
        wasteQty: metersSpoiled,
        ratioEligible: true
      })
    }
    const piecesWaste = (r.pressedDefectQty ?? 0) + (r.spoiledOwn ?? 0) + (r.spoiledCust ?? 0)
    const piecesGood = r.pressedGoodQty ?? 0
    if (piecesGood > 0 || piecesWaste > 0) {
      out.push({
        ...base,
        unit: 'piece',
        unitLabel: WASTE_UNIT_LABELS.piece,
        goodQty: piecesGood,
        wasteQty: piecesWaste,
        ratioEligible: true
      })
    }
  }
  return out
}

function cuttingRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT cl.cut_date AS cutDate, cl.machine_name AS machineName, cl.shift_name AS shiftName,
              i.name AS itemName, i.unit AS itemUnit,
              i.avg_cost_int AS avgCostInt, cl.meters_consumed_int AS metersConsumedInt,
              cl.end_bits_waste_int AS endBitsInt, po.order_number AS orderNumber,
              po.department AS department
       FROM sewing_cutting_logs cl
       LEFT JOIN items i ON i.id = cl.item_id
       LEFT JOIN production_orders po ON po.id = cl.production_order_id
       WHERE cl.cut_date BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    cutDate: string
    machineName: string | null
    shiftName: string | null
    itemName: string | null
    itemUnit: string | null
    avgCostInt: number | null
    metersConsumedInt: number
    endBitsInt: number
    orderNumber: string | null
    department: string | null
  }>

  return rows
    .filter((r) => deptMatches(r.department, department))
    .map((r) => {
      const endBitsInt = r.endBitsInt ?? 0
      const avgCostInt = r.avgCostInt ?? 0
      return {
        source: 'cutting' as const,
        workDate: r.cutDate,
        machine: text(r.machineName),
        shift: text(r.shiftName),
        worker: null,
        item: text(r.itemName) ?? text(r.orderNumber),
        reason: null,
        unit: 'meter' as const,
        unitLabel: `${WASTE_UNIT_LABELS.meter} ${text(r.itemUnit) ?? 'قماش'}`,
        goodQty: (r.metersConsumedInt ?? 0) / 1000,
        wasteQty: endBitsInt / 1000,
        reworkQty: 0,
        ratioEligible: true,
        costInt: money(endBitsInt, avgCostInt),
        costBasis: avgCostInt > 0 ? ('item_avg_cost' as WasteCostBasis) : null
      }
    })
}

function sewingRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT l.work_date AS workDate, l.stage AS stage, l.machine_name AS machineName,
              l.shift_name AS shiftName, e.full_name AS worker,
              l.qty_good AS goodQty, l.qty_defect AS defectQty, l.qty_rework AS reworkQty,
              dr.name_ar AS reasonName, po.order_number AS orderNumber,
              po.department AS department
       FROM sewing_operation_logs l
       LEFT JOIN employees e ON e.id = l.employee_id
       LEFT JOIN sewing_defect_reasons dr ON dr.id = l.defect_reason_id
       LEFT JOIN production_orders po ON po.id = l.production_order_id
       WHERE l.work_date BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    workDate: string
    stage: string
    machineName: string | null
    shiftName: string | null
    worker: string | null
    goodQty: number
    defectQty: number
    reworkQty: number
    reasonName: string | null
    orderNumber: string | null
    department: string | null
  }>

  return rows
    .filter((r) => deptMatches(r.department, department))
    .map((r) => ({
      source: 'sewing' as const,
      workDate: r.workDate,
      machine: text(r.machineName),
      shift: text(r.shiftName),
      worker: text(r.worker),
      item: text(r.orderNumber),
      reason: text(r.reasonName),
      unit: 'piece' as const,
      unitLabel: WASTE_UNIT_LABELS.piece,
      goodQty: r.goodQty ?? 0,
      wasteQty: r.defectQty ?? 0,
      reworkQty: r.reworkQty ?? 0,
      ratioEligible: true,
      costInt: null,
      costBasis: null
    }))
}

function lcRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT substr(COALESCE(NULLIF(l.started_at, ''), l.created_at), 1, 10) AS workDate,
              l.operator_name AS operatorName, m.name AS machineName, l.shift_name AS shiftName,
              l.good_pieces AS goodPieces, l.defect_pieces AS defectPieces,
              l.spoiled_pieces AS spoiledPieces, l.spoil_reason AS spoilReason,
              po.order_number AS orderNumber, po.department AS department
       FROM lc_shopfloor_logs l
       LEFT JOIN lc_machines m ON m.id = l.machine_id
       LEFT JOIN production_orders po ON po.id = l.production_order_id
       WHERE substr(COALESCE(NULLIF(l.started_at, ''), l.created_at), 1, 10) BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    workDate: string
    operatorName: string | null
    machineName: string | null
    shiftName: string | null
    goodPieces: number
    defectPieces: number
    spoiledPieces: number
    spoilReason: string | null
    orderNumber: string | null
    department: string | null
  }>

  return rows
    .filter((r) => deptMatches(r.department, department))
    .map((r) => ({
      source: 'lc' as const,
      workDate: r.workDate,
      machine: text(r.machineName),
      shift: text(r.shiftName),
      // اسم المشغّل مسجّل كنص حر على الحركة (مش موظف في ملف الموارد البشرية).
      worker: text(r.operatorName),
      item: text(r.orderNumber),
      reason: text(r.spoilReason),
      unit: 'piece' as const,
      unitLabel: WASTE_UNIT_LABELS.piece,
      goodQty: r.goodPieces ?? 0,
      wasteQty: (r.defectPieces ?? 0) + (r.spoiledPieces ?? 0),
      reworkQty: 0,
      ratioEligible: true,
      costInt: null,
      costBasis: null
    }))
}

function warehouseRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  const rows = sqlite
    .prepare(
      `SELECT substr(sm.created_at, 1, 10) AS workDate, i.name AS itemName, i.unit AS itemUnit,
              sm.qty_int AS qtyInt, sm.unit_cost_int AS unitCostInt, sm.reason AS reason,
              sm.department AS department
       FROM stock_movements sm
       LEFT JOIN items i ON i.id = sm.item_id
       WHERE sm.movement_type = 'waste'
         AND substr(sm.created_at, 1, 10) BETWEEN ? AND ?`
    )
    .all(from, to) as Array<{
    workDate: string
    itemName: string | null
    itemUnit: string | null
    qtyInt: number
    unitCostInt: number
    reason: string | null
    department: string | null
  }>

  return rows
    .filter((r) => deptMatches(r.department, department))
    .map((r) => {
      const qtyInt = r.qtyInt ?? 0
      const unitCostInt = r.unitCostInt ?? 0
      return {
        source: 'warehouse' as const,
        workDate: r.workDate,
        machine: null,
        shift: null,
        worker: null,
        item: text(r.itemName),
        reason: text(r.reason),
        unit: 'unit' as const,
        unitLabel: text(r.itemUnit) ?? WASTE_UNIT_LABELS.unit,
        goodQty: 0,
        wasteQty: qtyInt / 1000,
        reworkQty: 0,
        // حركة مخزن مش بتقول إنتاج كام سليم، فمفيش نسبة.
        ratioEligible: false,
        costInt: money(qtyInt, unitCostInt),
        costBasis: unitCostInt > 0 ? ('movement' as WasteCostBasis) : null
      }
    })
}

export function collectWasteRows(
  sqlite: Database.Database,
  from: string,
  to: string,
  department?: string
): WasteSourceRow[] {
  return [
    ...silkRows(sqlite, from, to, department),
    ...silkQualityRows(sqlite, from, to, department),
    ...dtfRows(sqlite, from, to, department),
    ...cuttingRows(sqlite, from, to, department),
    ...sewingRows(sqlite, from, to, department),
    ...lcRows(sqlite, from, to, department),
    ...warehouseRows(sqlite, from, to, department)
  ]
}

// ── التجميع ──────────────────────────────────────────────────────────────────

interface Bucket {
  key: string
  label: string
  unit: WasteUnit
  unitLabel: string
  goodQty: number
  wasteQty: number
  ratioGood: number
  ratioWaste: number
  costInt: number
  unknownCostQty: number
}

function emptyBucket(key: string, label: string, unit: WasteUnit, unitLabel: string): Bucket {
  return {
    key,
    label,
    unit,
    unitLabel,
    goodQty: 0,
    wasteQty: 0,
    ratioGood: 0,
    ratioWaste: 0,
    costInt: 0,
    unknownCostQty: 0
  }
}

function addToBucket(bucket: Bucket, row: WasteSourceRow): void {
  bucket.goodQty += row.goodQty
  bucket.wasteQty += row.wasteQty
  if (row.ratioEligible) {
    bucket.ratioGood += row.goodQty
    bucket.ratioWaste += row.wasteQty
  }
  if (row.costInt === null) {
    bucket.unknownCostQty += row.wasteQty
  } else {
    bucket.costInt += row.costInt
  }
}

interface GroupKey {
  key: string
  label: string
  unit: WasteUnit
  unitLabel: string
}

function aggregate(
  rows: WasteSourceRow[],
  prevRows: WasteSourceRow[],
  pick: (row: WasteSourceRow) => GroupKey
): WasteBreakdownRow[] {
  const current = new Map<string, Bucket>()
  for (const row of rows) {
    const g = pick(row)
    const bucket = current.get(g.key) ?? emptyBucket(g.key, g.label, g.unit, g.unitLabel)
    addToBucket(bucket, row)
    current.set(g.key, bucket)
  }
  const previous = new Map<string, Bucket>()
  for (const row of prevRows) {
    const g = pick(row)
    const bucket = previous.get(g.key) ?? emptyBucket(g.key, g.label, g.unit, g.unitLabel)
    addToBucket(bucket, row)
    previous.set(g.key, bucket)
  }

  const keys = new Set<string>([...current.keys(), ...previous.keys()])
  const out: WasteBreakdownRow[] = []
  for (const key of keys) {
    const cur = current.get(key)
    const prev = previous.get(key)
    out.push({
      key,
      label: cur?.label ?? prev?.label ?? key,
      unit: cur?.unit ?? prev?.unit ?? 'piece',
      unitLabel: cur?.unitLabel ?? prev?.unitLabel ?? WASTE_UNIT_LABELS.piece,
      goodQty: cur?.goodQty ?? 0,
      wasteQty: cur?.wasteQty ?? 0,
      wastePctInt: cur ? pctInt(cur.ratioWaste, cur.ratioGood) : null,
      costInt: cur && cur.costInt > 0 ? cur.costInt : null,
      unknownCostQty: cur?.unknownCostQty ?? 0,
      prevWasteQty: prev?.wasteQty ?? 0,
      prevWastePctInt: prev ? pctInt(prev.ratioWaste, prev.ratioGood) : null,
      prevCostInt: prev && prev.costInt > 0 ? prev.costInt : null,
      wasteDeltaPctInt: deltaPctInt(cur?.wasteQty ?? 0, prev?.wasteQty ?? 0)
    })
  }
  return out.sort((a, b) => b.wasteQty - a.wasteQty || a.label.localeCompare(b.label, 'ar'))
}

function unitTotals(rows: WasteSourceRow[], prevRows: WasteSourceRow[]): WasteUnitTotals[] {
  const units = new Set<WasteUnit>(rows.map((r) => r.unit))
  for (const r of prevRows) units.add(r.unit)
  const out: WasteUnitTotals[] = []
  for (const unit of units) {
    const bucket = emptyBucket(unit, WASTE_UNIT_LABELS[unit], unit, WASTE_UNIT_LABELS[unit])
    for (const row of rows) if (row.unit === unit) addToBucket(bucket, row)
    const prev = emptyBucket(unit, WASTE_UNIT_LABELS[unit], unit, WASTE_UNIT_LABELS[unit])
    for (const row of prevRows) if (row.unit === unit) addToBucket(prev, row)
    out.push({
      unit,
      unitLabel: WASTE_UNIT_LABELS[unit],
      goodQty: bucket.goodQty,
      wasteQty: bucket.wasteQty,
      wastePctInt: pctInt(bucket.ratioWaste, bucket.ratioGood),
      costInt: bucket.costInt > 0 ? bucket.costInt : null,
      unknownCostQty: bucket.unknownCostQty,
      prevGoodQty: prev.goodQty,
      prevWasteQty: prev.wasteQty,
      prevWastePctInt: pctInt(prev.ratioWaste, prev.ratioGood),
      prevCostInt: prev.costInt > 0 ? prev.costInt : null,
      wasteDeltaPctInt: deltaPctInt(bucket.wasteQty, prev.wasteQty)
    })
  }
  return out.sort((a, b) => b.wasteQty - a.wasteQty)
}

function coverage(rows: WasteSourceRow[]): WasteCoverageRow[] {
  return WASTE_SOURCES.map((source) => {
    const mine = rows.filter((r) => r.source === source)
    const wasteQty = mine.reduce((s, r) => s + r.wasteQty, 0)
    const unitLabels = Array.from(new Set(mine.map((r) => r.unitLabel)))
    const machineRecorded = mine.some((r) => r.machine !== null)
    const shiftRecorded = mine.some((r) => r.shift !== null)
    const workerRecorded = mine.some((r) => r.worker !== null)
    const reasonRecorded = mine.some((r) => r.reason !== null)
    const costBasisLabels = Array.from(
      new Set(
        mine
          .filter((r) => r.costBasis !== null)
          .map((r) => WASTE_COST_BASIS_LABELS[r.costBasis as WasteCostBasis])
      )
    )
    const missingFields: string[] = []
    if (mine.length > 0) {
      if (!machineRecorded) missingFields.push('الماكينة')
      if (!shiftRecorded) missingFields.push('الوردية')
      if (!workerRecorded) missingFields.push('العامل')
      if (!reasonRecorded) missingFields.push('سبب العيب')
      if (costBasisLabels.length === 0) missingFields.push('تكلفة الهالك')
    }
    const status: WasteCoverageRow['status'] =
      mine.length === 0 ? 'missing' : missingFields.length === 0 ? 'recorded' : 'partial'
    return {
      source,
      label: WASTE_SOURCE_LABELS[source],
      rows: mine.length,
      wasteQty,
      unitLabels,
      machineRecorded,
      shiftRecorded,
      workerRecorded,
      reasonRecorded,
      costBasisLabels,
      status,
      missingFields
    }
  })
}

function labelOrMissing(value: string | null): string {
  return value ?? WASTE_NOT_RECORDED
}

export function getWasteReport(
  sqlite: Database.Database,
  role: UserRole,
  input: WasteReportInput
): WasteReportResult {
  const showCost = canViewCostAndProfit(role)
  const win = wasteReportWindow(input.from, input.to)
  const department = input.department

  const rows = collectWasteRows(sqlite, win.from, win.to, department)
  const prevRows = collectWasteRows(sqlite, win.prevFrom, win.prevTo, department)

  const cov = coverage(rows)
  const totals = unitTotals(rows, prevRows)
  const totalCostInt = rows.reduce((s, r) => s + (r.costInt ?? 0), 0)
  const unknownCostQty = rows.reduce((s, r) => s + (r.costInt === null ? r.wasteQty : 0), 0)
  const reworkQty = rows.reduce((s, r) => s + r.reworkQty, 0)

  const pickSource = (row: WasteSourceRow): GroupKey => ({
    key: `${row.source}:${row.unit}`,
    label: WASTE_SOURCE_LABELS[row.source],
    unit: row.unit,
    unitLabel: row.unitLabel
  })
  const pickBy =
    (field: 'machine' | 'shift' | 'worker' | 'item' | 'reason') =>
    (row: WasteSourceRow): GroupKey => {
      const label = labelOrMissing(row[field])
      return {
        key: `${label}:${row.unit}`,
        label,
        unit: row.unit,
        unitLabel: row.unitLabel
      }
    }

  const redact = (list: WasteBreakdownRow[]): WasteBreakdownRow[] =>
    showCost ? list : list.map((r) => ({ ...r, costInt: null, prevCostInt: null }))

  return {
    from: win.from,
    to: win.to,
    prevFrom: win.prevFrom,
    prevTo: win.prevTo,
    summary: {
      units: showCost ? totals : totals.map((t) => ({ ...t, costInt: null, prevCostInt: null })),
      totalCostInt: showCost && totalCostInt > 0 ? totalCostInt : null,
      unknownCostQty,
      reworkQty,
      rowsCount: rows.length,
      missingSources: cov.filter((c) => c.status === 'missing').map((c) => c.label),
      costMissingSources: cov
        .filter((c) => c.rows > 0 && c.costBasisLabels.length === 0)
        .map((c) => c.label)
    },
    bySource: redact(aggregate(rows, prevRows, pickSource)),
    byMachine: redact(aggregate(rows, prevRows, pickBy('machine'))),
    byShift: redact(aggregate(rows, prevRows, pickBy('shift'))),
    byWorker: redact(aggregate(rows, prevRows, pickBy('worker'))),
    byItem: redact(aggregate(rows, prevRows, pickBy('item'))),
    byReason: redact(aggregate(rows, prevRows, pickBy('reason'))),
    coverage: cov,
    redactedCostFields: !showCost,
    generatedAt: new Date().toISOString()
  }
}
