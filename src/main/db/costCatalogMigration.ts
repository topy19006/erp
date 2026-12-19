import type Database from 'better-sqlite3'

/**
 * ترحيل كتالوج الأسعار الموحّد.
 *
 * كل جدول أسعار قديم في الأقسام (أنواع الحبر في السلك سكرين، مستهلكات DTF، خامات القص)
 * بيتربط بخامة في كتالوج `cost_materials` بنفس السعر الحالي بالظبط — من غير أي تغيير في الأرقام.
 * من اللحظة دي الكتالوج هو المرجع لسعر الخامة، والجداول القديمة بتفضل كقيمة احتياطية فقط
 * لو الرابط اتشال أو الخامة اتوقفت.
 */
export function linkCostCatalog(sqlite: Database.Database): void {
  const nowIso = new Date().toISOString()
  const findLink = sqlite.prepare(
    `SELECT material_id AS id FROM cost_material_links WHERE source_table = ? AND source_id = ?`
  )
  const findMaterialByName = sqlite.prepare(
    `SELECT id FROM cost_materials WHERE department = ? AND is_active = 1 AND name_ar = ? LIMIT 1`
  )
  const insMaterial = sqlite.prepare(
    `INSERT INTO cost_materials (department, name_ar, name_en, unit, unit_price_int, supplier, note, is_active, updated_at, created_at)
     VALUES (?, ?, '', ?, ?, '', ?, 1, ?, ?)`
  )
  const insLink = sqlite.prepare(
    `INSERT OR IGNORE INTO cost_material_links (department, source_table, source_id, material_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  )

  const ensure = (
    department: string,
    sourceTable: string,
    sourceId: number,
    name: string,
    unit: string,
    priceInt: number,
    note: string
  ): void => {
    if (findLink.get(sourceTable, sourceId)) return
    const existing = findMaterialByName.get(department, name) as { id: number } | undefined
    const materialId = existing
      ? existing.id
      : Number(
          insMaterial.run(department, name, unit, priceInt, note, nowIso, nowIso).lastInsertRowid
        )
    insLink.run(department, sourceTable, sourceId, materialId, nowIso)
  }

  // أنواع الحبر في السلك سكرين: نربط بالخامة اللي بنفس الاسم لو موجودة، وإلا ننشئها بنفس السعر.
  const inks = sqlite
    .prepare(`SELECT id, name, fallback_price_per_kg_int AS priceInt FROM silk_ink_types`)
    .all() as Array<{ id: number; name: string; priceInt: number }>
  for (const ink of inks) {
    if (findLink.get('silk_ink_types', ink.id)) continue
    const token = ink.name.split(/[\s(]/).filter(Boolean)[0] ?? ink.name
    const existing = sqlite
      .prepare(
        `SELECT id FROM cost_materials WHERE department = 'silk_screen' AND is_active = 1 AND name_ar LIKE ? LIMIT 1`
      )
      .get('%' + token + '%') as { id: number } | undefined
    if (existing) {
      insLink.run('silk_screen', 'silk_ink_types', ink.id, existing.id, nowIso)
    } else {
      ensure('silk_screen', 'silk_ink_types', ink.id, ink.name, 'kg', ink.priceInt, 'مرحّل من جدول أنواع الحبر')
    }
  }

  // مستهلكات DTF: فيلم بالمتر، حبر باللتر، بودرة بالكيلو — السعر محفوظ لكل وحدة.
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
    const perUnit = Math.round(row.priceInt / divisor)
    ensure('dtf', 'dtf_consumables', row.id, row.name, unit, perUnit, 'مرحّل من جدول مستهلكات DTF')
  }

  // خامات القص والنقش: ورقة أو متر حسب نوع التنسيق.
  const lc = sqlite
    .prepare(`SELECT id, name, format_type AS formatType, fallback_unit_cost_int AS priceInt FROM lc_materials`)
    .all() as Array<{ id: number; name: string; formatType: string; priceInt: number }>
  for (const row of lc) {
    const unit = row.formatType === 'roll' ? 'm' : 'sheet'
    ensure('lc', 'lc_materials', row.id, row.name, unit, row.priceInt, 'مرحّل من جدول خامات القص')
  }
}
