import type Database from 'better-sqlite3'
import Decimal from 'decimal.js'
import type {
  CostDepartmentKey,
  CostMaterialDto,
  CostRecipeDto,
  CostSnapshotDto
} from '@shared/contracts'
import {
  computeRecipeCost,
  type CostEngineMaterialInput,
  type CostEngineResult,
  type MaterialUnit,
  type RecipeUnit
} from '@shared/costEngine'
import { fromMoneyInt, toMoneyInt, toQtyInt, fromQtyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { loadUnitConversions } from '@main/modules/costing/units'

/** يحوّل قسم أمر الإنتاج إلى قسم كتالوج التكلفة. */
export function costDepartmentOf(orderDepartment: string): CostDepartmentKey {
  if (orderDepartment === 'silk_screen' || orderDepartment === 'dtf' || orderDepartment === 'lc') {
    return orderDepartment
  }
  return 'sewing'
}

interface MaterialRow {
  id: number
  department: string
  name_ar: string
  name_en: string
  unit: string
  unit_price_int: number
  supplier: string
  note: string
  is_active: number
  updated_at: string
}

function toMaterialDto(row: MaterialRow): CostMaterialDto {
  return {
    id: row.id,
    department: row.department as CostDepartmentKey,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    unit: row.unit,
    unitPriceEgp: fromMoneyInt(row.unit_price_int).toNumber(),
    supplier: row.supplier,
    note: row.note,
    isActive: row.is_active === 1,
    updatedAt: row.updated_at
  }
}

export function listCostMaterials(
  sqlite: Database.Database,
  department?: CostDepartmentKey
): CostMaterialDto[] {
  const rows = (
    department
      ? sqlite
          .prepare(
            `SELECT * FROM cost_materials WHERE department = ? AND is_active = 1 ORDER BY name_ar`
          )
          .all(department)
      : sqlite.prepare(`SELECT * FROM cost_materials WHERE is_active = 1 ORDER BY department, name_ar`).all()
  ) as MaterialRow[]
  return rows.map(toMaterialDto)
}

export function saveCostMaterial(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    department: CostDepartmentKey
    nameAr: string
    nameEn: string
    unit: string
    unitPriceEgp: number
    supplier: string
    note: string
    isActive: boolean
  }
): CostMaterialDto {
  const nowIso = new Date().toISOString()
  const priceInt = toMoneyInt(input.unitPriceEgp)
  if (input.id) {
    const existing = sqlite.prepare(`SELECT id FROM cost_materials WHERE id = ?`).get(input.id)
    if (!existing) throw new Error('الخامة غير موجودة')
    sqlite
      .prepare(
        `UPDATE cost_materials
         SET department = ?, name_ar = ?, name_en = ?, unit = ?, unit_price_int = ?, supplier = ?, note = ?, is_active = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.department,
        input.nameAr,
        input.nameEn,
        input.unit,
        priceInt,
        input.supplier,
        input.note,
        input.isActive ? 1 : 0,
        nowIso,
        input.id
      )
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE_COST_MATERIAL',
      tableName: 'cost_materials',
      recordId: String(input.id),
      newValue: { name: input.nameAr, unitPriceInt: priceInt, unit: input.unit }
    })
    const row = sqlite.prepare(`SELECT * FROM cost_materials WHERE id = ?`).get(input.id) as MaterialRow
    return toMaterialDto(row)
  }
  const info = sqlite
    .prepare(
      `INSERT INTO cost_materials (department, name_ar, name_en, unit, unit_price_int, supplier, note, is_active, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.department,
      input.nameAr,
      input.nameEn,
      input.unit,
      priceInt,
      input.supplier,
      input.note,
      input.isActive ? 1 : 0,
      nowIso,
      nowIso
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE_COST_MATERIAL',
    tableName: 'cost_materials',
    recordId: String(id),
    newValue: { name: input.nameAr, unitPriceInt: priceInt, unit: input.unit }
  })
  const row = sqlite.prepare(`SELECT * FROM cost_materials WHERE id = ?`).get(id) as MaterialRow
  return toMaterialDto(row)
}

export function deleteCostMaterial(sqlite: Database.Database, actorUserId: number, id: number): void {
  const used = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM cost_recipe_lines WHERE material_id = ?`)
    .get(id) as { cnt: number }
  if (used.cnt > 0) throw new Error('الخامة مستخدمة في وصفة: احذفها من الوصفة الأول')
  sqlite.prepare(`UPDATE cost_materials SET is_active = 0, updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    id
  )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_COST_MATERIAL',
    tableName: 'cost_materials',
    recordId: String(id),
    newValue: { deleted: true }
  })
}

