import type Database from 'better-sqlite3'
import type {
  SilkColorRecipeDto,
  SilkInkDepositDto,
  SilkInkTypeDto,
  SilkPressRateDto,
  SilkScreenDto
} from '@shared/contracts'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { deriveRecipeCostPerKgInt } from './costEngine'

export function listInkTypes(sqlite: Database.Database): SilkInkTypeDto[] {
  const rows = sqlite
    .prepare(
      `SELECT t.id, t.code, t.name, t.item_id AS itemId, i.name AS itemName,
              t.fallback_price_per_kg_int AS fallbackInt, i.avg_cost_int AS itemCostInt,
              t.additive_pct_x100 AS additivePctX100,
              t.default_defect_pct_x100 AS defaultDefectPctX100,
              t.is_special_ink AS isSpecialInk, t.is_example AS isExample
       FROM silk_ink_types t
       LEFT JOIN items i ON i.id = t.item_id
       ORDER BY t.code ASC`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    itemId: number | null
    itemName: string | null
    fallbackInt: number
    itemCostInt: number | null
    additivePctX100: number
    defaultDefectPctX100: number
    isSpecialInk: number
    isExample: number
  }>

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    itemId: r.itemId,
    itemName: r.itemName,
    effectivePricePerKgInt: r.itemCostInt && r.itemCostInt > 0 ? r.itemCostInt : r.fallbackInt,
    additivePct: r.additivePctX100 / 100,
    defaultDefectPct: r.defaultDefectPctX100 / 100,
    isSpecialInk: Boolean(r.isSpecialInk),
    isExample: Boolean(r.isExample)
  }))
}

export function saveInkType(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    code: string
    name: string
    itemId?: number | null
    fallbackPricePerKg: number
    additivePct: number
    defaultDefectPct: number
    isSpecialInk: boolean
  }
): SilkInkTypeDto {
  const fallbackInt = toMoneyInt(input.fallbackPricePerKg)
  const addX100 = Math.round(input.additivePct * 100)
  const defX100 = Math.round(input.defaultDefectPct * 100)

  if (input.id) {
    sqlite
      .prepare(
        `UPDATE silk_ink_types
         SET code = ?, name = ?, item_id = ?, fallback_price_per_kg_int = ?,
             additive_pct_x100 = ?, default_defect_pct_x100 = ?, is_special_ink = ?, is_example = 0
         WHERE id = ?`
      )
      .run(
        input.code.trim(),
        input.name.trim(),
        input.itemId ?? null,
        fallbackInt,
        addX100,
        defX100,
        input.isSpecialInk ? 1 : 0,
        input.id
      )
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'silk_ink_types',
      recordId: String(input.id),
      newValue: { code: input.code, name: input.name }
    })
    return listInkTypes(sqlite).find((x) => x.id === input.id)!
  }

  const info = sqlite
    .prepare(
      `INSERT INTO silk_ink_types
       (code, name, item_id, fallback_price_per_kg_int, additive_pct_x100, default_defect_pct_x100, is_special_ink, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      input.code.trim(),
      input.name.trim(),
      input.itemId ?? null,
      fallbackInt,
      addX100,
      defX100,
      input.isSpecialInk ? 1 : 0
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'silk_ink_types',
    recordId: String(id),
    newValue: { code: input.code, name: input.name }
  })
  return listInkTypes(sqlite).find((x) => x.id === id)!
}

export function listInkDeposits(sqlite: Database.Database): SilkInkDepositDto[] {
  const rows = sqlite
    .prepare(
      `SELECT d.id, d.ink_type_id AS inkTypeId, t.name AS inkName, d.mesh_count AS meshCount,
              d.fabric_type AS fabricType, d.grams_per_cm2_x10000 AS gX10000,
              d.source, d.calibrated_at AS calibratedAt, d.notes, d.is_example AS isExample
       FROM silk_ink_deposits d
       JOIN silk_ink_types t ON t.id = d.ink_type_id
       ORDER BY t.name ASC, d.mesh_count ASC`
    )
    .all() as Array<{
    id: number
    inkTypeId: number
    inkName: string
    meshCount: number
    fabricType: string
    gX10000: number
    source: string
    calibratedAt: string
    notes: string
    isExample: number
  }>

  return rows.map((r) => ({
    id: r.id,
    inkTypeId: r.inkTypeId,
    inkName: r.inkName,
    meshCount: r.meshCount,
    fabricType: r.fabricType,
    gramsPerCm2: r.gX10000 / 10000,
    source: r.source,
    calibratedAt: r.calibratedAt,
    notes: r.notes,
    isExample: Boolean(r.isExample)
  }))
}

export function saveInkDeposit(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    inkTypeId: number
    meshCount: number
    fabricType: string
    gramsPerCm2: number
    source: string
    calibratedAt: string
    notes: string
  }
): SilkInkDepositDto {
  const gX10000 = Math.round(input.gramsPerCm2 * 10000)
  if (input.id) {
    sqlite
      .prepare(
        `UPDATE silk_ink_deposits
         SET ink_type_id = ?, mesh_count = ?, fabric_type = ?, grams_per_cm2_x10000 = ?,
             source = ?, calibrated_at = ?, notes = ?, is_example = 0
         WHERE id = ?`
      )
      .run(
        input.inkTypeId,
        input.meshCount,
        input.fabricType.trim(),
        gX10000,
        input.source.trim(),
        input.calibratedAt,
        input.notes.trim(),
        input.id
      )
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'silk_ink_deposits',
      recordId: String(input.id),
      newValue: { gX10000, source: input.source }
    })
    return listInkDeposits(sqlite).find((x) => x.id === input.id)!
  }

  const info = sqlite
    .prepare(
      `INSERT INTO silk_ink_deposits
       (ink_type_id, mesh_count, fabric_type, grams_per_cm2_x10000, source, calibrated_at, notes, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      input.inkTypeId,
      input.meshCount,
      input.fabricType.trim(),
      gX10000,
      input.source.trim(),
      input.calibratedAt,
      input.notes.trim()
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'silk_ink_deposits',
    recordId: String(id),
    newValue: { gX10000, source: input.source }
  })
  return listInkDeposits(sqlite).find((x) => x.id === id)!
}

