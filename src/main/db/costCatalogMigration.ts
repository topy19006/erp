import type Database from 'better-sqlite3'

/**
 * ترحيل كتالوج الأسعار الموحّد.
 *
 * كل جدول أسعار قديم في الأقسام بيتربط بخامة في كتالوج `cost_materials` بنفس السعر الحالي بالظبط —
 * من غير أي تغيير في الأرقام. من اللحظة دي الكتالوج هو المرجع لسعر أي بند بيدخل في تكلفة أمر،
 * والجداول القديمة بتفضل قيمة احتياطية فقط لو الرابط اتشال أو الخامة اتوقفت.
 *
 * البنود: خامات، مكونات تحضير الشبلونة، خامات الخياطة من المخزون، أجور التشغيل،
 * رسوم التشطيب في القص، ومكونات ماكينات القص.
 */

export type CatalogKind = 'material' | 'prep' | 'labor' | 'finishing' | 'machine' | 'overhead'

const DEPARTMENT_LABEL_AR: Record<string, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'DTF',
  lc: 'قص ونقش',
  sewing: 'خياطة'
}

export const LABOR_SETTING_BY_DEPARTMENT: Record<string, string> = {
  silk_screen: 'silk_labor_rate_per_hour_egp',
  dtf: 'dtf_labor_rate_per_hour_egp',
  lc: 'lc_labor_rate_per_hour_egp',
  sewing: 'sewing_labor_rate_per_hour_egp'
}

interface EnsureArgs {
  department: string
  sourceTable: string
  sourceId: number
  component?: string
  kind?: CatalogKind
  name: string
  unit: string
  priceInt: number
  note: string
}

