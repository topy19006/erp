import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'

describe('ترتيب الترحيلات على قاعدة جديدة', () => {
  it('كل الترحيلات بتعدي بالترتيب من غير رقم مكرر وقاعدة جديدة بتطلع كاملة', () => {
    const ids = STARTUP_MIGRATIONS.map((m) => m.id)
    const nums = ids.map((id) => Number(id.slice(0, 3)))
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(nums).size).toBe(nums.length)
    const sorted = [...nums].sort((a, b) => a - b)
    expect(nums).toEqual(sorted)

    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    const applied: string[] = []
    const tx = ctx.sqlite.transaction(() => {
      for (const m of STARTUP_MIGRATIONS) {
        if (m.sql) ctx.sqlite.exec(m.sql)
        if (m.apply) m.apply(ctx.sqlite)
        applied.push(m.id)
      }
    })
    tx()
    expect(applied).toEqual(ids)
    const tables = (
      ctx.sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>
    ).map((t) => t.name)
    for (const t of ['silk_quality_issues', 'silk_machine_maintenance', 'silk_quotations', 'integrity_checks', 'form_drafts']) {
      expect(tables).toContain(t)
    }
    console.log('migrations:', ids.length, ids.join(','))
    ctx.sqlite.close()
  })
})
