import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { captureOrderCostSnapshot } from '@main/modules/costing/service'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { buildLcEngineInputFromDb, calculateLcCost, type LcProcessType } from './costEngine'
import { checkMaterialMachineCompatibility, listLcMachines, listLcMaterials } from './master'
import { postLcCompletion, postLcMaterialIssueToWip } from './postings'

export type LcOrderStatus =
  | 'draft'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'delivered'
  | 'cancelled'

const ALLOWED_TRANSITIONS: Record<LcOrderStatus, LcOrderStatus[]> = {
  draft: ['approved', 'cancelled'],
  approved: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['delivered'],
  delivered: [],
  cancelled: []
}

function getSettingStr(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? row.value : fallback
}

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const raw = getSettingStr(sqlite, key, String(fallback))
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

export function nextLcOrderNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(order_number, 9) AS INTEGER)), 0) + 1 AS nextSeq
       FROM production_orders
       WHERE order_number LIKE ?`
    )
    .get(`LC-${yr}-%`) as { nextSeq: number }
  return `LC-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export interface CreateLcOrderLineInput {
  designName: string
  previewImagePath: string
  originalFilePath?: string
  operation: 'cut' | 'engrave' | 'plotter_cut'
  materialId: number
  ownerType: 'own' | 'customer' | 'remnant'
  remnantId?: number | null
  widthMm: number
  heightMm: number
  qty: number
  cutLengthMm: number
  engraveAreaCm2: number
  pierceCount: number
  allowRotation: boolean
  finishingSteps?: string[]
  garmentOwnerType?: 'own' | 'customer'
  notes?: string
}

export interface CreateLcOrderInput {
  sourceType: 'internal' | 'external'
  sewingOrderId?: number | null
  customerId: number
  jobName: string
  machineId: number
  priority: 'normal' | 'urgent' | 'critical'
  dueDate: string
  shiftName?: string
  supervisorName?: string
  designApproved?: boolean
  notes?: string
  lines: CreateLcOrderLineInput[]
}