interface RecipeRow {
  id: number
  department: string
  name_ar: string
  name_en: string
  labor_minutes_per_piece_x1000: number
  labor_rate_per_hour_int: number
  waste_pct_x100: number
  overhead_per_piece_int: number
  overhead_per_order_int: number
  margin_pct_x100: number
  manual_selling_price_int: number | null
  is_default: number
  is_active: number
  note: string
  updated_at: string
}

interface RecipeLineRow {
  id: number
  recipe_id: number
  material_id: number
  material_name: string
  material_unit: string
  scope: string
  qty_x1000: number
  unit: string
  note: string
}

function toRecipeDto(row: RecipeRow, lines: RecipeLineRow[]): CostRecipeDto {
  return {
    id: row.id,
    department: row.department as CostDepartmentKey,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    laborMinutesPerPiece: fromQtyInt(row.labor_minutes_per_piece_x1000).toNumber(),
    laborRatePerHourEgp: fromMoneyInt(row.labor_rate_per_hour_int).toNumber(),
    wastePct: row.waste_pct_x100 / 100,
    overheadPerPieceEgp: fromMoneyInt(row.overhead_per_piece_int).toNumber(),
    overheadPerOrderEgp: fromMoneyInt(row.overhead_per_order_int).toNumber(),
    marginPct: row.margin_pct_x100 / 100,
    manualSellingPriceEgp:
      row.manual_selling_price_int === null ? null : fromMoneyInt(row.manual_selling_price_int).toNumber(),
    isDefault: row.is_default === 1,
    isActive: row.is_active === 1,
    note: row.note,
    updatedAt: row.updated_at,
    lines: lines.map((line) => ({
      id: line.id,
      materialId: line.material_id,
      materialName: line.material_name,
      materialUnit: line.material_unit,
      scope: line.scope === 'per_order' ? 'per_order' : 'per_piece',
      qty: fromQtyInt(line.qty_x1000).toNumber(),
      unit: line.unit,
      note: line.note,
      costEgp: 0
    }))
  }
}

function loadRecipeLines(sqlite: Database.Database, recipeId: number): RecipeLineRow[] {
  return sqlite
    .prepare(
      `SELECT l.id, l.recipe_id, l.material_id, m.name_ar AS material_name, m.unit AS material_unit,
              l.scope, l.qty_x1000, l.unit, l.note
       FROM cost_recipe_lines l
       JOIN cost_materials m ON m.id = l.material_id
       WHERE l.recipe_id = ?
       ORDER BY l.sort_order, l.id`
    )
    .all(recipeId) as RecipeLineRow[]
}

export function listCostRecipes(
  sqlite: Database.Database,
  department?: CostDepartmentKey
): CostRecipeDto[] {
  const rows = (
    department
      ? sqlite
          .prepare(`SELECT * FROM cost_recipes WHERE department = ? AND is_active = 1 ORDER BY is_default DESC, name_ar`)
          .all(department)
      : sqlite
          .prepare(`SELECT * FROM cost_recipes WHERE is_active = 1 ORDER BY department, is_default DESC, name_ar`)
          .all()
  ) as RecipeRow[]
  return rows.map((row) => toRecipeDto(row, loadRecipeLines(sqlite, row.id)))
}

export function getCostRecipe(sqlite: Database.Database, recipeId: number): CostRecipeDto {
  const row = sqlite.prepare(`SELECT * FROM cost_recipes WHERE id = ?`).get(recipeId) as RecipeRow | undefined
  if (!row) throw new Error('الوصفة غير موجودة')
  return toRecipeDto(row, loadRecipeLines(sqlite, recipeId))
}

