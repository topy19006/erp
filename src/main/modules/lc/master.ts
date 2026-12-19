import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'

export interface LcMachineDto {
  id: number
  code: string
  machineType: 'co2_laser' | 'cutter_plotter'
  name: string
  workWidthMm: number
  workHeightMm: number
  laserPowerW: number
  tubeLifeHours: number
  tubeCostInt: number
  lensIntervalHours: number
  lensCostInt: number
  bladeCostInt: number
  bladeLifeMeters: number
  electricityKw: number
  electricityTariffInt: number
  purchaseCostInt: number
  lifeHours: number
  airAssistPerHourInt: number
  monthlyMaintInt: number
  monthlyHours: number
  derivedCostPerMinInt: number
  derivedWearPerMinInt: number
  derivedBladeWearPerMeterInt: number
  isExample: boolean
}

export interface LcMaterialDto {
  id: number
  sku: string
  name: string
  category: string
  itemId: number | null
  formatType: 'sheet' | 'roll'
  thicknessMm: number
  widthMm: number
  lengthMm: number
  colorFinish: string
  effectiveUnitCostInt: number
  isExample: boolean
}

export interface LcCompatibilityDto {
  id: number
  materialCategory: string
  machineType: 'co2_laser' | 'cutter_plotter'
  status: 'allowed' | 'allowed_with_warning' | 'forbidden'
  safetyNote: string
  isExample: boolean
}

export interface LcProcessParamDto {
  id: number
  machineId: number
  materialId: number
  operation: 'cut' | 'engrave' | 'plotter_cut'
  speedMmS: number
  powerPct: number
  passes: number
  lineIntervalMm: number
  bladeForce: number
  kerfMm: number
  pierceTimeSec: number
  source: string
  calibratedAt: string
  notes: string
}

export interface LcRemnantDto {
  id: number
  materialId: number
  materialName: string
  widthMm: number
  lengthMm: number
  isIrregular: boolean
  ownerType: 'own' | 'customer'
  ownerCustomerId: number | null
  location: string
  isUsable: boolean
}

export interface LcFinishingRateDto {
  id: number
  stepCode: string
  nameAr: string
  basis: 'per_piece' | 'per_m2'
  minutesPerUnit: number
  consumableCostPerUnitInt: number
}

export function listLcMachines(sqlite: Database.Database): LcMachineDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, code, machine_type AS machineType, name, work_width_mm AS workWidthMm,
              work_height_mm AS workHeightMm, laser_power_w AS laserPowerW,
              tube_life_hours AS tubeLifeHours, COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'tube' AND cm.is_active = 1), tube_cost_int) AS tubeCostInt,
              lens_interval_hours AS lensIntervalHours, COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'lens' AND cm.is_active = 1), lens_cost_int) AS lensCostInt,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'blade' AND cm.is_active = 1), blade_cost_int) AS bladeCostInt, blade_life_meters AS bladeLifeMeters,
              electricity_kw_x100 AS kwX100, COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'electricity' AND cm.is_active = 1), electricity_tariff_int) AS tariffInt,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'purchase' AND cm.is_active = 1), purchase_cost_int) AS purchaseInt, life_hours AS lifeHours,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'air' AND cm.is_active = 1), air_assist_per_hour_int) AS airInt,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_machines' AND l.source_id = lc_machines.id AND l.component = 'maintenance' AND cm.is_active = 1), monthly_maint_int) AS maintInt,
              monthly_hours AS monthlyHours, is_example AS isExample
       FROM lc_machines ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    code: string
    machineType: 'co2_laser' | 'cutter_plotter'
    name: string
    workWidthMm: number
    workHeightMm: number
    laserPowerW: number
    tubeLifeHours: number
    tubeCostInt: number
    lensIntervalHours: number
    lensCostInt: number
    bladeCostInt: number
    bladeLifeMeters: number
    kwX100: number
    tariffInt: number
    purchaseInt: number
    lifeHours: number
    airInt: number
    maintInt: number
    monthlyHours: number
    isExample: number
  }>

  return rows.map((r) => {
    const elecHr = new Decimal(r.kwX100).div(100).times(new Decimal(r.tariffInt).div(MONEY_SCALE))
    const depHr =
      r.lifeHours > 0 ? new Decimal(r.purchaseInt).div(MONEY_SCALE).div(r.lifeHours) : new Decimal(0)
    const maintHr =
      r.monthlyHours > 0
        ? new Decimal(r.maintInt).div(MONEY_SCALE).div(r.monthlyHours)
        : new Decimal(0)
    const airHr = new Decimal(r.airInt).div(MONEY_SCALE)
    const costPerMin = elecHr.plus(depHr).plus(maintHr).plus(airHr).div(60)

    const tubeHr =
      r.tubeLifeHours > 0
        ? new Decimal(r.tubeCostInt).div(MONEY_SCALE).div(r.tubeLifeHours)
        : new Decimal(0)
    const lensHr =
      r.lensIntervalHours > 0
        ? new Decimal(r.lensCostInt).div(MONEY_SCALE).div(r.lensIntervalHours)
        : new Decimal(0)
    const wearPerMin = tubeHr.plus(lensHr).div(60)

    const bladePerM =
      r.bladeLifeMeters > 0
        ? new Decimal(r.bladeCostInt).div(MONEY_SCALE).div(r.bladeLifeMeters)
        : new Decimal(0)

    return {
      id: r.id,
      code: r.code,
      machineType: r.machineType,
      name: r.name,
      workWidthMm: r.workWidthMm,
      workHeightMm: r.workHeightMm,
      laserPowerW: r.laserPowerW,
      tubeLifeHours: r.tubeLifeHours,
      tubeCostInt: r.tubeCostInt,
      lensIntervalHours: r.lensIntervalHours,
      lensCostInt: r.lensCostInt,
      bladeCostInt: r.bladeCostInt,
      bladeLifeMeters: r.bladeLifeMeters,
      electricityKw: r.kwX100 / 100,
      electricityTariffInt: r.tariffInt,
      purchaseCostInt: r.purchaseInt,
      lifeHours: r.lifeHours,
      airAssistPerHourInt: r.airInt,
      monthlyMaintInt: r.maintInt,
      monthlyHours: r.monthlyHours,
      derivedCostPerMinInt: toMoneyInt(costPerMin),
      derivedWearPerMinInt: toMoneyInt(wearPerMin),
      derivedBladeWearPerMeterInt: toMoneyInt(bladePerM),
      isExample: Boolean(r.isExample)
    }
  })
}

