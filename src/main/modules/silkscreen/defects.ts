import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { writeAuditLog } from '@main/services/audit'

/**
 * أسباب عيوب السلك سكرين (حل 16): قائمة ثابتة بدل نص حر.
 *
 * المشكلة: الخياطة عندها جدول أسباب جاهز، والسلك كان بيتكتب فيه نص حر — كل
 * عامل بيكتب السبب بطريقته («ترحيل»، «ترحيل حبر»، «الحبر بيترحل») فالتقارير
 * ما تجمعش الأسباب، وما تعرفش العيب اللي بيتكرر ده سببه إيه.
 *
 * الحل: جدول أسباب بكود واسم، بيتدار من شاشة أرض الورشة، وتسجيل الإنتاج
 * بيختار منه. النص الحر لسه بيتخزن (اسم السبب وقت التسجيل) عشان التقارير
 * القديمة ما تتأثرش، والبصمة الحقيقية بقت `defect_reason_id`.
 */

export interface SilkDefectReasonDto {
  id: number
  code: string
  nameAr: string
  isActive: boolean
}

export interface SaveSilkDefectReasonInput {
  id?: number | null
  code: string
  nameAr: string
  isActive?: boolean
}

export interface SilkDefectBreakdownRow {
  reasonId: number | null
  code: string
  nameAr: string
  defectQty: number
  /** نسبة السبب من إجمالي العيوب ×10000. */
  sharePctInt: number
}

const CODE_RE = /^[A-Z0-9-]{2,12}$/

export function listSilkDefectReasons(
  sqlite: Database.Database,
  options: { activeOnly?: boolean } = {}
): SilkDefectReasonDto[] {
  const where = options.activeOnly ? 'WHERE is_active = 1' : ''
  const rows = sqlite
    .prepare(
      `SELECT id, code, name_ar AS nameAr, is_active AS isActive
       FROM silk_defect_reasons ${where} ORDER BY code ASC`
    )
    .all() as Array<{ id: number; code: string; nameAr: string; isActive: number }>
  return rows.map((row) => ({ ...row, isActive: row.isActive === 1 }))
}

export function saveSilkDefectReason(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: SaveSilkDefectReasonInput
): SilkDefectReasonDto {
  if (role !== 'admin' && role !== 'manager') {
    throw new Error('تعديل أسباب العيوب متاح للمدير أو مدير النظام فقط')
  }
  const code = String(input.code ?? '').trim().toUpperCase()
  const nameAr = String(input.nameAr ?? '').trim()
  if (!CODE_RE.test(code)) {
    throw new Error('كود السبب لازم يكون حروف إنجليزي وأرقام وشَرطة (٢–١٢ حرف)')
  }
  if (nameAr.length < 2 || nameAr.length > 120) {
    throw new Error('اسم السبب لازم يكون من ٢ لـ١٢٠ حرف')
  }
  const isActive = input.isActive === false ? 0 : 1

  if (input.id) {
    const exists = sqlite.prepare(`SELECT id FROM silk_defect_reasons WHERE id = ?`).get(input.id)
    if (!exists) throw new Error('سبب العيب غير موجود')
    const duplicate = sqlite
      .prepare(`SELECT id FROM silk_defect_reasons WHERE code = ? AND id <> ?`)
      .get(code, input.id)
    if (duplicate) throw new Error('الكود ده مستخدم في سبب تاني')
    sqlite
      .prepare(`UPDATE silk_defect_reasons SET code = ?, name_ar = ?, is_active = ? WHERE id = ?`)
      .run(code, nameAr, isActive, input.id)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'UPDATE',
      tableName: 'silk_defect_reasons',
      recordId: String(input.id),
      newValue: { code, nameAr, isActive }
    })
    return { id: input.id, code, nameAr, isActive: isActive === 1 }
  }

  const duplicate = sqlite.prepare(`SELECT id FROM silk_defect_reasons WHERE code = ?`).get(code)
  if (duplicate) throw new Error('الكود ده مستخدم في سبب تاني')
  const info = sqlite
    .prepare(`INSERT INTO silk_defect_reasons (code, name_ar, is_active) VALUES (?, ?, ?)`)
    .run(code, nameAr, isActive)
  const id = Number(info.lastInsertRowid)
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'CREATE',
    tableName: 'silk_defect_reasons',
    recordId: String(id),
    newValue: { code, nameAr, isActive }
  })
  return { id, code, nameAr, isActive: isActive === 1 }
}

/**
 * السبب اللي بيتسجل في سطر الإنتاج. بيرفض السبب الموقوف والسبب اللي مش موجود،
 * عشان ما يتسجلش عيب على سبب اتشال من القائمة.
 */
export function resolveSilkDefectReason(
  sqlite: Database.Database,
  reasonId: number
): SilkDefectReasonDto {
  const row = sqlite
    .prepare(
      `SELECT id, code, name_ar AS nameAr, is_active AS isActive
       FROM silk_defect_reasons WHERE id = ?`
    )
    .get(reasonId) as { id: number; code: string; nameAr: string; isActive: number } | undefined
  if (!row) throw new Error('سبب العيب غير موجود في القائمة')
  if (row.isActive !== 1) throw new Error('سبب العيب ده موقوف — اختار سبب تاني من القائمة')
  return { ...row, isActive: true }
}

/** توزيع العيوب على الأسباب — للأمر الواحد أو لكل الأوامر. */
export function getSilkDefectBreakdown(
  sqlite: Database.Database,
  orderId?: number
): SilkDefectBreakdownRow[] {
  const rows = sqlite
    .prepare(
      `SELECT sl.defect_reason_id AS reasonId,
              COALESCE(r.code, '') AS code,
              COALESCE(r.name_ar, sl.defect_reason) AS nameAr,
              SUM(sl.defect_qty) AS defectQty
       FROM silk_stage_logs sl
       LEFT JOIN silk_defect_reasons r ON r.id = sl.defect_reason_id
       WHERE sl.defect_qty > 0 ${orderId ? 'AND sl.production_order_id = ?' : ''}
       GROUP BY sl.defect_reason_id, COALESCE(r.code, ''), COALESCE(r.name_ar, sl.defect_reason)
       ORDER BY defectQty DESC`
    )
    .all(...(orderId ? [orderId] : [])) as Array<{
    reasonId: number | null
    code: string
    nameAr: string
    defectQty: number
  }>

  const total = rows.reduce((sum, row) => sum + row.defectQty, 0)
  return rows.map((row) => ({
    reasonId: row.reasonId,
    code: row.code,
    nameAr: row.nameAr || 'بدون سبب مسجل',
    defectQty: row.defectQty,
    sharePctInt: total > 0 ? Math.round((row.defectQty / total) * 10000) : 0
  }))
}