export function createLcOrder(
  sqlite: Database.Database,
  actorUserId: number,
  input: CreateLcOrderInput
): { orderId: number; orderNumber: string } {
  if (input.lines.length === 0) throw new Error('يجب إضافة بند واحد على الأقل')
  const machine = listLcMachines(sqlite).find((m) => m.id === input.machineId)
  if (!machine) throw new Error('الماكينة غير موجودة')
  const materials = listLcMaterials(sqlite)

  const tx = sqlite.transaction(() => {
    const orderNumber = nextLcOrderNumber(sqlite)
    const now = new Date().toISOString().slice(0, 10)
    const totalQty = input.lines.reduce((s, l) => s + l.qty, 0)

    const poRes = sqlite
      .prepare(
        `INSERT INTO production_orders
           (order_number, customer_id, department, status, start_date, due_date, qty,
            estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES (?, ?, 'lc', 'draft', ?, ?, ?, 0, 0, 0, 0, 0, ?)`
      )
      .run(
        orderNumber,
        input.customerId,
        now,
        input.dueDate,
        totalQty,
        new Date().toISOString()
      )
    const orderId = Number(poRes.lastInsertRowid)

    let totalEstCostInt = 0
    const lineSnapshots: Array<Record<string, unknown>> = []

    const insLine = sqlite.prepare(
      `INSERT INTO lc_order_lines
         (production_order_id, design_name, preview_image_path, original_file_path, operation,
          material_id, owner_type, remnant_id, width_mm, height_mm, qty, cut_length_mm,
          engrave_area_cm2, pierce_count, allow_rotation, finishing_steps_json,
          garment_owner_type, est_cost_int, est_minutes_x100, est_material_qty_x100,
          compatibility_status, safety_note, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    for (const line of input.lines) {
      const mat = materials.find((m) => m.id === line.materialId)
      if (!mat) throw new Error(`الخامة غير موجودة: ${line.materialId}`)

      const compat = checkMaterialMachineCompatibility(sqlite, mat.category, machine.machineType)
      const processType: LcProcessType =
        machine.machineType === 'cutter_plotter'
          ? 'plotter_cut'
          : line.operation === 'engrave'
            ? 'laser_engrave'
            : 'laser_cut'

      const engineIn = buildLcEngineInputFromDb(sqlite, {
        machineId: machine.id,
        materialId: mat.id,
        processType,
        materialSource: line.ownerType === 'remnant' ? 'offcut' : line.ownerType,
        isRush: input.priority !== 'normal',
        sellingPriceTotal: 0,
        managerOverrideReason: compat.status === 'forbidden' ? 'تقدير مسودة' : undefined,
        finishingStepCodes: line.finishingSteps ?? [],
        designs: [
          {
            orderRef: orderNumber,
            name: line.designName,
            widthMm: line.widthMm,
            heightMm: line.heightMm,
            qty: line.qty,
            cutLengthMm: line.cutLengthMm,
            engraveAreaCm2: line.engraveAreaCm2,
            pierceCount: line.pierceCount,
            allowRotation: line.allowRotation
          }
        ]
      })
      const est = calculateLcCost(engineIn)
      const estCostInt = est.estimatedCostInt
      const estMinutesX100 = Math.round(est.totalMachineMinutes * 100)
      const estMatQtyX100 = Math.max(
        1,
        Math.round(
          ((line.widthMm * line.heightMm * line.qty) /
            Math.max(1, mat.widthMm * (mat.formatType === 'sheet' ? mat.lengthMm : 1000))) *
            100
        )
      )
      totalEstCostInt += estCostInt

      insLine.run(
        orderId,
        line.designName,
        line.previewImagePath,
        line.originalFilePath ?? '',
        line.operation,
        line.materialId,
        line.ownerType,
        line.remnantId ?? null,
        line.widthMm,
        line.heightMm,
        line.qty,
        line.cutLengthMm,
        line.engraveAreaCm2,
        line.pierceCount,
        line.allowRotation ? 1 : 0,
        JSON.stringify(line.finishingSteps ?? []),
        line.garmentOwnerType ?? 'own',
        estCostInt,
        estMinutesX100,
        estMatQtyX100,
        compat.status,
        compat.safetyNote,
        line.notes ?? ''
      )

      lineSnapshots.push({
        designName: line.designName,
        materialId: line.materialId,
        operation: line.operation,
        qty: line.qty,
        estCostInt,
        estMinutes: est.totalMachineMinutes,
        compatibilityStatus: compat.status
      })
    }

    sqlite
      .prepare(
        `INSERT INTO lc_order_details
           (production_order_id, source_type, sewing_order_id, job_name, machine_id, priority,
            shift_name, supervisor_name, design_approved, est_total_cost_int, est_snapshot_json,
            notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderId,
        input.sourceType,
        input.sewingOrderId ?? null,
        input.jobName,
        input.machineId,
        input.priority,
        input.shiftName ?? 'صباحي',
        input.supervisorName ?? '',
        input.designApproved ? 1 : 0,
        totalEstCostInt,
        JSON.stringify({ totalEstCostInt, lines: lineSnapshots }),
        input.notes ?? '',
        new Date().toISOString()
      )

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_ORDER_CREATE',
      tableName: 'production_orders',
      recordId: String(orderId),
      newValue: { orderNumber, totalEstCostInt, lineCount: input.lines.length }
    })

    captureOrderCostSnapshot(sqlite, orderId, actorUserId)

    return { orderId, orderNumber }
  })

  return tx()
}

