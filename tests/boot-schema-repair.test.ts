import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { listProductionOrders } from '@main/modules/production/core'
import { getMachineSchedule } from '@main/modules/scheduling/gantt'

/**
 * إقلاع على قاعدة «قديمة»: العمود اللي اتضاف جوه ترحيل اتنفّذ خلاص مش بيوصل
 * للقواعد الموجودة، فالإقلاع كان بيرمي «no such column: archived_at».
 * الاختبار ده بيمسك الحالة: بيشيل العمود ويشغّل نفس مسار الإقلاع تاني.
 */

function freshDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

function columns(sqlite: ReturnType<typeof freshDb>['sqlite'], table: string): string[] {
  return (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (c) => c.name
  )
}

describe('إصلاح مخطط القاعدة عند الإقلاع', () => {
  it('قاعدة قديمة من غير archived_at بتتصلح لوحدها من غير ما تفتح', () => {
    const { sqlite } = freshDb()
    expect(columns(sqlite, 'production_orders')).toContain('archived_at')

    // نحاكي قاعدة اتعملت قبل ما العمود يتضاف للترحيل 031
    sqlite.exec(`DROP INDEX IF EXISTS idx_production_orders_archived`)
    sqlite.exec(`ALTER TABLE production_orders DROP COLUMN archived_at`)
    expect(columns(sqlite, 'production_orders')).not.toContain('archived_at')

    // نفس اللي بيحصل في كل إقلاع
    ensureSchemaAndIndexes(sqlite)

    expect(columns(sqlite, 'production_orders')).toContain('archived_at')
    // والاستعلامات اللي كانت بتقع بقت شغالة
    expect(() => listProductionOrders(sqlite, 'admin')).not.toThrow()
    expect(() => getMachineSchedule(sqlite, { now: '2026-12-20T09:00:00' })).not.toThrow()
  })

  it('الإقلاع على قاعدة نضيفة بيمشي من غير أي خطأ', () => {
    const { sqlite } = freshDb()
    expect(() => listProductionOrders(sqlite, 'admin')).not.toThrow()
    expect(() => getMachineSchedule(sqlite, { now: '2026-12-20T09:00:00' })).not.toThrow()
  })
})