export function listPressRates(sqlite: Database.Database): SilkPressRateDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, code, press_type AS pressType, name, color_count AS colorCount,
              pieces_per_hour AS piecesPerHour, setup_minutes_per_screen AS setupMinutesPerScreen,
              machine_cost_per_hour_int AS machineCostPerHourInt, crew_size AS crewSize,
              is_example AS isExample
       FROM silk_press_rates
       ORDER BY press_type ASC, color_count ASC`
    )
    .all() as Array<{
    id: number
    code: string
    pressType: 'manual_carousel' | 'automatic'
    name: string
    colorCount: number
    piecesPerHour: number
    setupMinutesPerScreen: number
    machineCostPerHourInt: number
    crewSize: number
    isExample: number
  }>

  return rows.map((r) => ({ ...r, isExample: Boolean(r.isExample) }))
}

export function savePressRate(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    code: string
    pressType: 'manual_carousel' | 'automatic'
    name: string
    colorCount: number
    piecesPerHour: number
    setupMinutesPerScreen: number
    machineCostPerHour: number
    crewSize: number
  }
): SilkPressRateDto {
  const machInt = toMoneyInt(input.machineCostPerHour)
  if (input.id) {
    sqlite
      .prepare(
        `UPDATE silk_press_rates
         SET code = ?, press_type = ?, name = ?, color_count = ?, pieces_per_hour = ?,
             setup_minutes_per_screen = ?, machine_cost_per_hour_int = ?, crew_size = ?, is_example = 0
         WHERE id = ?`
      )
      .run(
        input.code.trim(),
        input.pressType,
        input.name.trim(),
        input.colorCount,
        input.piecesPerHour,
        input.setupMinutesPerScreen,
        machInt,
        input.crewSize,
        input.id
      )
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'silk_press_rates',
      recordId: String(input.id),
      newValue: { code: input.code, piecesPerHour: input.piecesPerHour }
    })
    return listPressRates(sqlite).find((x) => x.id === input.id)!
  }

  const info = sqlite
    .prepare(
      `INSERT INTO silk_press_rates
       (code, press_type, name, color_count, pieces_per_hour, setup_minutes_per_screen, machine_cost_per_hour_int, crew_size, is_example)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      input.code.trim(),
      input.pressType,
      input.name.trim(),
      input.colorCount,
      input.piecesPerHour,
      input.setupMinutesPerScreen,
      machInt,
      input.crewSize
    )
  const id = Number(info.lastInsertRowid)
  return listPressRates(sqlite).find((x) => x.id === id)!
}

