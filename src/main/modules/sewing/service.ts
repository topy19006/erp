import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { captureOrderCostSnapshot } from '@main/modules/costing/service'
import { catalogKindPriceInt } from '@main/db/costCatalogMigration'
import { z } from 'zod'
import { canViewCostAndProfit, type BomGroup, type SkillLevel, type UserRole } from '@shared/constants'
import type {
  CreateMatrixSewingOrderSchema,
  IssueSewingMaterialSchema,
  OwnerType,
  ProductionOrderDto,
  ProductionStatus,
  SaveOperationSchema,
  SaveStyleSchema,
  SewingMaterialRequirementDto,
  SewingMatrixCostPreviewDto,
  SewingMode,
  SewingOperationDto,
  SewingOrderDetailDto,
  StyleDto,
  StyleVersionDto,
  TransitionSewingOrderSchema
} from '@shared/contracts'
import {
  MONEY_SCALE,
  QTY_SCALE,
  fromMoneyInt,
  fromQtyInt,
  multiplyQtyByMoney,
  toMoneyInt,
  toQtyInt
} from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { assertValidStatusTransition, computeProfitAndMargin } from '@main/modules/production/core'
import { executeInventoryOperation } from '@main/modules/inventory/service'

export type WasteMethod = 'additive' | 'gross_yield'
export type LaborMethod = 'sam' | 'piece_rate'
export type OverheadMethod = 'per_piece' | 'pct_of_labor'

function getSetting(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

export function applyWasteMethod(qty: Decimal, wastePct: number, method: WasteMethod): Decimal {
  if (wastePct <= 0) return qty
  const w = new Decimal(wastePct).div(100)
  if (method === 'gross_yield') {
    const denom = new Decimal(1).minus(w)
    if (denom.lte(0)) return qty
    return qty.div(denom)
  }
  return qty.times(new Decimal(1).plus(w))
}

export function nextSewingOrderNumber(sqlite: Database.Database, year?: number): string {
  const yr = year ?? new Date().getFullYear()
  const seqKey = `SEW-${yr}`
  sqlite
    .prepare(`INSERT OR IGNORE INTO order_sequences (seq_key, last_no) VALUES (?, 0)`)
    .run(seqKey)
  sqlite.prepare(`UPDATE order_sequences SET last_no = last_no + 1 WHERE seq_key = ?`).run(seqKey)
  const row = sqlite
    .prepare(`SELECT last_no AS lastNo FROM order_sequences WHERE seq_key = ?`)
    .get(seqKey) as { lastNo: number }
  return `${seqKey}-${String(row.lastNo).padStart(4, '0')}`
}

export function listSewingOperations(
  sqlite: Database.Database,
  role: UserRole
): SewingOperationDto[] {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT id, code, name, sam_minutes_x100 AS samX100, skill_level AS skillLevel,
              piece_rate_int AS pieceRateInt
       FROM sewing_operations
       WHERE deleted_at IS NULL
       ORDER BY code ASC`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    samX100: number
    skillLevel: SkillLevel
    pieceRateInt: number
  }>

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    samMinutes: r.samX100 / 100,
    skillLevel: r.skillLevel,
    pieceRateInt: showCost ? r.pieceRateInt : null
  }))
}

export function saveSewingOperation(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof SaveOperationSchema>
): SewingOperationDto {
  const showCost = canViewCostAndProfit(role)
  const samX100 = Math.round(input.samMinutes * 100)
  const pieceRateInt = toMoneyInt(input.pieceRate)
  const nowIso = new Date().toISOString()

  if (input.id) {
    sqlite
      .prepare(
        `UPDATE sewing_operations
         SET code = ?, name = ?, sam_minutes_x100 = ?, skill_level = ?, piece_rate_int = ?
         WHERE id = ?`
      )
      .run(input.code, input.name, samX100, input.skillLevel, pieceRateInt, input.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE_SEWING_OP',
      tableName: 'sewing_operations',
      recordId: String(input.id),
      newValue: input
    })
    return {
      id: input.id,
      code: input.code,
      name: input.name,
      samMinutes: samX100 / 100,
      skillLevel: input.skillLevel,
      pieceRateInt: showCost ? pieceRateInt : null
    }
  }

  const info = sqlite
    .prepare(
      `INSERT INTO sewing_operations (code, name, sam_minutes_x100, skill_level, piece_rate_int, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(input.code, input.name, samX100, input.skillLevel, pieceRateInt, nowIso)
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_SEWING_OP',
    tableName: 'sewing_operations',
    recordId: String(id),
    newValue: input
  })
  return {
    id,
    code: input.code,
    name: input.name,
    samMinutes: samX100 / 100,
    skillLevel: input.skillLevel,
    pieceRateInt: showCost ? pieceRateInt : null
  }
}