export function saveCostRecipe(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    department: CostDepartmentKey
    nameAr: string
    nameEn: string
    laborMinutesPerPiece: number
    laborRatePerHourEgp: number
    wastePct: number
    overheadPerPieceEgp: number
    overheadPerOrderEgp: number
    marginPct: number
    manualSellingPriceEgp: number | null
    isDefault: boolean
    note: string
    lines: Array<{
      materialId: number
      scope: 'per_piece' | 'per_order'
      qty: number
      unit: string
      note: string
    }>
  }
): CostRecipeDto {
  // الهامش هنا هامش من سعر البيع: السعر = التكلفة ÷ (1 − الهامش). صفر أو 100 أو أكتر
  // بيدّي سعر مساوي للتكلفة أو قسمة على صفر، فبنرفضهم برسالة واضحة بدل رقم غريب.
  const hasManualPrice = input.manualSellingPriceEgp !== null && input.manualSellingPriceEgp > 0
  if (!hasManualPrice && (input.marginPct <= 0 || input.marginPct >= 100)) {
    throw new Error('الهامش لازم يكون أكبر من صفر وأقل من 100%')
  }
  const nowIso = new Date().toISOString()
  const run = sqlite.transaction(() => {
    let recipeId = input.id
    const values = [
      input.department,
      input.nameAr,
      input.nameEn,
      toQtyInt(input.laborMinutesPerPiece),
      toMoneyInt(input.laborRatePerHourEgp),
      Math.round(input.wastePct * 100),
      toMoneyInt(input.overheadPerPieceEgp),
      toMoneyInt(input.overheadPerOrderEgp),
      Math.round(input.marginPct * 100),
      input.manualSellingPriceEgp === null ? null : toMoneyInt(input.manualSellingPriceEgp),
      input.isDefault ? 1 : 0,
      input.note,
      nowIso
    ] as const

    if (recipeId) {
      const exists = sqlite.prepare(`SELECT id FROM cost_recipes WHERE id = ?`).get(recipeId)
      if (!exists) throw new Error('الوصفة غير موجودة')
      sqlite
        .prepare(
          `UPDATE cost_recipes SET department = ?, name_ar = ?, name_en = ?, labor_minutes_per_piece_x1000 = ?,
             labor_rate_per_hour_int = ?, waste_pct_x100 = ?, overhead_per_piece_int = ?, overhead_per_order_int = ?,
             margin_pct_x100 = ?, manual_selling_price_int = ?, is_default = ?, note = ?, updated_at = ?, is_active = 1
           WHERE id = ?`
        )
        .run(...values, recipeId)
      sqlite.prepare(`DELETE FROM cost_recipe_lines WHERE recipe_id = ?`).run(recipeId)
    } else {
      const info = sqlite
        .prepare(
          `INSERT INTO cost_recipes (department, name_ar, name_en, labor_minutes_per_piece_x1000, labor_rate_per_hour_int,
             waste_pct_x100, overhead_per_piece_int, overhead_per_order_int, margin_pct_x100, manual_selling_price_int,
             is_default, note, updated_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(...values, nowIso)
      recipeId = Number(info.lastInsertRowid)
    }

    if (input.isDefault) {
      sqlite
        .prepare(`UPDATE cost_recipes SET is_default = 0 WHERE department = ? AND id <> ?`)
        .run(input.department, recipeId)
    }

    const insLine = sqlite.prepare(
      `INSERT INTO cost_recipe_lines (recipe_id, material_id, scope, qty_x1000, unit, note, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    input.lines.forEach((line, index) => {
      const material = sqlite
        .prepare(`SELECT id FROM cost_materials WHERE id = ? AND is_active = 1`)
        .get(line.materialId)
      if (!material) throw new Error('بند الوصفة بيشاور على خامة غير موجودة')
      insLine.run(recipeId, line.materialId, line.scope, toQtyInt(line.qty), line.unit, line.note, index)
    })

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'UPDATE_COST_RECIPE' : 'CREATE_COST_RECIPE',
      tableName: 'cost_recipes',
      recordId: String(recipeId),
      newValue: { name: input.nameAr, department: input.department, lines: input.lines.length }
    })
    return recipeId
  })
  const recipeId = run()
  return getCostRecipe(sqlite, recipeId)
}

export function deleteCostRecipe(sqlite: Database.Database, actorUserId: number, id: number): void {
  sqlite.prepare(`UPDATE cost_recipes SET is_active = 0, is_default = 0, updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    id
  )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_COST_RECIPE',
    tableName: 'cost_recipes',
    recordId: String(id),
    newValue: { deleted: true }
  })
}

/** يحوّل وصفة من القاعدة إلى مدخلات المحرك مع أسعار الخامات الحالية. */
export function buildEngineInput(
  sqlite: Database.Database,
  recipeId: number,
  qty: number,
  manualSellingPriceEgp?: number | null
): { recipe: CostRecipeDto; materials: CostEngineMaterialInput[]; input: Parameters<typeof computeRecipeCost>[0] } {
  const recipe = getCostRecipe(sqlite, recipeId)
  const rows = sqlite
    .prepare(`SELECT id, name_ar, unit, unit_price_int FROM cost_materials WHERE is_active = 1`)
    .all() as Array<{ id: number; name_ar: string; unit: string; unit_price_int: number }>
  const materials: CostEngineMaterialInput[] = rows.map((row) => ({
    materialId: row.id,
    name: row.name_ar,
    unit: row.unit as MaterialUnit,
    unitPriceEgp: fromMoneyInt(row.unit_price_int).toNumber()
  }))
  return {
    recipe,
    materials,
    input: {
      qty,
      lines: recipe.lines.map((line) => ({
        materialId: line.materialId,
        qty: line.qty,
        unit: line.unit as RecipeUnit,
        scope: line.scope,
        note: line.note
      })),
      laborMinutesPerPiece: recipe.laborMinutesPerPiece,
      laborRatePerHourEgp: recipe.laborRatePerHourEgp,
      wastePct: recipe.wastePct,
      overheadPerPieceEgp: recipe.overheadPerPieceEgp,
      overheadPerOrderEgp: recipe.overheadPerOrderEgp,
      marginPct: recipe.marginPct,
      manualSellingPriceEgp:
        manualSellingPriceEgp === undefined ? recipe.manualSellingPriceEgp : manualSellingPriceEgp
    }
  }
}

export function computeCost(
  sqlite: Database.Database,
  input: { recipeId: number; qty: number; manualSellingPriceEgp?: number | null }
): CostEngineResult & { recipeId: number; recipeName: string; department: string } {
  const built = buildEngineInput(sqlite, input.recipeId, input.qty, input.manualSellingPriceEgp)
  // معاملات التحويل من قاعدة البيانات (حل 17) — مش من جدول ثابت في الكود.
  const result = computeRecipeCost(built.input, built.materials, loadUnitConversions(sqlite))
  return { ...result, recipeId: built.recipe.id, recipeName: built.recipe.nameAr, department: built.recipe.department }
}

function defaultRecipeId(sqlite: Database.Database, department: CostDepartmentKey): number | null {
  const row = sqlite
    .prepare(
      `SELECT id FROM cost_recipes WHERE department = ? AND is_active = 1 ORDER BY is_default DESC, id LIMIT 1`
    )
    .get(department) as { id: number } | undefined
  return row ? row.id : null
}

function insertSnapshot(
  sqlite: Database.Database,
  params: {
    refType: 'order' | 'invoice'
    refId: number
    department: string
    recipeId: number | null
    recipeName: string
    qty: number
    result: CostEngineResult
    createdAt: string
    createdBy: number | null
  }
): void {
  const r = params.result
  const overheadTotal = new Decimal(r.overheadPerPieceEgp)
    .times(r.qty)
    .plus(r.overheadPerOrderEgp)
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO cost_snapshots
        (ref_type, ref_id, department, recipe_id, recipe_name, qty, material_cost_int, labor_cost_int,
         waste_cost_int, overhead_cost_int, unit_cost_int, total_cost_int, unit_selling_int, total_selling_int,
         profit_int, margin_pct_int, payload_json, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.refType,
      params.refId,
      params.department,
      params.recipeId,
      params.recipeName,
      params.qty,
      toMoneyInt(new Decimal(r.materialPerPieceEgp).times(r.qty).plus(r.materialPerOrderEgp)),
      toMoneyInt(new Decimal(r.laborPerPieceEgp).times(r.qty)),
      toMoneyInt(new Decimal(r.wastePerPieceEgp).times(r.qty).plus(r.wastePerOrderEgp)),
      toMoneyInt(overheadTotal),
      toMoneyInt(r.unitCostEgp),
      toMoneyInt(r.totalCostEgp),
      toMoneyInt(r.unitSellingPriceEgp),
      toMoneyInt(r.totalSellingEgp),
      toMoneyInt(r.totalProfitEgp),
      toMoneyInt(r.marginPct),
      JSON.stringify({ result: r, recipeId: params.recipeId, recipeName: params.recipeName }),
      params.createdAt,
      params.createdBy
    )
}

/**
 * يحفظ نسخة مجمّدة من تكلفة أمر إنتاج من الوصفة الافتراضية لقسمه.
 * تُكتب مرة واحدة لكل أمر (INSERT OR IGNORE) وبتتحسب بأسعار الخامات وقت الإنشاء،
 * فتغيير أي سعر بعد كده ما بيغيّرش الأمر أو تقاريره.
 */
export function captureOrderCostSnapshot(
  sqlite: Database.Database,
  productionOrderId: number,
  actorUserId: number | null = null
): CostSnapshotDto | null {
  const order = sqlite
    .prepare(`SELECT id, department, qty, selling_price_int, created_at FROM production_orders WHERE id = ?`)
    .get(productionOrderId) as
    | { id: number; department: string; qty: number; selling_price_int: number; created_at: string }
    | undefined
  if (!order || order.qty <= 0) return null
  const department = costDepartmentOf(order.department)
  const recipeId = defaultRecipeId(sqlite, department)
  if (!recipeId) return null
  const built = buildEngineInput(sqlite, recipeId, order.qty)
  // لو الأمر له سعر بيع محدد، الهامش بيتحسب منه بدل هامش الوصفة
  const sellingPerPiece = fromMoneyInt(order.selling_price_int).div(order.qty)
  const input =
    sellingPerPiece.gt(0) && order.selling_price_int > 0
      ? { ...built.input, manualSellingPriceEgp: sellingPerPiece.toNumber() }
      : built.input
  const result = computeRecipeCost(input, built.materials, loadUnitConversions(sqlite))
  insertSnapshot(sqlite, {
    refType: 'order',
    refId: order.id,
    department: order.department,
    recipeId,
    recipeName: built.recipe.nameAr,
    qty: order.qty,
    result,
    createdAt: new Date().toISOString(),
    createdBy: actorUserId
  })
  return getCostSnapshot(sqlite, 'order', order.id)
}

/** نسخة الفاتورة: لو الأمر عنده snapshot بنسخه كما هو، وإلا بتحسب من الوصفة الحالية. */
export function captureInvoiceCostSnapshot(
  sqlite: Database.Database,
  invoiceId: number,
  productionOrderId: number | null,
  actorUserId: number | null = null
): CostSnapshotDto | null {
  if (!productionOrderId) return null
  const orderSnapshot = getCostSnapshot(sqlite, 'order', productionOrderId)
  if (!orderSnapshot) {
    captureOrderCostSnapshot(sqlite, productionOrderId, actorUserId)
  }
  return copyOrderSnapshotToInvoice(sqlite, productionOrderId, invoiceId, actorUserId)
}

function copyOrderSnapshotToInvoice(
  sqlite: Database.Database,
  orderId: number,
  invoiceId: number,
  actorUserId: number | null
): CostSnapshotDto | null {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO cost_snapshots
        (ref_type, ref_id, department, recipe_id, recipe_name, qty, material_cost_int, labor_cost_int,
         waste_cost_int, overhead_cost_int, unit_cost_int, total_cost_int, unit_selling_int, total_selling_int,
         profit_int, margin_pct_int, payload_json, created_at, created_by)
       SELECT 'invoice', ?, department, recipe_id, recipe_name, qty, material_cost_int, labor_cost_int,
         waste_cost_int, overhead_cost_int, unit_cost_int, total_cost_int, unit_selling_int, total_selling_int,
         profit_int, margin_pct_int, payload_json, ?, ?
       FROM cost_snapshots WHERE ref_type = 'order' AND ref_id = ?`
    )
    .run(invoiceId, new Date().toISOString(), actorUserId, orderId)
  return getCostSnapshot(sqlite, 'invoice', invoiceId)
}

export function getCostSnapshot(
  sqlite: Database.Database,
  refType: 'order' | 'invoice',
  refId: number
): CostSnapshotDto | null {
  const row = sqlite
    .prepare(`SELECT * FROM cost_snapshots WHERE ref_type = ? AND ref_id = ?`)
    .get(refType, refId) as
    | {
        id: number
        ref_type: string
        ref_id: number
        department: string
        recipe_id: number | null
        recipe_name: string
        qty: number
        material_cost_int: number
        labor_cost_int: number
        waste_cost_int: number
        overhead_cost_int: number
        unit_cost_int: number
        total_cost_int: number
        unit_selling_int: number
        total_selling_int: number
        profit_int: number
        margin_pct_int: number
        created_at: string
      }
    | undefined
  if (!row) return null
  return {
    id: row.id,
    refType: row.ref_type === 'invoice' ? 'invoice' : 'order',
    refId: row.ref_id,
    department: row.department,
    recipeId: row.recipe_id,
    recipeName: row.recipe_name,
    qty: row.qty,
    materialCostEgp: fromMoneyInt(row.material_cost_int).toNumber(),
    laborCostEgp: fromMoneyInt(row.labor_cost_int).toNumber(),
    wasteCostEgp: fromMoneyInt(row.waste_cost_int).toNumber(),
    overheadCostEgp: fromMoneyInt(row.overhead_cost_int).toNumber(),
    unitCostEgp: fromMoneyInt(row.unit_cost_int).toNumber(),
    totalCostEgp: fromMoneyInt(row.total_cost_int).toNumber(),
    unitSellingEgp: fromMoneyInt(row.unit_selling_int).toNumber(),
    totalSellingEgp: fromMoneyInt(row.total_selling_int).toNumber(),
    profitEgp: fromMoneyInt(row.profit_int).toNumber(),
    marginPct: fromMoneyInt(row.margin_pct_int).toNumber(),
    createdAt: row.created_at
  }
}