export function setLcDesignApproval(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number,
  approved: boolean
): void {
  const det = sqlite
    .prepare(
      `SELECT design_approved_locked AS locked
       FROM lc_order_details WHERE production_order_id = ?`
    )
    .get(orderId) as { locked: number } | undefined
  if (!det) throw new Error('أمر القص غير موجود')
  if (det.locked) {
    throw new Error('موافقة العميل على التصميم مقفولة بعد بدء القص')
  }
  sqlite
    .prepare(`UPDATE lc_order_details SET design_approved = ? WHERE production_order_id = ?`)
    .run(approved ? 1 : 0, orderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'LC_DESIGN_APPROVAL',
    tableName: 'production_orders',
    recordId: String(orderId),
    newValue: { approved }
  })
}

export function issueLcOrderMaterial(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number,
  opts?: { issuedQty?: number; overIssueReason?: string }
): void {
  const ord = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.status,
              d.material_issued AS materialIssued, d.est_total_cost_int AS estTotalCostInt
       FROM production_orders po
       JOIN lc_order_details d ON d.production_order_id = po.id
       WHERE po.id = ? AND po.department = 'lc'`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        status: LcOrderStatus
        materialIssued: number
        estTotalCostInt: number
      }
    | undefined
  if (!ord) throw new Error('أمر القص غير موجود')
  if (ord.status === 'draft' || ord.status === 'cancelled') {
    throw new Error('يجب اعتماد الأمر قبل صرف الخامة')
  }

  const lines = sqlite
    .prepare(
      `SELECT l.owner_type AS ownerType, l.est_material_qty_x100 AS estQtyX100,
              (SELECT unit_cost_int FROM v_lc_material_price WHERE material_id = m.id) AS unitCostInt
       FROM lc_order_lines l
       JOIN lc_materials m ON m.id = l.material_id
       WHERE l.production_order_id = ?`
    )
    .all(orderId) as Array<{
    ownerType: 'own' | 'customer' | 'remnant'
    estQtyX100: number
    unitCostInt: number
  }>

  const plannedUnits = lines.reduce((s, l) => s + l.estQtyX100 / 100, 0)
  const issuedUnits = opts?.issuedQty ?? plannedUnits
  const thresholdPct = getSettingNum(sqlite, 'lc_over_issue_threshold_pct', 10)
  if (plannedUnits > 0 && issuedUnits > plannedUnits * (1 + thresholdPct / 100)) {
    if (!opts?.overIssueReason?.trim()) {
      throw new Error(`تجاوز الصرف الحد المسموح (${thresholdPct}%) — يجب كتابة سبب التجاوز`)
    }
  }

  const tx = sqlite.transaction(() => {
    sqlite
      .prepare(`UPDATE lc_order_details SET material_issued = 1 WHERE production_order_id = ?`)
      .run(orderId)

    let ownAmountInt = 0
    for (const l of lines) {
      if (l.ownerType === 'customer') continue
      const qtyRatio = plannedUnits > 0 ? issuedUnits / plannedUnits : 1
      const qtyUnits = new Decimal(l.estQtyX100).div(100).mul(qtyRatio)
      ownAmountInt += toMoneyInt(qtyUnits.mul(new Decimal(l.unitCostInt).div(10000)))
    }

    if (ownAmountInt > 0) {
      postLcMaterialIssueToWip(sqlite, ord.orderNumber, ord.id, ownAmountInt, 'own')
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_MATERIAL_ISSUE',
      tableName: 'production_orders',
      recordId: String(orderId),
      newValue: {
        issuedUnits,
        plannedUnits,
        overIssueReason: opts?.overIssueReason ?? '',
        ownAmountInt
      }
    })
  })
  tx()
}

export function transitionLcOrderStatus(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  orderId: number,
  nextStatus: LcOrderStatus,
  opts?: { overrideReason?: string; cancelReason?: string }
): void {
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.status,
              d.source_type AS sourceType, d.material_issued AS materialIssued,
              d.est_total_cost_int AS estTotalCostInt
       FROM production_orders po
       JOIN lc_order_details d ON d.production_order_id = po.id
       WHERE po.id = ? AND po.department = 'lc'`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        status: LcOrderStatus
        sourceType: 'internal' | 'external'
        materialIssued: number
        estTotalCostInt: number
      }
    | undefined
  if (!row) throw new Error('أمر القص غير موجود')

  const allowed = ALLOWED_TRANSITIONS[row.status] ?? []
  if (!allowed.includes(nextStatus)) {
    throw new Error(`انتقال حالة غير مسموح من ${row.status} إلى ${nextStatus}`)
  }

  const lines = sqlite
    .prepare(
      `SELECT id, preview_image_path AS previewImagePath, material_id AS materialId,
              qty, width_mm AS widthMm, height_mm AS heightMm,
              compatibility_status AS compatibilityStatus, owner_type AS ownerType
       FROM lc_order_lines WHERE production_order_id = ?`
    )
    .all(orderId) as Array<{
    id: number
    previewImagePath: string
    materialId: number
    qty: number
    widthMm: number
    heightMm: number
    compatibilityStatus: string
    ownerType: 'own' | 'customer' | 'remnant'
  }>

  if (nextStatus === 'approved') {
    const forbidden = lines.filter((l) => l.compatibilityStatus === 'forbidden')
    if (forbidden.length > 0) {
      if (actorRole !== 'admin' && actorRole !== 'manager') {
        throw new Error('يحتوي الأمر على خامة ممنوعة على هذه الماكينة — يتطلب تجاوز المدير')
      }
      if (!opts?.overrideReason?.trim()) {
        throw new Error('يتطلب تجاوز الخامة الممنوعة كتابة سبب واضح')
      }
    }
  }

  if (nextStatus === 'in_progress') {
    const requireFields =
      getSettingStr(sqlite, 'lc_require_print_sheet_fields', 'true').toLowerCase() === 'true'
    if (requireFields) {
      for (const l of lines) {
        if (!l.previewImagePath.trim() || l.materialId <= 0 || l.qty <= 0 || l.widthMm <= 0 || l.heightMm <= 0) {
          throw new Error(
            'لا يمكن بدء القص قبل استيفاء الحقول المطلوبة (صورة المعاينة، الخامة، الكمية، الأبعاد)'
          )
        }
      }
    }
  }

  if (nextStatus === 'cancelled' && !opts?.cancelReason?.trim()) {
    throw new Error('يجب إدخال سبب الإلغاء')
  }

  const tx = sqlite.transaction(() => {
    const now = new Date().toISOString()
    sqlite.prepare(`UPDATE production_orders SET status = ? WHERE id = ?`).run(nextStatus, orderId)

    if (nextStatus === 'approved') {
      sqlite
        .prepare(
          `UPDATE lc_order_details
           SET approved_at = ?, approved_by = ?,
               compatibility_override_by = CASE WHEN ? != '' THEN ? ELSE compatibility_override_by END,
               compatibility_override_reason = CASE WHEN ? != '' THEN ? ELSE compatibility_override_reason END
           WHERE production_order_id = ?`
        )
        .run(
          now,
          actorUserId,
          opts?.overrideReason ?? '',
          actorUserId,
          opts?.overrideReason ?? '',
          opts?.overrideReason ?? '',
          orderId
        )
    }

    if (nextStatus === 'in_progress') {
      sqlite
        .prepare(
          `UPDATE lc_order_details SET design_approved_locked = 1 WHERE production_order_id = ?`
        )
        .run(orderId)
    }

    if (nextStatus === 'cancelled') {
      sqlite
        .prepare(
          `UPDATE lc_order_details
           SET cancel_reason = ?, material_issued = 0
           WHERE production_order_id = ?`
        )
        .run(opts?.cancelReason ?? '', orderId)
    }

    if (nextStatus === 'completed') {
      const actualRow = sqlite
        .prepare(
          `SELECT COALESCE(SUM(actual_cost_int), 0) AS totalActual
           FROM lc_shopfloor_logs WHERE production_order_id = ?`
        )
        .get(orderId) as { totalActual: number }
      const postAmount =
        actualRow.totalActual > 0 ? actualRow.totalActual : row.estTotalCostInt
      const hasOwn = lines.some((l) => l.ownerType !== 'customer')
      if (hasOwn && postAmount > 0) {
        postLcCompletion(sqlite, row.orderNumber, orderId, postAmount, row.sourceType)
      }
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: `LC_ORDER_${nextStatus.toUpperCase()}`,
      tableName: 'production_orders',
      recordId: String(orderId),
      newValue: {
        status: nextStatus,
        overrideReason: opts?.overrideReason,
        cancelReason: opts?.cancelReason
      }
    })
  })
  tx()
}