export function listStyles(sqlite: Database.Database, role: UserRole): StyleDto[] {
  const showCost = canViewCostAndProfit(role)
  const styleRows = sqlite
    .prepare(
      `SELECT id, code, name, sizes_json AS sizesJson, colors_json AS colorsJson
       FROM styles WHERE deleted_at IS NULL ORDER BY id DESC`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    sizesJson: string
    colorsJson: string
  }>

  const versionStmt = sqlite.prepare(
    `SELECT id, style_id AS styleId, version_no AS versionNo, notes,
            attachments_json AS attachmentsJson, is_active AS isActive
     FROM style_versions WHERE style_id = ? ORDER BY id DESC`
  )
  const bomStmt = sqlite.prepare(
    `SELECT b.id, b.style_version_id AS styleVersionId, b.group_name AS groupName,
            b.item_id AS itemId, i.sku AS itemSku, i.name AS itemName, i.unit,
            COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'items' AND l.source_id = i.id AND l.component = '' AND cm.is_active = 1), i.avg_cost_int) AS avgCostInt, b.qty_per_piece_int AS qtyPerPieceInt,
            b.size_variations_json AS sizeVariationsJson, b.waste_pct_x100 AS wastePctX100,
            b.source_default AS sourceDefault
     FROM style_bom_lines b
     INNER JOIN items i ON i.id = b.item_id
     WHERE b.style_version_id = ?
     ORDER BY b.sort_order ASC, b.id ASC`
  )
  const routingStmt = sqlite.prepare(
    `SELECT rs.step_order AS stepOrder, op.id, op.code, op.name,
            op.sam_minutes_x100 AS samX100, op.skill_level AS skillLevel,
            op.piece_rate_int AS pieceRateInt
     FROM style_routing_steps rs
     INNER JOIN sewing_operations op ON op.id = rs.operation_id
     WHERE rs.style_version_id = ?
     ORDER BY rs.step_order ASC`
  )

  return styleRows.map((s) => {
    const vRows = versionStmt.all(s.id) as Array<{
      id: number
      styleId: number
      versionNo: string
      notes: string
      attachmentsJson: string
      isActive: number
    }>
    const versions: StyleVersionDto[] = vRows.map((v) => {
      const bRows = bomStmt.all(v.id) as Array<{
        id: number
        styleVersionId: number
        groupName: BomGroup
        itemId: number
        itemSku: string
        itemName: string
        unit: string
        avgCostInt: number
        qtyPerPieceInt: number
        sizeVariationsJson: string
        wastePctX100: number
        sourceDefault: OwnerType
      }>
      const rRows = routingStmt.all(v.id) as Array<{
        stepOrder: number
        id: number
        code: string
        name: string
        samX100: number
        skillLevel: SkillLevel
        pieceRateInt: number
      }>
      return {
        id: v.id,
        styleId: v.styleId,
        versionNo: v.versionNo,
        notes: v.notes,
        attachments: JSON.parse(v.attachmentsJson) as string[],
        isActive: Boolean(v.isActive),
        bomLines: bRows.map((b) => ({
          id: b.id,
          styleVersionId: b.styleVersionId,
          groupName: b.groupName,
          itemId: b.itemId,
          itemSku: b.itemSku,
          itemName: b.itemName,
          unit: b.unit,
          avgCostInt: showCost ? b.avgCostInt : null,
          qtyPerPieceInt: b.qtyPerPieceInt,
          sizeVariations: JSON.parse(b.sizeVariationsJson) as Record<string, number>,
          wastePct: b.wastePctX100 / 100,
          sourceDefault: b.sourceDefault
        })),
        routing: rRows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          samMinutes: r.samX100 / 100,
          skillLevel: r.skillLevel,
          pieceRateInt: showCost ? r.pieceRateInt : null,
          stepOrder: r.stepOrder
        }))
      }
    })

    return {
      id: s.id,
      code: s.code,
      name: s.name,
      sizes: JSON.parse(s.sizesJson) as string[],
      colors: JSON.parse(s.colorsJson) as string[],
      versions
    }
  })
}