export function listLcMaterials(sqlite: Database.Database): LcMaterialDto[] {
  const rows = sqlite
    .prepare(
      `SELECT m.id, m.sku, m.name, m.category, m.item_id AS itemId,
              m.format_type AS formatType, m.thickness_mm_x10 AS thickX10,
              m.width_mm AS widthMm, m.length_mm AS lengthMm,
              m.color_finish AS colorFinish, m.fallback_unit_cost_int AS fallbackInt, (SELECT unit_cost_int FROM v_lc_material_price WHERE material_id = m.id) AS catalogInt,
              i.avg_cost_int AS itemCostInt, m.is_example AS isExample
       FROM lc_materials m
       LEFT JOIN items i ON i.id = m.item_id
       ORDER BY m.id ASC`
    )
    .all() as Array<{
    id: number
    sku: string
    name: string
    category: string
    itemId: number | null
    formatType: 'sheet' | 'roll'
    thickX10: number
    widthMm: number
    lengthMm: number
    colorFinish: string
    fallbackInt: number
    catalogInt: number | null
    itemCostInt: number | null
    isExample: number
  }>

  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    category: r.category,
    itemId: r.itemId,
    formatType: r.formatType,
    thicknessMm: r.thickX10 / 10,
    widthMm: r.widthMm,
    lengthMm: r.lengthMm,
    colorFinish: r.colorFinish,
    effectiveUnitCostInt: r.catalogInt && r.catalogInt > 0 ? r.catalogInt : r.itemCostInt && r.itemCostInt > 0 ? r.itemCostInt : r.fallbackInt,
    isExample: Boolean(r.isExample)
  }))
}

