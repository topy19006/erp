import type Database from 'better-sqlite3'
import { writeAuditLog } from '@main/services/audit'
import {
  DEFAULT_UNIT_CONVERSIONS,
  MATERIAL_UNITS,
  RECIPE_UNITS,
  type MaterialUnit,
  type RecipeUnit,
  type UnitConversions
} from '@shared/costEngine'

/**
 * وحدات القياس والتحويل (حل 17).
 *
 * بتشتري بالكيلو وبتستهلك بالجرام، وباللفة وبتستهلك بالمتر. المعامل بين
 * الوحدتين بقى صف في قاعدة البيانات تقدر تراجعه وتعدّله، مش رقم مخبّي في
 * الكود. الغلطة في المعامل بتتكرر بصمت على كل الأوامر، فالشاشة بتعرض المعامل
 * بشكل مفهوم وتنبّه على أي تركيبة ناقصة.
 */

export interface UnitConversionRow {
  id: number
  materialUnit: MaterialUnit
  recipeUnit: RecipeUnit
  factor: number
  note: string
  preview: string
}

export interface UnitConversionSaveInput {
  materialUnit: MaterialUnit
  recipeUnit: RecipeUnit
  factor: number
  note?: string
}

const FACTOR_SCALE = 1_000_000

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

export function listUnitConversions(sqlite: Database.Database): UnitConversionRow[] {
  const rows = sqlite
    .prepare(
      `SELECT id, material_unit AS materialUnit, recipe_unit AS recipeUnit,
              factor_x1000000 AS factorX, note
       FROM unit_conversions ORDER BY material_unit, recipe_unit`
    )
    .all() as Array<{ id: number; materialUnit: MaterialUnit; recipeUnit: RecipeUnit; factorX: number; note: string }>

  return rows.map((row) => {
    const factor = row.factorX / FACTOR_SCALE
    return {
      id: row.id,
      materialUnit: row.materialUnit,
      recipeUnit: row.recipeUnit,
      factor,
      note: row.note,
      preview: factor === 0 ? '—' : `١ ${row.materialUnit} = ${round6(1 / factor)} ${row.recipeUnit}`
    }
  })
}

/** خريطة التحويل اللي المحرك بيشتغل بيها — من قاعدة البيانات. */
export function loadUnitConversions(sqlite: Database.Database): UnitConversions {
  const map = {} as UnitConversions
  let rows: UnitConversionRow[]
  try {
    rows = listUnitConversions(sqlite)
  } catch {
    // قاعدة قديمة لسه الميجريشن ما اشتغلش عليها: نرجع للمعاملات الافتراضية
    // بدل ما نكسر أي حساب.
    return DEFAULT_UNIT_CONVERSIONS
  }
  if (rows.length === 0) return DEFAULT_UNIT_CONVERSIONS
  for (const row of rows) {
    const bucket = (map[row.materialUnit] ??= {})
    bucket[row.recipeUnit] = String(row.factor)
  }
  return map
}

export function saveUnitConversion(
  sqlite: Database.Database,
  actorUserId: number,
  input: UnitConversionSaveInput
): UnitConversionRow {
  if (!MATERIAL_UNITS.includes(input.materialUnit)) throw new Error('وحدة الشراء غير معروفة')
  if (!RECIPE_UNITS.includes(input.recipeUnit)) throw new Error('وحدة الاستهلاك غير معروفة')
  if (!Number.isFinite(input.factor) || input.factor <= 0) {
    throw new Error('المعامل لازم يكون رقم أكبر من صفر')
  }
  const factorX = Math.round(input.factor * FACTOR_SCALE)
  if (factorX <= 0) throw new Error('المعامل صغير أوي — أقل قيمة مسموحة 0.000001')
  const now = new Date().toISOString()

  const old = sqlite
    .prepare(`SELECT * FROM unit_conversions WHERE material_unit = ? AND recipe_unit = ?`)
    .get(input.materialUnit, input.recipeUnit)

  sqlite
    .prepare(
      `INSERT INTO unit_conversions (material_unit, recipe_unit, factor_x1000000, note, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (material_unit, recipe_unit)
       DO UPDATE SET factor_x1000000 = excluded.factor_x1000000, note = excluded.note, updated_at = excluded.updated_at`
    )
    .run(input.materialUnit, input.recipeUnit, factorX, input.note ?? '', now)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: old ? 'UPDATE_UNIT_CONVERSION' : 'CREATE_UNIT_CONVERSION',
    tableName: 'unit_conversions',
    recordId: `${input.materialUnit}->${input.recipeUnit}`,
    oldValue: old,
    newValue: { materialUnit: input.materialUnit, recipeUnit: input.recipeUnit, factorX }
  })

  const saved = listUnitConversions(sqlite).find(
    (row) => row.materialUnit === input.materialUnit && row.recipeUnit === input.recipeUnit
  )
  if (!saved) throw new Error('المعامل لم يُحفظ')
  return saved
}

export function deleteUnitConversion(
  sqlite: Database.Database,
  actorUserId: number,
  id: number
): { deleted: boolean } {
  const old = sqlite.prepare(`SELECT * FROM unit_conversions WHERE id = ?`).get(id)
  if (!old) throw new Error('المعامل غير موجود')
  sqlite.prepare(`DELETE FROM unit_conversions WHERE id = ?`).run(id)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'DELETE_UNIT_CONVERSION',
    tableName: 'unit_conversions',
    recordId: String(id),
    oldValue: old
  })
  return { deleted: true }
}

/**
 * تركيبات مستخدمة في وصفات وملها معامل — دي أخطر حاجة في الشاشة، لأن الحساب
 * بيسقط السطر بصمت.
 */
export function listMissingConversions(sqlite: Database.Database): Array<{
  materialUnit: MaterialUnit
  recipeUnit: RecipeUnit
  lines: number
}> {
  return sqlite
    .prepare(
      `SELECT m.unit AS materialUnit, l.unit AS recipeUnit, COUNT(*) AS lines
       FROM cost_recipe_lines l
       JOIN cost_materials m ON m.id = l.material_id
       LEFT JOIN unit_conversions c ON c.material_unit = m.unit AND c.recipe_unit = l.unit
       WHERE c.id IS NULL
       GROUP BY m.unit, l.unit`
    )
    .all() as Array<{ materialUnit: MaterialUnit; recipeUnit: RecipeUnit; lines: number }>
}
