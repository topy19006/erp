import type Database from 'better-sqlite3'
import type { AppSettingDto } from '@shared/contracts'
import { writeAuditLog } from '@main/services/audit'
import { resetCostLayersToBookValue } from '@main/modules/inventory/costLayers'

export function listSettings(sqlite: Database.Database): AppSettingDto[] {
  const rows = sqlite
    .prepare(
      `SELECT key, value, unit, min, max, is_example AS isExample
       FROM app_settings
       ORDER BY key ASC`
    )
    .all() as Array<{
    key: string
    value: string
    unit: string
    min: string | null
    max: string | null
    isExample: number
  }>

  return rows.map((r) => ({
    ...r,
    isExample: Boolean(r.isExample)
  }))
}

export function updateSetting(
  sqlite: Database.Database,
  actorUserId: number,
  key: string,
  value: string
): AppSettingDto {
  const existing = sqlite
    .prepare(`SELECT key, value, unit, min, max, is_example AS isExample FROM app_settings WHERE key = ?`)
    .get(key) as
    | {
        key: string
        value: string
        unit: string
        min: string | null
        max: string | null
        isExample: number
      }
    | undefined

  if (!existing) {
    throw new Error(`الإعداد غير موجود: ${key}`)
  }

  if (existing.min !== null || existing.max !== null) {
    const num = Number(value)
    if (!Number.isFinite(num)) {
      throw new Error(`القيمة يجب أن تكون رقماً صحيحاً للإعداد ${key}`)
    }
    if (existing.min !== null && num < Number(existing.min)) {
      throw new Error(`القيمة أقل من الحد الأدنى المسموح (${existing.min})`)
    }
    if (existing.max !== null && num > Number(existing.max)) {
      throw new Error(`القيمة تتجاوز الحد الأقصى المسموح (${existing.max})`)
    }
  }

  if (key === 'cogs_mode') {
    const allowed = ['estimated', 'actual', 'hybrid']
    if (!allowed.includes(value.trim().toLowerCase())) {
      throw new Error('وضع تكلفة البضاعة لازم يكون: estimated أو actual أو hybrid')
    }
  }
  if (key === 'inventory_cost_method') {
    const allowed = ['weighted_avg', 'fifo']
    if (!allowed.includes(value.trim().toLowerCase())) {
      throw new Error('طريقة تقييم المخزون لازم تكون weighted_avg (متوسط مرجح) أو fifo')
    }
    // التحويل لـFIFO بيبدأ من قيمة الدفاتر الحالية: طبقة افتتاحية لكل صنف بسعر
    // المتوسط المرجح. القيود المرحّلة قبل التحويل ما تتلمسش خالص.
    if (value.trim().toLowerCase() === 'fifo') {
      resetCostLayersToBookValue(sqlite)
    }
  }
  if (key === 'payroll_absence_basis') {
    const allowed = ['26', '30', 'month', 'work']
    if (!allowed.includes(value.trim().toLowerCase())) {
      throw new Error('أساس خصم الغياب لازم يكون واحد من: 26 أو 30 أو month (أيام الشهر) أو work (أيام العمل)')
    }
  }

  sqlite
    .prepare(`UPDATE app_settings SET value = ?, is_example = 0 WHERE key = ?`)
    .run(
      key === 'payroll_absence_basis' || key === 'cogs_mode' || key === 'inventory_cost_method'
        ? value.trim().toLowerCase()
        : value,
      key
    )

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE_SETTING',
    tableName: 'app_settings',
    recordId: key,
    oldValue: { value: existing.value },
    newValue: { value }
  })

  return {
    key: existing.key,
    value,
    unit: existing.unit,
    min: existing.min,
    max: existing.max,
    isExample: false
  }
}

export function markAllSettingsReviewed(
  sqlite: Database.Database,
  actorUserId: number
): { updatedCount: number } {
  const res = sqlite.prepare(`UPDATE app_settings SET is_example = 0 WHERE is_example = 1`).run()
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'MARK_SETTINGS_REVIEWED',
    tableName: 'app_settings',
    recordId: 'all',
    newValue: { updatedCount: res.changes }
  })
  return { updatedCount: res.changes }
}