export function deleteLcOrder(sqlite: Database.Database, actorUserId: number, orderId: number): void {
  const row = sqlite
    .prepare(
      `SELECT po.status, d.material_issued AS materialIssued
       FROM production_orders po
       JOIN lc_order_details d ON d.production_order_id = po.id
       WHERE po.id = ? AND po.department = 'lc'`
    )
    .get(orderId) as { status: LcOrderStatus; materialIssued: number } | undefined
  if (!row) throw new Error('أمر القص غير موجود')
  if (row.materialIssued) throw new Error('لا يمكن حذف أمر بعد صرف الخامات')
  if (row.status !== 'draft') throw new Error('يمكن حذف المسودات فقط')

  const tx = sqlite.transaction(() => {
    sqlite.prepare(`DELETE FROM lc_order_lines WHERE production_order_id = ?`).run(orderId)
    sqlite.prepare(`DELETE FROM lc_order_details WHERE production_order_id = ?`).run(orderId)
    sqlite.prepare(`DELETE FROM production_orders WHERE id = ?`).run(orderId)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'LC_ORDER_DELETE',
      tableName: 'production_orders',
      recordId: String(orderId)
    })
  })
  tx()
}

export function computeVarianceStatus(
  sqlite: Database.Database,
  estCostInt: number,
  actualCostInt: number | null
): { variancePct: number | null; status: 'none' | 'green' | 'orange' | 'red' } {
  if (actualCostInt === null || estCostInt <= 0) {
    return { variancePct: null, status: 'none' }
  }
  const greenPct = getSettingNum(sqlite, 'lc_variance_green_pct', 5)
  const orangePct = getSettingNum(sqlite, 'lc_variance_orange_pct', 15)
  const pct = new Decimal(actualCostInt - estCostInt)
    .div(estCostInt)
    .mul(100)
    .toDecimalPlaces(2)
    .toNumber()
  const absPct = Math.abs(pct)
  const status = absPct <= greenPct ? 'green' : absPct <= orangePct ? 'orange' : 'red'
  return { variancePct: pct, status }
}