export function listLcCompatibilityRules(sqlite: Database.Database): LcCompatibilityDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, material_category AS materialCategory, machine_type AS machineType,
              status, safety_note AS safetyNote, is_example AS isExample
       FROM lc_compatibility_rules ORDER BY id ASC`
    )
    .all() as Array<Omit<LcCompatibilityDto, 'isExample'> & { isExample: number }>
  return rows.map((r) => ({ ...r, isExample: Boolean(r.isExample) }))
}

export function saveLcCompatibilityRule(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    id?: number
    materialCategory: string
    machineType: 'co2_laser' | 'cutter_plotter'
    status: 'allowed' | 'allowed_with_warning' | 'forbidden'
    safetyNote: string
  }
): LcCompatibilityDto {
  if (input.id) {
    sqlite
      .prepare(
        `UPDATE lc_compatibility_rules
         SET material_category = ?, machine_type = ?, status = ?, safety_note = ?, is_example = 0
         WHERE id = ?`
      )
      .run(input.materialCategory, input.machineType, input.status, input.safetyNote, input.id)
    return listLcCompatibilityRules(sqlite).find((r) => r.id === input.id)!
  }
  const info = sqlite
    .prepare(
      `INSERT INTO lc_compatibility_rules (material_category, machine_type, status, safety_note, is_example)
       VALUES (?, ?, ?, ?, 0)`
    )
    .run(input.materialCategory, input.machineType, input.status, input.safetyNote)
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'lc_compatibility_rules',
    recordId: String(id),
    newValue: input
  })
  return listLcCompatibilityRules(sqlite).find((r) => r.id === id)!
}

export function checkMaterialMachineCompatibility(
  sqlite: Database.Database,
  materialCategory: string,
  machineType: 'co2_laser' | 'cutter_plotter'
): { status: 'allowed' | 'allowed_with_warning' | 'forbidden'; safetyNote: string } {
  const row = sqlite
    .prepare(
      `SELECT status, safety_note AS safetyNote
       FROM lc_compatibility_rules
       WHERE material_category = ? AND machine_type = ?
       LIMIT 1`
    )
    .get(materialCategory, machineType) as
    | { status: 'allowed' | 'allowed_with_warning' | 'forbidden'; safetyNote: string }
    | undefined
  return row ?? { status: 'allowed', safetyNote: '' }
}

export function listLcProcessParams(sqlite: Database.Database): LcProcessParamDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, machine_id AS machineId, material_id AS materialId, operation,
              speed_mm_s AS speedMmS, power_pct AS powerPct, passes,
              line_interval_mm_x100 AS liX100, blade_force AS bladeForce,
              kerf_mm_x100 AS kerfX100, pierce_time_sec_x10 AS ptX10,
              source, calibrated_at AS calibratedAt, notes
       FROM lc_process_params ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    machineId: number
    materialId: number
    operation: 'cut' | 'engrave' | 'plotter_cut'
    speedMmS: number
    powerPct: number
    passes: number
    liX100: number
    bladeForce: number
    kerfX100: number
    ptX10: number
    source: string
    calibratedAt: string
    notes: string
  }>

  return rows.map((r) => ({
    id: r.id,
    machineId: r.machineId,
    materialId: r.materialId,
    operation: r.operation,
    speedMmS: r.speedMmS,
    powerPct: r.powerPct,
    passes: r.passes,
    lineIntervalMm: r.liX100 / 100,
    bladeForce: r.bladeForce,
    kerfMm: r.kerfX100 / 100,
    pierceTimeSec: r.ptX10 / 10,
    source: r.source,
    calibratedAt: r.calibratedAt,
    notes: r.notes
  }))
}

export function listLcRemnants(sqlite: Database.Database): LcRemnantDto[] {
  const rows = sqlite
    .prepare(
      `SELECT r.id, r.material_id AS materialId, m.name AS materialName,
              r.width_mm AS widthMm, r.length_mm AS lengthMm,
              r.is_irregular AS isIrregular, r.owner_type AS ownerType,
              r.owner_customer_id AS ownerCustomerId, r.location, r.is_usable AS isUsable
       FROM lc_remnants r
       JOIN lc_materials m ON m.id = r.material_id
       ORDER BY r.id DESC`
    )
    .all() as Array<
    Omit<LcRemnantDto, 'isIrregular' | 'isUsable'> & { isIrregular: number; isUsable: number }
  >
  return rows.map((r) => ({
    ...r,
    isIrregular: Boolean(r.isIrregular),
    isUsable: Boolean(r.isUsable)
  }))
}

export function addLcRemnant(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    materialId: number
    widthMm: number
    lengthMm: number
    isIrregular: boolean
    ownerType: 'own' | 'customer'
    ownerCustomerId?: number | null
  }
): LcRemnantDto {
  const now = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO lc_remnants
       (material_id, width_mm, length_mm, is_irregular, owner_type, owner_customer_id, location, is_usable, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'LC', 1, ?)`
    )
    .run(
      input.materialId,
      input.widthMm,
      input.lengthMm,
      input.isIrregular ? 1 : 0,
      input.ownerType,
      input.ownerCustomerId ?? null,
      now
    )
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'lc_remnants',
    recordId: String(id),
    newValue: input
  })
  return listLcRemnants(sqlite).find((r) => r.id === id)!
}

export function listLcFinishingRates(sqlite: Database.Database): LcFinishingRateDto[] {
  const rows = sqlite
    .prepare(
      `SELECT id, step_code AS stepCode, name_ar AS nameAr, basis,
              minutes_per_unit_x100 AS minX100,
              COALESCE((SELECT cm.unit_price_int FROM cost_material_links l JOIN cost_materials cm ON cm.id = l.material_id WHERE l.source_table = 'lc_finishing_rates' AND l.source_id = lc_finishing_rates.id AND cm.is_active = 1), consumable_cost_per_unit_int) AS consumableCostPerUnitInt
       FROM lc_finishing_rates ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    stepCode: string
    nameAr: string
    basis: 'per_piece' | 'per_m2'
    minX100: number
    consumableCostPerUnitInt: number
  }>
  return rows.map((r) => ({
    id: r.id,
    stepCode: r.stepCode,
    nameAr: r.nameAr,
    basis: r.basis,
    minutesPerUnit: r.minX100 / 100,
    consumableCostPerUnitInt: r.consumableCostPerUnitInt
  }))
}