export function saveStyle(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof SaveStyleSchema>
): StyleDto {
  const nowIso = new Date().toISOString()
  const sizesJson = JSON.stringify(input.sizes)
  const colorsJson = JSON.stringify(input.colors)
  const attachJson = JSON.stringify(input.attachments)

  const styleId = sqlite.transaction(() => {
    let targetStyleId = input.id
    if (targetStyleId) {
      sqlite
        .prepare(`UPDATE styles SET code = ?, name = ?, sizes_json = ?, colors_json = ? WHERE id = ?`)
        .run(input.code, input.name, sizesJson, colorsJson, targetStyleId)
    } else {
      const info = sqlite
        .prepare(
          `INSERT INTO styles (code, name, sizes_json, colors_json, created_at) VALUES (?, ?, ?, ?, ?)`
        )
        .run(input.code, input.name, sizesJson, colorsJson, nowIso)
      targetStyleId = Number(info.lastInsertRowid)
    }

    const existingVer = sqlite
      .prepare(`SELECT id FROM style_versions WHERE style_id = ? AND version_no = ?`)
      .get(targetStyleId, input.versionNo) as { id: number } | undefined

    let versionId: number
    if (existingVer) {
      versionId = existingVer.id
      sqlite
        .prepare(`UPDATE style_versions SET notes = ?, attachments_json = ? WHERE id = ?`)
        .run(input.notes, attachJson, versionId)
      sqlite.prepare(`DELETE FROM style_bom_lines WHERE style_version_id = ?`).run(versionId)
      sqlite.prepare(`DELETE FROM style_routing_steps WHERE style_version_id = ?`).run(versionId)
    } else {
      const vInfo = sqlite
        .prepare(
          `INSERT INTO style_versions (style_id, version_no, notes, attachments_json, is_active, created_at)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .run(targetStyleId, input.versionNo, input.notes, attachJson, nowIso)
      versionId = Number(vInfo.lastInsertRowid)
    }

    const insertBom = sqlite.prepare(
      `INSERT INTO style_bom_lines (
        style_version_id, group_name, item_id, qty_per_piece_int,
        size_variations_json, waste_pct_x100, source_default, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    input.bomLines.forEach((b, idx) => {
      insertBom.run(
        versionId,
        b.groupName,
        b.itemId,
        toQtyInt(b.qtyPerPiece),
        JSON.stringify(b.sizeVariations ?? {}),
        Math.round(b.wastePct * 100),
        b.sourceDefault,
        idx + 1
      )
    })

    const insertStep = sqlite.prepare(
      `INSERT INTO style_routing_steps (style_version_id, operation_id, step_order) VALUES (?, ?, ?)`
    )
    input.routingOperationIds.forEach((opId, idx) => {
      insertStep.run(versionId, opId, idx + 1)
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'UPDATE_STYLE' : 'CREATE_STYLE',
      tableName: 'styles',
      recordId: String(targetStyleId),
      newValue: input
    })

    return targetStyleId
  })()

  return listStyles(sqlite, role).find((s) => s.id === styleId)!
}

/** أجر الدقيقة للخياطة من كتالوج الخامات (سعر الساعة ÷ ٦٠)، وإلا الإعداد القديم. */
function sewingSamRatePerMinute(
  sqlite: Database.Database,
  code: 'basic' | 'skilled' | 'master',
  fallback: number
): number {
  const row = sqlite
    .prepare(
      `SELECT cm.unit_price_int AS priceInt FROM cost_material_links l
       JOIN cost_materials cm ON cm.id = l.material_id
       WHERE l.source_table = 'app_settings' AND l.source_id = 0 AND l.component = ? AND cm.is_active = 1`
    )
    .get('sam_' + code) as { priceInt: number } | undefined
  if (row && row.priceInt > 0) return row.priceInt / 10000 / 60
  return fallback
}

export function previewMatrixSewingOrder(
  sqlite: Database.Database,
  role: UserRole,
  input: z.infer<typeof CreateMatrixSewingOrderSchema>
): SewingMatrixCostPreviewDto {
  const showCost = canViewCostAndProfit(role)
  const wasteMethod = getSetting(sqlite, 'sewing_waste_method', 'additive') as WasteMethod
  const laborMethod = getSetting(sqlite, 'sewing_labor_method', 'sam') as LaborMethod
  const samRates: Record<SkillLevel, number> = {
    basic: sewingSamRatePerMinute(sqlite, 'basic', Number(getSetting(sqlite, 'sewing_sam_rate_basic', '1.2')) || 1.2),
    skilled: sewingSamRatePerMinute(sqlite, 'skilled', Number(getSetting(sqlite, 'sewing_sam_rate_skilled', '1.8')) || 1.8),
    master: sewingSamRatePerMinute(sqlite, 'master', Number(getSetting(sqlite, 'sewing_sam_rate_master', '2.5')) || 2.5)
  }
  const overheadMethod = getSetting(sqlite, 'sewing_overhead_method', 'per_piece') as OverheadMethod
  const overheadSetting = Number(getSetting(sqlite, 'sewing_overhead_value', '8')) || 0
  const catalogOverheadInt = catalogKindPriceInt(sqlite, 'sewing', 'overhead')
  const overheadValue =
    catalogOverheadInt !== null && catalogOverheadInt > 0 && overheadMethod === 'per_piece'
      ? catalogOverheadInt / 10000
      : overheadSetting
  const vatPct = Number(getSetting(sqlite, 'sewing_vat_pct', '14')) || 0

  const totalQty = input.matrix.reduce((s, c) => s + c.qty, 0)
  if (totalQty <= 0) {
    throw new Error('يجب أن يكون إجمالي كمية مصفوفة المقاسات والألوان أكبر من صفر')
  }

  const sewingLoc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = 'SEWING' LIMIT 1`)
    .get() as { id: number } | undefined

  const bomLines = sqlite
    .prepare(
      `SELECT b.id, b.group_name AS groupName, b.item_id AS itemId,
              i.sku, i.name AS itemName, i.unit, COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'items' AND l.source_id = i.id AND l.component = '' AND cm.is_active = 1), i.avg_cost_int) AS avgCostInt,
              b.qty_per_piece_int AS qtyPerPieceInt, b.size_variations_json AS sizeVariationsJson,
              b.waste_pct_x100 AS wastePctX100, b.source_default AS sourceDefault
       FROM style_bom_lines b
       INNER JOIN items i ON i.id = b.item_id
       WHERE b.style_version_id = ?
       ORDER BY b.sort_order ASC`
    )
    .all(input.styleVersionId) as Array<{
    id: number
    groupName: BomGroup
    itemId: number
    sku: string
    itemName: string
    unit: string
    avgCostInt: number
    qtyPerPieceInt: number
    sizeVariationsJson: string
    wastePctX100: number
    sourceDefault: OwnerType
  }>

  const balStmt = sqlite.prepare(
    `SELECT COALESCE(qty_int, 0) AS qtyInt
     FROM stock_balances
     WHERE item_id = ? AND location_id = ? AND owner_type = ?
       AND COALESCE(owner_customer_id, 0) = COALESCE(?, 0)`
  )

  const requirements: SewingMaterialRequirementDto[] = []
  let ownMaterialCostDec = new Decimal(0)
  let ownTrimsCostDec = new Decimal(0)

  for (const b of bomLines) {
    const variations = JSON.parse(b.sizeVariationsJson) as Record<string, number>
    let reqDec = new Decimal(0)
    for (const cell of input.matrix) {
      if (cell.qty <= 0) continue
      const perPiece =
        variations[cell.size] !== undefined
          ? new Decimal(variations[cell.size]!)
          : fromQtyInt(b.qtyPerPieceInt)
      reqDec = reqDec.plus(perPiece.times(cell.qty))
    }

    const wastePct = b.wastePctX100 / 100
    const totalWithWasteDec = applyWasteMethod(reqDec, wastePct, wasteMethod)
    const requiredQtyInt = reqDec.times(QTY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
    const totalWithWasteInt = totalWithWasteDec
      .times(QTY_SCALE)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()

    const defaultSource: OwnerType =
      input.mode === 'own'
        ? 'own'
        : input.mode === 'cmt'
          ? b.groupName === 'body' || b.groupName === 'collar' || b.groupName === 'sleeves'
            ? 'customer'
            : 'own'
          : b.sourceDefault
    const source: OwnerType = input.sourceOverrides[String(b.itemId)] ?? defaultSource

    const availRow = sewingLoc
      ? (balStmt.get(
          b.itemId,
          sewingLoc.id,
          source,
          source === 'customer' ? input.customerId : null
        ) as { qtyInt: number } | undefined)
      : undefined
    const availableInSewingInt = availRow?.qtyInt ?? 0
    const shortageInt = Math.max(0, totalWithWasteInt - availableInSewingInt)
    const shortageStatus: SewingMaterialRequirementDto['shortageStatus'] =
      shortageInt <= 0
        ? 'ok'
        : source === 'customer'
          ? 'waiting_customer_fabric'
          : 'suggest_transfer_or_purchase'

    if (source === 'own') {
      const lineCost = totalWithWasteDec.times(fromMoneyInt(b.avgCostInt))
      ownMaterialCostDec = ownMaterialCostDec.plus(lineCost)
      if (b.groupName === 'trims' || b.groupName === 'packaging') {
        ownTrimsCostDec = ownTrimsCostDec.plus(lineCost)
      }
    }

    requirements.push({
      itemId: b.itemId,
      sku: b.sku,
      itemName: b.itemName,
      unit: b.unit,
      groupName: b.groupName,
      source,
      requiredQtyInt,
      wastePct,
      totalWithWasteInt,
      issuedQtyInt: 0,
      availableInSewingInt,
      shortageInt,
      shortageStatus,
      avgCostInt: showCost && source === 'own' ? b.avgCostInt : null
    })
  }

  // Labor cost from routing
  const routingRows = sqlite
    .prepare(
      `SELECT op.sam_minutes_x100 AS samX100, op.skill_level AS skillLevel,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'sewing_operations' AND l.source_id = op.id AND l.component = 'piece_rate' AND cm.is_active = 1), op.piece_rate_int) AS pieceRateInt
       FROM style_routing_steps rs
       INNER JOIN sewing_operations op ON op.id = rs.operation_id
       WHERE rs.style_version_id = ?`
    )
    .all(input.styleVersionId) as Array<{
    samX100: number
    skillLevel: SkillLevel
    pieceRateInt: number
  }>

  let laborPerPieceDec = new Decimal(0)
  for (const r of routingRows) {
    if (laborMethod === 'piece_rate') {
      laborPerPieceDec = laborPerPieceDec.plus(fromMoneyInt(r.pieceRateInt))
    } else {
      const sam = new Decimal(r.samX100).div(100)
      laborPerPieceDec = laborPerPieceDec.plus(sam.times(samRates[r.skillLevel]))
    }
  }
  const laborCostDec = laborPerPieceDec.times(totalQty)

  const overheadCostDec =
    overheadMethod === 'pct_of_labor'
      ? laborCostDec.times(new Decimal(overheadValue).div(100))
      : new Decimal(overheadValue).times(totalQty)

  const materialCostInt = ownMaterialCostDec
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  const laborCostInt = laborCostDec
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  const overheadCostInt = overheadCostDec
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
  const estimatedCostInt = materialCostInt + laborCostInt + overheadCostInt

  let sellingPriceInt: number
  if (input.sellingPricePerPiece > 0) {
    sellingPriceInt = new Decimal(input.sellingPricePerPiece)
      .times(totalQty)
      .times(MONEY_SCALE)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
  } else if (input.mode === 'cmt' || input.mode === 'mixed') {
    const serviceTotal = new Decimal(input.serviceFeePerPiece)
      .times(totalQty)
      .times(MONEY_SCALE)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
    const trimsInt = input.chargeOwnTrims
      ? ownTrimsCostDec.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
      : 0
    sellingPriceInt = serviceTotal + trimsInt
  } else {
    sellingPriceInt = 0
  }

  const vatAmountInt = new Decimal(sellingPriceInt)
    .times(new Decimal(vatPct).div(100))
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()

  const { profitInt, profitMarginPctInt } = computeProfitAndMargin(
    sellingPriceInt,
    estimatedCostInt
  )

  return {
    totalQty,
    materialCostInt: showCost ? materialCostInt : null,
    laborCostInt: showCost ? laborCostInt : null,
    overheadCostInt: showCost ? overheadCostInt : null,
    estimatedCostInt: showCost ? estimatedCostInt : null,
    vatAmountInt: showCost ? vatAmountInt : null,
    sellingPriceInt,
    profitInt: showCost ? profitInt : null,
    profitMarginPctInt: showCost ? profitMarginPctInt : null,
    requirements
  }
}

export function createMatrixSewingOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof CreateMatrixSewingOrderSchema>
): ProductionOrderDto {
  const showCost = canViewCostAndProfit(role)
  const preview = previewMatrixSewingOrder(sqlite, 'admin', input)
  const nowIso = new Date().toISOString()
  const dept = input.mode === 'own' ? 'sewing_own' : 'sewing_cmt'
  const status: ProductionStatus = input.initialStatus

  const orderId = sqlite.transaction(() => {
    const orderNumber = nextSewingOrderNumber(sqlite)
    const estCost = preview.estimatedCostInt ?? 0
    const profitInt = preview.profitInt ?? 0
    const marginInt = preview.profitMarginPctInt ?? 0

    const poInfo = sqlite
      .prepare(
        `INSERT INTO production_orders (
          order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .run(
        orderNumber,
        input.customerId,
        dept,
        status,
        input.startDate,
        input.dueDate,
        preview.totalQty,
        estCost,
        preview.sellingPriceInt,
        profitInt,
        marginInt,
        nowIso
      )
    const id = Number(poInfo.lastInsertRowid)

    const style = sqlite.prepare(`SELECT name FROM styles WHERE id = ?`).get(input.styleId) as {
      name: string
    }
    const snapshotJson = status === 'confirmed' ? JSON.stringify(preview) : ''

    sqlite
      .prepare(
        `INSERT INTO sewing_order_details (
          production_order_id, mode, garment_model,
          fabric_meters_per_piece_int, fabric_cost_per_meter_int, waste_pct_int,
          accessories_per_piece_int, sewing_labor_per_piece_int, overhead_per_piece_int,
          style_id, style_version_id, estimated_snapshot_json, has_actual_data, notes
        ) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, 0, ?)`
      )
      .run(id, input.mode, style.name, input.styleId, input.styleVersionId, snapshotJson, input.notes)

    const insCell = sqlite.prepare(
      `INSERT INTO sewing_order_matrix (production_order_id, size, color, qty) VALUES (?, ?, ?, ?)`
    )
    for (const cell of input.matrix) {
      if (cell.qty > 0) insCell.run(id, cell.size, cell.color, cell.qty)
    }

    const insMat = sqlite.prepare(
      `INSERT INTO sewing_order_materials (
        production_order_id, item_id, group_name, required_qty_int, waste_pct_x100,
        total_with_waste_int, source, issued_qty_int
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    )
    const insCost = sqlite.prepare(
      `INSERT INTO order_cost_lines (
        production_order_id, category, description, source, item_id, qty_int, estimated_int, actual_int
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    )

    for (const req of preview.requirements) {
      insMat.run(
        id,
        req.itemId,
        req.groupName,
        req.requiredQtyInt,
        Math.round(req.wastePct * 100),
        req.totalWithWasteInt,
        req.source
      )
      const estLineInt =
        req.source === 'own' && req.avgCostInt !== null
          ? multiplyQtyByMoney(req.totalWithWasteInt, req.avgCostInt)
          : 0
      insCost.run(
        id,
        req.groupName,
        req.itemName,
        req.source,
        req.itemId,
        req.totalWithWasteInt,
        estLineInt
      )
    }
    insCost.run(id, 'labor', 'أجور التشغيل والعمالة', 'own', null, 0, preview.laborCostInt ?? 0)
    insCost.run(id, 'overhead', 'مصاريف تشغيل عامة', 'own', null, 0, preview.overheadCostInt ?? 0)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'CREATE_SEWING_MATRIX_ORDER',
      tableName: 'production_orders',
      recordId: String(id),
      newValue: { orderNumber, totalQty: preview.totalQty, mode: input.mode, status }
    })

    return id
  })()

  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              c.name AS customerName, po.department, po.status,
              po.start_date AS startDate, po.due_date AS dueDate, po.qty,
              po.estimated_cost_int AS estimatedCostInt, po.actual_cost_int AS actualCostInt,
              po.selling_price_int AS sellingPriceInt, po.profit_int AS profitInt,
              po.profit_margin_pct_int AS profitMarginPctInt
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       WHERE po.id = ?`
    )
    .get(orderId) as ProductionOrderDto

  return {
    ...row,
    estimatedCostInt: showCost ? row.estimatedCostInt : null,
    actualCostInt: showCost ? row.actualCostInt : null,
    profitInt: showCost ? row.profitInt : null,
    profitMarginPctInt: showCost ? row.profitMarginPctInt : null
  }
}

export function getSewingOrderFullDetail(
  sqlite: Database.Database,
  role: UserRole,
  orderId: number
): SewingOrderDetailDto {
  const showCost = canViewCostAndProfit(role)
  const order = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.customer_id AS customerId,
              c.name AS customerName, po.department, po.status,
              po.start_date AS startDate, po.due_date AS dueDate, po.qty,
              po.estimated_cost_int AS estimatedCostInt, po.actual_cost_int AS actualCostInt,
              po.selling_price_int AS sellingPriceInt, po.profit_int AS profitInt,
              po.profit_margin_pct_int AS profitMarginPctInt,
              sod.mode, sod.garment_model AS garmentModel,
              sod.estimated_snapshot_json AS estimatedSnapshotJson,
              sod.has_actual_data AS hasActualData,
              COALESCE(sv.version_no, 'v1') AS versionNo
       FROM production_orders po
       INNER JOIN customers c ON c.id = po.customer_id
       INNER JOIN sewing_order_details sod ON sod.production_order_id = po.id
       LEFT JOIN style_versions sv ON sv.id = sod.style_version_id
       WHERE po.id = ?`
    )
    .get(orderId) as
    | (ProductionOrderDto & {
        mode: SewingMode
        garmentModel: string
        estimatedSnapshotJson: string
        hasActualData: number
        versionNo: string
      })
    | undefined

  if (!order) throw new Error('أمر الخياطة غير موجود')

  const matrix = sqlite
    .prepare(`SELECT size, color, qty FROM sewing_order_matrix WHERE production_order_id = ?`)
    .all(orderId) as Array<{ size: string; color: string; qty: number }>

  const sewingLoc = sqlite
    .prepare(`SELECT id FROM stock_locations WHERE code = 'SEWING' LIMIT 1`)
    .get() as { id: number } | undefined

  const matRows = sqlite
    .prepare(
      `SELECT m.item_id AS itemId, i.sku, i.name AS itemName, i.unit, COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'items' AND l.source_id = i.id AND l.component = '' AND cm.is_active = 1), i.avg_cost_int) AS avgCostInt,
              m.group_name AS groupName, m.source, m.required_qty_int AS requiredQtyInt,
              m.waste_pct_x100 AS wastePctX100, m.total_with_waste_int AS totalWithWasteInt,
              m.issued_qty_int AS issuedQtyInt
       FROM sewing_order_materials m
       INNER JOIN items i ON i.id = m.item_id
       WHERE m.production_order_id = ?`
    )
    .all(orderId) as Array<{
    itemId: number
    sku: string
    itemName: string
    unit: string
    avgCostInt: number
    groupName: BomGroup
    source: OwnerType
    requiredQtyInt: number
    wastePctX100: number
    totalWithWasteInt: number
    issuedQtyInt: number
  }>

  const balStmt = sqlite.prepare(
    `SELECT COALESCE(qty_int, 0) AS qtyInt
     FROM stock_balances
     WHERE item_id = ? AND location_id = ? AND owner_type = ?
       AND COALESCE(owner_customer_id, 0) = COALESCE(?, 0)`
  )

  const materials: SewingMaterialRequirementDto[] = matRows.map((m) => {
    const avail = sewingLoc
      ? (balStmt.get(
          m.itemId,
          sewingLoc.id,
          m.source,
          m.source === 'customer' ? order.customerId : null
        ) as { qtyInt: number } | undefined)
      : undefined
    const availableInSewingInt = avail?.qtyInt ?? 0
    const remainingToIssue = Math.max(0, m.totalWithWasteInt - m.issuedQtyInt)
    const shortageInt = Math.max(0, remainingToIssue - availableInSewingInt)
    return {
      itemId: m.itemId,
      sku: m.sku,
      itemName: m.itemName,
      unit: m.unit,
      groupName: m.groupName,
      source: m.source,
      requiredQtyInt: m.requiredQtyInt,
      wastePct: m.wastePctX100 / 100,
      totalWithWasteInt: m.totalWithWasteInt,
      issuedQtyInt: m.issuedQtyInt,
      availableInSewingInt,
      shortageInt,
      shortageStatus:
        shortageInt <= 0
          ? 'ok'
          : m.source === 'customer'
            ? 'waiting_customer_fabric'
            : 'suggest_transfer_or_purchase',
      avgCostInt: showCost && m.source === 'own' ? m.avgCostInt : null
    }
  })

  const hasActualData = Boolean(order.hasActualData)

  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      customerName: order.customerName,
      department: order.department,
      status: order.status,
      startDate: order.startDate,
      dueDate: order.dueDate,
      qty: order.qty,
      estimatedCostInt: showCost ? order.estimatedCostInt : null,
      actualCostInt: showCost && hasActualData ? order.actualCostInt : null,
      sellingPriceInt: order.sellingPriceInt,
      profitInt: showCost ? order.profitInt : null,
      profitMarginPctInt: showCost ? order.profitMarginPctInt : null
    },
    mode: order.mode,
    styleName: order.garmentModel,
    versionNo: order.versionNo,
    matrix,
    materials,
    hasActualData,
    actualCostDisplay: showCost && hasActualData ? order.actualCostInt : null,
    estimatedSnapshotJson: showCost ? order.estimatedSnapshotJson : ''
  }
}

