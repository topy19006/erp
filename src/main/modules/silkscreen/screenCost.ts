import type Database from 'better-sqlite3'
import { screenCostPerUse } from '@shared/screenCost'

export interface ScreenCostLine {
  id: number
  code: string
  design: string
  perUseInt: number
}

export interface DesignScreenCost {
  /** عدد الشبلونات المستخدمة في التصميم. */
  screens: number
  /** عدد الطبقات = عدد القطع × عدد الشبلونات. */
  impressions: number
  totalInt: number
  /** نصيب القطعة الواحدة. */
  perPieceInt: number
  lines: ScreenCostLine[]
}

/**
 * الشبلونات المرتبطة بتصميم: المطابقة على اسم التصميم المسجل على الشبلونة،
 * والمتقاعدة مستبعدة لأنها مش بتستخدم تاني.
 */
export function screensForDesign(sqlite: Database.Database, designName: string): ScreenCostLine[] {
  const design = designName.trim()
  if (!design) return []
  const rows = sqlite
    .prepare(
      `SELECT id, code, linked_design AS design, frame_cost_int AS frameCostInt,
              mesh_cost_int AS meshCostInt, emulsion_cost_int AS emulsionCostInt,
              film_cost_int AS filmCostInt, chemical_cost_int AS chemicalCostInt,
              max_uses AS maxUses
       FROM silk_screens
       WHERE lower(trim(linked_design)) = lower(trim(?)) AND status <> 'retired'
       ORDER BY id`
    )
    .all(design) as Array<{
    id: number
    code: string
    design: string
    frameCostInt: number
    meshCostInt: number
    emulsionCostInt: number
    filmCostInt: number
    chemicalCostInt: number
    maxUses: number
  }>

  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    design: row.design,
    perUseInt: screenCostPerUse(row).perUseInt
  }))
}

/**
 * تكلفة شبلونات التصميم على كمية معينة: حصة كل شبلونة × عدد القطع.
 * مفيش شبلونات مرتبطة بالتصميم ⇒ صفر، ومفيش أي رقم افتراضي من عندنا.
 */
export function screenCostForDesign(
  sqlite: Database.Database,
  designName: string,
  qty: number
): DesignScreenCost {
  const lines = screensForDesign(sqlite, designName)
  const pieces = Math.max(0, Math.round(qty || 0))
  const totalInt = lines.reduce((sum, line) => sum + line.perUseInt * pieces, 0)
  return {
    screens: lines.length,
    impressions: pieces * lines.length,
    totalInt,
    perPieceInt: pieces > 0 ? Math.round(totalInt / pieces) : 0,
    lines
  }
}