export function nextScreenCode(sqlite: Database.Database): string {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(code, 5) AS INTEGER)), 0) + 1 AS nextSeq
       FROM silk_screens WHERE code LIKE 'SCR-%'`
    )
    .get() as { nextSeq: number }
  return `SCR-${String(row.nextSeq).padStart(4, '0')}`
}

export function listScreens(sqlite: Database.Database): SilkScreenDto[] {
  return sqlite
    .prepare(
      `SELECT id, code, mesh_count AS meshCount, frame_size AS frameSize,
              linked_design AS linkedDesign, use_count AS useCount, max_uses AS maxUses,
              status, location, frame_cost_int AS frameCostInt, mesh_cost_int AS meshCostInt,
              emulsion_cost_int AS emulsionCostInt, film_cost_int AS filmCostInt,
              chemical_cost_int AS chemicalCostInt, prep_minutes AS prepMinutes
       FROM silk_screens
       ORDER BY id DESC`
    )
    .all() as SilkScreenDto[]
}

export function saveScreen(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    meshCount: number
    frameSize: string
    linkedDesign: string
    maxUses: number
    status: 'active' | 'reclaim' | 'retired'
    location: string
    frameCost: number
    meshCost: number
    emulsionCost: number
    filmCost: number
    chemicalCost: number
    prepMinutes: number
  }
): SilkScreenDto {
  const fInt = toMoneyInt(input.frameCost)
  const mInt = toMoneyInt(input.meshCost)
  const eInt = toMoneyInt(input.emulsionCost)
  const fiInt = toMoneyInt(input.filmCost)
  const cInt = toMoneyInt(input.chemicalCost)

  if (input.id) {
    sqlite
      .prepare(
        `UPDATE silk_screens
         SET mesh_count = ?, frame_size = ?, linked_design = ?, max_uses = ?, status = ?,
             location = ?, frame_cost_int = ?, mesh_cost_int = ?, emulsion_cost_int = ?,
             film_cost_int = ?, chemical_cost_int = ?, prep_minutes = ?
         WHERE id = ?`
      )
      .run(
        input.meshCount,
        input.frameSize.trim(),
        input.linkedDesign.trim(),
        input.maxUses,
        input.status,
        input.location.trim(),
        fInt,
        mInt,
        eInt,
        fiInt,
        cInt,
        input.prepMinutes,
        input.id
      )
    return listScreens(sqlite).find((x) => x.id === input.id)!
  }

  const code = nextScreenCode(sqlite)
  const now = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO silk_screens
       (code, mesh_count, frame_size, linked_design, use_count, max_uses, status, location,
        frame_cost_int, mesh_cost_int, emulsion_cost_int, film_cost_int, chemical_cost_int, prep_minutes, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      code,
      input.meshCount,
      input.frameSize.trim(),
      input.linkedDesign.trim(),
      input.maxUses,
      input.status,
      input.location.trim(),
      fInt,
      mInt,
      eInt,
      fiInt,
      cInt,
      input.prepMinutes,
      now
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'silk_screens',
    recordId: String(id),
    newValue: { code }
  })
  return listScreens(sqlite).find((x) => x.id === id)!
}

export function listColorRecipes(sqlite: Database.Database): SilkColorRecipeDto[] {
  const recipes = sqlite
    .prepare(`SELECT id, code, name, notes FROM silk_color_recipes ORDER BY id DESC`)
    .all() as Array<{ id: number; code: string; name: string; notes: string }>

  const itemStmt = sqlite.prepare(
    `SELECT r.ink_type_id AS inkTypeId, t.name AS inkName, r.ratio_pct_x100 AS ratioX100
     FROM silk_color_recipe_items r
     JOIN silk_ink_types t ON t.id = r.ink_type_id
     WHERE r.recipe_id = ?`
  )

  return recipes.map((rec) => {
    const comps = itemStmt.all(rec.id) as Array<{
      inkTypeId: number
      inkName: string
      ratioX100: number
    }>
    return {
      id: rec.id,
      code: rec.code,
      name: rec.name,
      notes: rec.notes,
      derivedCostPerKgInt: deriveRecipeCostPerKgInt(sqlite, rec.id),
      components: comps.map((c) => ({
        inkTypeId: c.inkTypeId,
        inkName: c.inkName,
        ratioPct: c.ratioX100 / 100
      }))
    }
  })
}

export function saveColorRecipe(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    code: string
    name: string
    notes: string
    components: Array<{ inkTypeId: number; ratioPct: number }>
  }
): SilkColorRecipeDto {
  const sum = input.components.reduce((acc, c) => acc + c.ratioPct, 0)
  if (Math.abs(sum - 100) > 0.01) {
    throw new Error('مجموع نسب مكونات الوصفة يجب أن يساوي 100%')
  }

  const tx = sqlite.transaction(() => {
    let recipeId = input.id
    if (recipeId) {
      sqlite
        .prepare(`UPDATE silk_color_recipes SET code = ?, name = ?, notes = ?, is_example = 0 WHERE id = ?`)
        .run(input.code.trim(), input.name.trim(), input.notes.trim(), recipeId)
      sqlite.prepare(`DELETE FROM silk_color_recipe_items WHERE recipe_id = ?`).run(recipeId)
    } else {
      const info = sqlite
        .prepare(
          `INSERT INTO silk_color_recipes (code, name, notes, is_example) VALUES (?, ?, ?, 0)`
        )
        .run(input.code.trim(), input.name.trim(), input.notes.trim())
      recipeId = Number(info.lastInsertRowid)
    }

    const ins = sqlite.prepare(
      `INSERT INTO silk_color_recipe_items (recipe_id, ink_type_id, ratio_pct_x100) VALUES (?, ?, ?)`
    )
    for (const c of input.components) {
      ins.run(recipeId, c.inkTypeId, Math.round(c.ratioPct * 100))
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'UPDATE' : 'CREATE',
      tableName: 'silk_color_recipes',
      recordId: String(recipeId),
      newValue: { code: input.code, name: input.name }
    })

    return recipeId
  })

  const id = tx()
  return listColorRecipes(sqlite).find((r) => r.id === id)!
}