export function issueSewingMaterial(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof IssueSewingMaterialSchema>
): void {
  const po = sqlite
    .prepare(
      `SELECT id, customer_id AS customerId, status, actual_cost_int AS actualCostInt
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(input.productionOrderId) as
    | { id: number; customerId: number; status: ProductionStatus; actualCostInt: number }
    | undefined

  if (!po) throw new Error('أمر الخياطة غير موجود')
  if (po.status !== 'confirmed' && po.status !== 'in_progress') {
    throw new Error('يجب اعتماد أمر الخياطة قبل صرف الخامات')
  }

  const mat = sqlite
    .prepare(
      `SELECT id, total_with_waste_int AS totalWithWasteInt, issued_qty_int AS issuedQtyInt
       FROM sewing_order_materials
       WHERE production_order_id = ? AND item_id = ? AND source = ?`
    )
    .get(po.id, input.itemId, input.source) as
    | { id: number; totalWithWasteInt: number; issuedQtyInt: number }
    | undefined

  const issueQtyInt = toQtyInt(input.qty)
  const thresholdPct = Number(getSetting(sqlite, 'sewing_over_bom_threshold_pct', '5')) || 0
  if (mat) {
    const maxAllowedInt = Math.round(mat.totalWithWasteInt * (1 + thresholdPct / 100))
    if (mat.issuedQtyInt + issueQtyInt > maxAllowedInt && !input.reason.trim()) {
      throw new Error('تجاوز كمية الـ BOM يتطلب إدخال سبب مكتوب')
    }
  }

  const move = executeInventoryOperation(sqlite, actorUserId, 'admin', {
    operation: 'issue_to_order',
    itemId: input.itemId,
    locationCode: 'SEWING',
    ownerType: input.source,
    ownerCustomerId: input.source === 'customer' ? po.customerId : null,
    qty: input.qty,
    unitCost: 0,
    productionOrderId: po.id,
    rollId: input.rollId ?? null,
    deliveryNoteNo: '',
    reason: input.reason,
    colorLot: '',
    paymentMethod: 'credit'
  })

  if (mat) {
    sqlite
      .prepare(`UPDATE sewing_order_materials SET issued_qty_int = issued_qty_int + ? WHERE id = ?`)
      .run(issueQtyInt, mat.id)
  }

  const addedActualCostInt =
    input.source === 'own' && move.unitCostInt !== null
      ? multiplyQtyByMoney(issueQtyInt, move.unitCostInt)
      : 0

  sqlite
    .prepare(
      `UPDATE sewing_order_details SET has_actual_data = 1 WHERE production_order_id = ?`
    )
    .run(po.id)

  if (addedActualCostInt > 0) {
    sqlite
      .prepare(`UPDATE production_orders SET actual_cost_int = actual_cost_int + ? WHERE id = ?`)
      .run(addedActualCostInt, po.id)
  }

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ISSUE_SEWING_MATERIAL',
    tableName: 'sewing_order_materials',
    recordId: String(po.id),
    newValue: { ...input, role }
  })
}

export function transitionSewingOrderStatus(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: z.infer<typeof TransitionSewingOrderSchema>
): ProductionOrderDto {
  const po = sqlite
    .prepare(
      `SELECT id, customer_id AS customerId, status, estimated_cost_int AS estimatedCostInt,
              selling_price_int AS sellingPriceInt
       FROM production_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(input.orderId) as
    | {
        id: number
        customerId: number
        status: ProductionStatus
        estimatedCostInt: number
        sellingPriceInt: number
      }
    | undefined

  if (!po) throw new Error('أمر الخياطة غير موجود')
  assertValidStatusTransition(po.status, input.nextStatus)

  if (input.nextStatus === 'cancelled') {
    if (!input.reason.trim()) {
      throw new Error('يجب إدخال سبب مكتوب عند إلغاء الأمر')
    }
    const issuedMats = sqlite
      .prepare(
        `SELECT id, item_id AS itemId, source, issued_qty_int AS issuedQtyInt
         FROM sewing_order_materials
         WHERE production_order_id = ? AND issued_qty_int > 0`
      )
      .all(po.id) as Array<{ id: number; itemId: number; source: OwnerType; issuedQtyInt: number }>

    for (const m of issuedMats) {
      executeInventoryOperation(sqlite, actorUserId, 'admin', {
        operation: 'return_from_order',
        itemId: m.itemId,
        locationCode: 'SEWING',
        ownerType: m.source,
        ownerCustomerId: m.source === 'customer' ? po.customerId : null,
        qty: fromQtyInt(m.issuedQtyInt).toNumber(),
        unitCost: 0,
        productionOrderId: po.id,
        deliveryNoteNo: '',
        reason: `مرتجع إلغاء أمر: ${input.reason}`,
        colorLot: '',
        paymentMethod: 'credit'
      })
      sqlite.prepare(`UPDATE sewing_order_materials SET issued_qty_int = 0 WHERE id = ?`).run(m.id)
    }

    sqlite
      .prepare(`UPDATE sewing_order_details SET cancel_reason = ? WHERE production_order_id = ?`)
      .run(input.reason, po.id)
  } else if (input.nextStatus === 'confirmed') {
    const snapshot = JSON.stringify({
      frozenAt: new Date().toISOString(),
      estimatedCostInt: po.estimatedCostInt,
      sellingPriceInt: po.sellingPriceInt
    })
    sqlite
      .prepare(
        `UPDATE sewing_order_details SET estimated_snapshot_json = ? WHERE production_order_id = ?`
      )
      .run(snapshot, po.id)
  }

  sqlite
    .prepare(`UPDATE production_orders SET status = ? WHERE id = ?`)
    .run(input.nextStatus, po.id)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'TRANSITION_SEWING_ORDER',
    tableName: 'production_orders',
    recordId: String(po.id),
    oldValue: { status: po.status },
    newValue: { status: input.nextStatus, reason: input.reason }
  })

  captureOrderCostSnapshot(sqlite, po.id, actorUserId)
  return getSewingOrderFullDetail(sqlite, role, po.id).order
}

export function deleteSewingOrder(
  sqlite: Database.Database,
  actorUserId: number,
  orderId: number
): void {
  const issued = sqlite
    .prepare(
      `SELECT COALESCE(SUM(issued_qty_int), 0) AS totalIssued
       FROM sewing_order_materials WHERE production_order_id = ?`
    )
    .get(orderId) as { totalIssued: number }

  if (issued.totalIssued > 0) {
    throw new Error('لا يمكن حذف أمر خياطة بعد صرف خامات له')
  }

  const nowIso = new Date().toISOString()
  sqlite.prepare(`UPDATE production_orders SET deleted_at = ? WHERE id = ?`).run(nowIso, orderId)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_SEWING_ORDER',
    tableName: 'production_orders',
    recordId: String(orderId),
    newValue: { deletedAt: nowIso }
  })
}