export interface LcOrderSummaryDto {
  id: number
  orderNumber: string
  status: LcOrderStatus
  sourceType: 'internal' | 'external'
  customerId: number
  customerName: string
  jobName: string
  machineId: number | null
  machineName: string
  priority: 'normal' | 'urgent' | 'critical'
  dueDate: string
  totalQty: number
  designApproved: boolean
  designApprovedLocked: boolean
  materialIssued: boolean
  estTotalCostInt: number | null
  actualTotalCostInt: number | null
  variancePct: number | null
  varianceStatus: 'none' | 'green' | 'orange' | 'red' | null
}

export function listLcOrders(sqlite: Database.Database, actorRole: UserRole): LcOrderSummaryDto[] {
  const showCost = canViewCostAndProfit(actorRole)
  const rows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.status, po.customer_id AS customerId,
              c.name AS customerName, po.qty AS totalQty, po.due_date AS dueDate,
              d.source_type AS sourceType, d.job_name AS jobName, d.machine_id AS machineId,
              COALESCE(m.name, '—') AS machineName, d.priority,
              d.design_approved AS designApproved, d.design_approved_locked AS designApprovedLocked,
              d.material_issued AS materialIssued, d.est_total_cost_int AS estTotalCostInt,
              (SELECT CASE WHEN COUNT(*) = 0 THEN NULL ELSE COALESCE(SUM(l.actual_cost_int), 0) END
               FROM lc_shopfloor_logs l WHERE l.production_order_id = po.id) AS directActualInt,
              (SELECT CASE WHEN COUNT(*) = 0 THEN NULL ELSE COALESCE(SUM(s.allocated_cost_int), 0) END
               FROM lc_sheet_shares s WHERE s.production_order_id = po.id AND s.allocated_cost_int > 0) AS sharedActualInt
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN lc_order_details d ON d.production_order_id = po.id
       LEFT JOIN lc_machines m ON m.id = d.machine_id
       WHERE po.department = 'lc'
       ORDER BY po.id DESC`
    )
    .all() as Array<{
    id: number
    orderNumber: string
    status: LcOrderStatus
    customerId: number
    customerName: string
    totalQty: number
    dueDate: string
    sourceType: 'internal' | 'external'
    jobName: string
    machineId: number | null
    machineName: string
    priority: 'normal' | 'urgent' | 'critical'
    designApproved: number
    designApprovedLocked: number
    materialIssued: number
    estTotalCostInt: number
    directActualInt: number | null
    sharedActualInt: number | null
  }>

  return rows.map((r) => {
    const actualInt =
      r.sharedActualInt !== null
        ? r.sharedActualInt
        : r.directActualInt !== null
          ? r.directActualInt
          : null
    const variance = computeVarianceStatus(sqlite, r.estTotalCostInt, actualInt)
    return {
      id: r.id,
      orderNumber: r.orderNumber,
      status: r.status,
      sourceType: r.sourceType,
      customerId: r.customerId,
      customerName: r.customerName,
      jobName: r.jobName,
      machineId: r.machineId,
      machineName: r.machineName,
      priority: r.priority,
      dueDate: r.dueDate,
      totalQty: r.totalQty,
      designApproved: Boolean(r.designApproved),
      designApprovedLocked: Boolean(r.designApprovedLocked),
      materialIssued: Boolean(r.materialIssued),
      estTotalCostInt: showCost ? r.estTotalCostInt : null,
      actualTotalCostInt: showCost ? actualInt : null,
      variancePct: showCost ? variance.variancePct : null,
      varianceStatus: showCost ? variance.status : null
    }
  })
}

export function getLcOrderDetail(sqlite: Database.Database, actorRole: UserRole, orderId: number) {
  const showCost = canViewCostAndProfit(actorRole)
  const summary = listLcOrders(sqlite, actorRole).find((o) => o.id === orderId)
  if (!summary) throw new Error('أمر القص غير موجود')

  const lines = sqlite
    .prepare(
      `SELECT l.id, l.design_name AS designName, l.preview_image_path AS previewImagePath,
              l.original_file_path AS originalFilePath, l.operation,
              l.material_id AS materialId, m.name AS materialName, m.category AS materialCategory,
              m.thickness_mm_x10 / 10.0 AS thicknessMm, m.color_finish AS colorFinish,
              l.owner_type AS ownerType, l.width_mm AS widthMm, l.height_mm AS heightMm,
              l.qty, l.cut_length_mm AS cutLengthMm, l.engrave_area_cm2 AS engraveAreaCm2,
              l.pierce_count AS pierceCount, l.allow_rotation AS allowRotation,
              l.finishing_steps_json AS finishingStepsJson, l.garment_owner_type AS garmentOwnerType,
              l.est_cost_int AS estCostInt, l.est_minutes_x100 AS estMinutesX100,
              l.compatibility_status AS compatibilityStatus, l.safety_note AS safetyNote, l.notes
       FROM lc_order_lines l
       JOIN lc_materials m ON m.id = l.material_id
       WHERE l.production_order_id = ?`
    )
    .all(orderId) as Array<Record<string, unknown>>

  return {
    ...summary,
    lines: lines.map((l) => ({
      ...l,
      allowRotation: Boolean(l.allowRotation),
      estCostInt: showCost ? (l.estCostInt as number) : null
    }))
  }
}