export function linkCostCatalog(sqlite: Database.Database): void {
  const nowIso = new Date().toISOString()
  const findLink = sqlite.prepare(
    `SELECT material_id AS id FROM cost_material_links
     WHERE source_table = ? AND source_id = ? AND component = ?`
  )
  const findMaterialByName = sqlite.prepare(
    `SELECT id FROM cost_materials WHERE department = ? AND is_active = 1 AND name_ar = ? LIMIT 1`
  )
  const insMaterial = sqlite.prepare(
    `INSERT INTO cost_materials (department, name_ar, name_en, unit, unit_price_int, supplier, note, is_active, updated_at, created_at, kind)
     VALUES (?, ?, '', ?, ?, '', ?, 1, ?, ?, ?)`
  )
  const insLink = sqlite.prepare(
    `INSERT OR IGNORE INTO cost_material_links (department, source_table, source_id, material_id, component, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )

  const ensure = (args: EnsureArgs): void => {
    const component = args.component ?? ''
    if (findLink.get(args.sourceTable, args.sourceId, component)) return
    const existing = findMaterialByName.get(args.department, args.name) as { id: number } | undefined
    const materialId = existing
      ? existing.id
      : Number(
          insMaterial.run(
            args.department,
            args.name,
            args.unit,
            args.priceInt,
            args.note,
            nowIso,
            nowIso,
            args.kind ?? 'material'
          ).lastInsertRowid
        )
    insLink.run(args.department, args.sourceTable, args.sourceId, materialId, component, nowIso)
  }

  // ١) أنواع الحبر في السلك سكرين
  const inks = sqlite
    .prepare(`SELECT id, name, fallback_price_per_kg_int AS priceInt FROM silk_ink_types`)
    .all() as Array<{ id: number; name: string; priceInt: number }>
  for (const ink of inks) {
    if (findLink.get('silk_ink_types', ink.id, '')) continue
    const token = ink.name.split(/[\s(]/).filter(Boolean)[0] ?? ink.name
    const existing = sqlite
      .prepare(
        `SELECT id FROM cost_materials WHERE department = 'silk_screen' AND is_active = 1 AND name_ar LIKE ? LIMIT 1`
      )
      .get('%' + token + '%') as { id: number } | undefined
    if (existing) {
      insLink.run('silk_screen', 'silk_ink_types', ink.id, existing.id, '', nowIso)
    } else {
      ensure({
        department: 'silk_screen',
        sourceTable: 'silk_ink_types',
        sourceId: ink.id,
        name: ink.name,
        unit: 'kg',
        priceInt: ink.priceInt,
        note: 'مرحّل من جدول أنواع الحبر'
      })
    }
  }

  // ٢) مكونات تحضير الشبلونة: إطار / شبك / إيمولشن / فيلم / كيماويات لكل شبلونة
  const screens = sqlite
    .prepare(
      `SELECT id, code, frame_cost_int AS frameInt, mesh_cost_int AS meshInt, emulsion_cost_int AS emulInt,
              film_cost_int AS filmInt, chemical_cost_int AS chemInt
       FROM silk_screens`
    )
    .all() as Array<{
    id: number
    code: string
    frameInt: number
    meshInt: number
    emulInt: number
    filmInt: number
    chemInt: number
  }>
  for (const screen of screens) {
    const parts: Array<[string, string, string, number]> = [
      ['frame', `إطار شبلونة ${screen.code}`, 'piece', screen.frameInt],
      ['mesh', `شبك شبلونة ${screen.code}`, 'piece', screen.meshInt],
      ['emulsion', `إيمولشن شبلونة ${screen.code}`, 'piece', screen.emulInt],
      ['film', `فيلم شبلونة ${screen.code}`, 'sheet', screen.filmInt],
      ['chemical', `كيماويات شبلونة ${screen.code}`, 'l', screen.chemInt]
    ]
    for (const [component, name, unit, priceInt] of parts) {
      ensure({
        department: 'silk_screen',
        sourceTable: 'silk_screens',
        sourceId: screen.id,
        component,
        kind: 'prep',
        name,
        unit,
        priceInt,
        note: 'مرحّل من تحضير الشبلونة'
      })
    }
  }

  // ٣) مستهلكات DTF
  const dtf = sqlite
    .prepare(
      `SELECT id, kind, name, unit_volume_ml_or_g AS unitVol, roll_length_m AS rollLen,
              fallback_unit_cost_int AS priceInt
       FROM dtf_consumables`
    )
    .all() as Array<{
    id: number
    kind: string
    name: string
    unitVol: number
    rollLen: number
    priceInt: number
  }>
  for (const row of dtf) {
    const isFilm = row.kind === 'film'
    const unit = isFilm ? 'm' : row.kind === 'powder' ? 'kg' : 'l'
    const divisor = isFilm ? row.rollLen || 1 : row.unitVol || 1
    ensure({
      department: 'dtf',
      sourceTable: 'dtf_consumables',
      sourceId: row.id,
      name: row.name,
      unit,
      priceInt: Math.round(row.priceInt / divisor),
      note: 'مرحّل من جدول مستهلكات DTF'
    })
  }

  // ٤) خامات القص
  const lc = sqlite
    .prepare(`SELECT id, name, format_type AS formatType, fallback_unit_cost_int AS priceInt FROM lc_materials`)
    .all() as Array<{ id: number; name: string; formatType: string; priceInt: number }>
  for (const row of lc) {
    ensure({
      department: 'lc',
      sourceTable: 'lc_materials',
      sourceId: row.id,
      name: row.name,
      unit: row.formatType === 'roll' ? 'm' : 'sheet',
      priceInt: row.priceInt,
      note: 'مرحّل من جدول خامات القص'
    })
  }

  // ٥) رسوم التشطيب في القص (تكلفة المستهلك لكل وحدة)
  const finishing = sqlite
    .prepare(
      `SELECT id, step_code AS code, name_ar AS name, basis, consumable_cost_per_unit_int AS priceInt
       FROM lc_finishing_rates`
    )
    .all() as Array<{ id: number; code: string; name: string; basis: string; priceInt: number }>
  for (const row of finishing) {
    ensure({
      department: 'lc',
      sourceTable: 'lc_finishing_rates',
      sourceId: row.id,
      kind: 'finishing',
      name: `تشطيب: ${row.name}`,
      unit: row.basis === 'per_m2' ? 'm2' : 'piece',
      priceInt: row.priceInt,
      note: 'مرحّل من رسوم التشطيب'
    })
  }

  // ٦) مكونات ماكينات القص (أنبوب / عدسة / سلاح / كهرباء)
  const machines = sqlite
    .prepare(
      `SELECT id, code, tube_cost_int AS tubeInt, lens_cost_int AS lensInt,
              blade_cost_int AS bladeInt, electricity_tariff_int AS tariffInt,
              air_assist_per_hour_int AS airInt, monthly_maint_int AS maintInt,
              purchase_cost_int AS purchaseInt
       FROM lc_machines`
    )
    .all() as Array<{
    id: number
    code: string
    tubeInt: number
    lensInt: number
    bladeInt: number
    tariffInt: number
    airInt: number
    maintInt: number
    purchaseInt: number
  }>
  for (const machine of machines) {
    const parts: Array<[string, string, string, number]> = [
      ['tube', `أنبوب ليزر ${machine.code}`, 'piece', machine.tubeInt],
      ['lens', `عدسة ماكينة ${machine.code}`, 'piece', machine.lensInt],
      ['blade', `سلاح ماكينة ${machine.code}`, 'piece', machine.bladeInt],
      ['electricity', `كهرباء ماكينة ${machine.code}`, 'piece', machine.tariffInt],
      ['air', `هواء ماكينة ${machine.code}`, 'hour', machine.airInt],
      ['maintenance', `صيانة ماكينة ${machine.code}`, 'hour', machine.maintInt],
      ['purchase', `قيمة ماكينة ${machine.code}`, 'piece', machine.purchaseInt]
    ]
    for (const [component, name, unit, priceInt] of parts) {
      ensure({
        department: 'lc',
        sourceTable: 'lc_machines',
        sourceId: machine.id,
        component,
        kind: 'machine',
        name,
        unit,
        priceInt,
        note: 'مرحّل من تكاليف الماكينة'
      })
    }
  }

  // ٧) خامات الخياطة من المخزون بسعر المتوسط الحالي (WAC)
  const sewingItems = sqlite
    .prepare(
      `SELECT id, name, unit, avg_cost_int AS priceInt FROM items
       WHERE deleted_at IS NULL AND avg_cost_int > 0
         AND category IN ('fabric', 'thread', 'accessory', 'packaging')`
    )
    .all() as Array<{ id: number; name: string; unit: string; priceInt: number }>
  for (const item of sewingItems) {
    ensure({
      department: 'sewing',
      sourceTable: 'items',
      sourceId: item.id,
      name: item.name,
      unit: item.unit || 'piece',
      priceInt: item.priceInt,
      note: 'مرحّل من المخزون (متوسط التكلفة)'
    })
  }

  // ٧-ب) أجور الخياطة بالمستوى (أساسي / ماهر / محترف) — السعر لكل ساعة
  const samSetting = (key: string, fallback: number): number => {
    const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined
    const value = row ? Number(row.value) : fallback
    return Number.isFinite(value) && value > 0 ? value : fallback
  }
  const samRates: Array<[string, string, number]> = [
    ['basic', 'أساسي', samSetting('sewing_sam_rate_basic', 1.2)],
    ['skilled', 'ماهر', samSetting('sewing_sam_rate_skilled', 1.8)],
    ['master', 'محترف', samSetting('sewing_sam_rate_master', 2.5)]
  ]
  for (const [code, label, perMinute] of samRates) {
    ensure({
      department: 'sewing',
      sourceTable: 'app_settings',
      sourceId: 0,
      component: `sam_${code}`,
      kind: 'labor',
      name: `أجر ساعة خياطة — ${label}`,
      unit: 'hour',
      priceInt: Math.round(perMinute * 60 * 10000),
      note: `مرحّل من الإعداد sewing_sam_rate_${code}`
    })
  }

  // ٩) تكلفة ساعة ماكينة الضغط في السلك سكرين
  const pressRates = sqlite
    .prepare(
      `SELECT id, name, press_type AS pressType, machine_cost_per_hour_int AS priceInt FROM silk_press_rates`
    )
    .all() as Array<{ id: number; name: string; pressType: string; priceInt: number }>
  for (const rate of pressRates) {
    ensure({
      department: 'silk_screen',
      sourceTable: 'silk_press_rates',
      sourceId: rate.id,
      kind: 'machine',
      name: `تشغيل ماكينة — ${rate.name}`,
      unit: 'hour',
      priceInt: rate.priceInt,
      note: 'مرحّل من معدلات ماكينة الضغط'
    })
  }

  // ١٠) أجر القطعة لعمليات الخياطة
  const sewingOps = sqlite
    .prepare(`SELECT id, code, name, piece_rate_int AS priceInt FROM sewing_operations WHERE deleted_at IS NULL`)
    .all() as Array<{ id: number; code: string; name: string; priceInt: number }>
  for (const op of sewingOps) {
    ensure({
      department: 'sewing',
      sourceTable: 'sewing_operations',
      sourceId: op.id,
      component: 'piece_rate',
      kind: 'labor',
      name: `أجر قطعة — ${op.name}`,
      unit: 'piece',
      priceInt: op.priceInt,
      note: 'مرحّل من عمليات الخياطة'
    })
  }

  // ١١) مصاريف التشغيل الموزعة على القطعة (overhead) للسلك سكرين والخياطة
  const overheadSettings: Array<[string, string, string]> = [
    ['silk_screen', 'overhead_per_piece_egp', 'مصاريف تشغيل — سلك سكرين'],
    ['sewing', 'sewing_overhead_value', 'مصاريف تشغيل — خياطة']
  ]
  for (const [department, settingKey, name] of overheadSettings) {
    const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(settingKey) as
      | { value: string }
      | undefined
    const value = row ? Number(row.value) : 0
    ensure({
      department,
      sourceTable: 'app_settings',
      sourceId: 0,
      component: 'overhead',
      kind: 'overhead',
      name,
      unit: 'piece',
      priceInt: Number.isFinite(value) ? Math.round(value * 10000) : 0,
      note: `مرحّل من الإعداد ${settingKey}`
    })
  }

  // ١٢) تكاليف ماكينات DTF (كهربا / قيمة / رأس الطباعة / صيانة)
  const dtfPrinters = sqlite
    .prepare(
      `SELECT id, code, electricity_tariff_int AS tariffInt, purchase_cost_int AS purchaseInt,
              head_cost_int AS headInt, monthly_maint_int AS maintInt
       FROM dtf_printers`
    )
    .all() as Array<{
    id: number
    code: string
    tariffInt: number
    purchaseInt: number
    headInt: number
    maintInt: number
  }>
  for (const printer of dtfPrinters) {
    const parts: Array<[string, string, string, number]> = [
      ['electricity', `كهرباء ماكينة ${printer.code}`, 'piece', printer.tariffInt],
      ['purchase', `قيمة ماكينة ${printer.code}`, 'piece', printer.purchaseInt],
      ['head', `رأس طباعة ${printer.code}`, 'piece', printer.headInt],
      ['maintenance', `صيانة ماكينة ${printer.code}`, 'hour', printer.maintInt]
    ]
    for (const [component, name, unit, priceInt] of parts) {
      ensure({
        department: 'dtf',
        sourceTable: 'dtf_printers',
        sourceId: printer.id,
        component,
        kind: 'machine',
        name,
        unit,
        priceInt,
        note: 'مرحّل من تكاليف ماكينة DTF'
      })
    }
  }

  // ٨) أجور التشغيل لكل قسم من الإعدادات الحالية
  for (const [department, settingKey] of Object.entries(LABOR_SETTING_BY_DEPARTMENT)) {
    const setting = sqlite
      .prepare(`SELECT value FROM app_settings WHERE key = ?`)
      .get(settingKey) as { value: string } | undefined
    const priceInt = setting ? Math.round(Number(setting.value) * 10000) : 0
    ensure({
      department,
      sourceTable: 'app_settings',
      sourceId: 0,
      component: department,
      kind: 'labor',
      name: `أجر ساعة — ${DEPARTMENT_LABEL_AR[department] ?? department}`,
      unit: 'hour',
      priceInt: Number.isFinite(priceInt) ? priceInt : 0,
      note: `مرحّل من الإعداد ${settingKey}`
    })
  }
}

/** سعر بند من الكتالوج الموحّد (بالقرش) لصف قديم معيّن، أو null لو مفيش ربط. */
export function catalogLinkedPriceInt(
  sqlite: Database.Database,
  sourceTable: string,
  sourceId: number,
  component = ''
): number | null {
  const row = sqlite
    .prepare(
      `SELECT cm.unit_price_int AS priceInt
       FROM cost_material_links l
       JOIN cost_materials cm ON cm.id = l.material_id
       WHERE l.source_table = ? AND l.source_id = ? AND l.component = ? AND cm.is_active = 1`
    )
    .get(sourceTable, sourceId, component) as { priceInt: number } | undefined
  return row ? row.priceInt : null
}

/** سعر بند من الكتالوج لنوع معيّن في قسم (مثل أجر الساعة). */
export function catalogKindPriceInt(
  sqlite: Database.Database,
  department: string,
  kind: CatalogKind,
  nameLike?: string
): number | null {
  const row = sqlite
    .prepare(
      `SELECT unit_price_int AS priceInt FROM cost_materials
       WHERE department = ? AND kind = ? AND is_active = 1
         AND (? IS NULL OR name_ar LIKE ?)
       ORDER BY id LIMIT 1`
    )
    .get(department, kind, nameLike ?? null, nameLike ?? null) as { priceInt: number } | undefined
  return row ? row.priceInt : null
}
