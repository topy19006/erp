import { describe, expect, it } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { deleteDraft, getDraft, listDrafts, pruneExpiredDrafts, saveDraft } from '@main/modules/system/drafts'
import {
  DRAFT_VERSION,
  draftAgeDays,
  isDraftExpired,
  isDraftPayloadEmpty,
  parseDraft,
  serializeDraft
} from '@shared/formDraft'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const users = ctx.sqlite.prepare(`SELECT id FROM users ORDER BY id LIMIT 2`).all() as Array<{ id: number }>
  return { ctx, userId: users[0]!.id, otherUserId: users[1]?.id ?? users[0]!.id + 1 }
}

describe('مسودات الفورم (حل 2)', () => {
  it('بتحفظ المسودة وترجعها زي ما هي', () => {
    const { ctx, userId } = setup()
    const payload = { productName: 'تيشيرت', matrix: { 'M|أسود': '20', 'L|أسود': '30' } }
    const saved = saveDraft(ctx.sqlite, userId, { scope: 'silk.order-create', payload })
    expect(saved.cleared).toBe(false)
    expect(saved.savedAt).not.toBe('')

    const loaded = getDraft(ctx.sqlite, userId, 'silk.order-create')
    expect(loaded?.payload).toEqual(payload)
    expect(loaded?.version).toBe(DRAFT_VERSION)
    ctx.sqlite.close()
  })

  it('كل مستخدم له مسوداته، والحفظ التاني بيستبدل الأول', () => {
    const { ctx, userId, otherUserId } = setup()
    saveDraft(ctx.sqlite, userId, { scope: 'silk.order-create', payload: { productName: 'أول' } })
    saveDraft(ctx.sqlite, userId, { scope: 'silk.order-create', payload: { productName: 'تاني' } })

    const mine = getDraft(ctx.sqlite, userId, 'silk.order-create')
    expect(mine?.payload).toEqual({ productName: 'تاني' })
    expect(getDraft(ctx.sqlite, otherUserId, 'silk.order-create')).toBeNull()
    ctx.sqlite.close()
  })

  it('الفورم الفاضي بيمسح المسودة بدل ما يخزنها فاضية', () => {
    const { ctx, userId } = setup()
    saveDraft(ctx.sqlite, userId, { scope: 'dtf.order-create', payload: { jobName: 'شغل' } })
    const cleared = saveDraft(ctx.sqlite, userId, {
      scope: 'dtf.order-create',
      payload: { jobName: '', notes: '   ', colors: [] }
    })
    expect(cleared.cleared).toBe(true)
    expect(getDraft(ctx.sqlite, userId, 'dtf.order-create')).toBeNull()
    ctx.sqlite.close()
  })

  it('المسودة القديمة بتموت بعد مدة البقاء', () => {
    const { ctx, userId } = setup()
    saveDraft(ctx.sqlite, userId, { scope: 'silk.order-create', payload: { productName: 'قديمة' } })
    // نرجّع وقت المسودة 30 يوم لورا
    ctx.sqlite
      .prepare(`UPDATE form_drafts SET updated_at = ? WHERE user_id = ?`)
      .run(new Date(Date.now() - 30 * 86_400_000).toISOString(), userId)

    expect(getDraft(ctx.sqlite, userId, 'silk.order-create', 14)).toBeNull()
    ctx.sqlite.close()
  })

  it('التقليم بيشيل المسودات القديمة وبيسيب الحديثة', () => {
    const { ctx, userId } = setup()
    saveDraft(ctx.sqlite, userId, { scope: 'silk.order-create', payload: { a: 'قديمة' } })
    saveDraft(ctx.sqlite, userId, { scope: 'dtf.order-create', payload: { b: 'حديثة' } })
    ctx.sqlite
      .prepare(`UPDATE form_drafts SET updated_at = ? WHERE scope = 'silk.order-create'`)
      .run(new Date(Date.now() - 40 * 86_400_000).toISOString())

    const removed = pruneExpiredDrafts(ctx.sqlite, 14)
    expect(removed).toBe(1)
    expect(listDrafts(ctx.sqlite, userId).map((d) => d.scope)).toEqual(['dtf.order-create'])
    ctx.sqlite.close()
  })

  it('المسودة الكبيرة أو النطاق الغلط بيترفضوا', () => {
    const { ctx, userId } = setup()
    expect(() =>
      saveDraft(ctx.sqlite, userId, { scope: 'silk order', payload: { a: 1 } })
    ).toThrow()
    expect(() =>
      saveDraft(ctx.sqlite, userId, {
        scope: 'silk.order-create',
        payload: { note: 'x'.repeat(210_000) }
      })
    ).toThrow('أكبر من المسموح')
    ctx.sqlite.close()
  })

  it('المسح بيشيل المسودة نهائيًا', () => {
    const { ctx, userId } = setup()
    saveDraft(ctx.sqlite, userId, { scope: 'silk.order-create', payload: { a: '1' } })
    deleteDraft(ctx.sqlite, userId, 'silk.order-create')
    expect(getDraft(ctx.sqlite, userId, 'silk.order-create')).toBeNull()
    ctx.sqlite.close()
  })

  it('القواعد النقية: الإصدار، التلف، والعمر', () => {
    const raw = serializeDraft({ productName: 'تيشيرت' }, new Date('2026-12-20T08:00:00.000Z'))
    expect(parseDraft(raw)?.payload).toEqual({ productName: 'تيشيرت' })
    expect(parseDraft(raw, { expectedVersion: 99 })).toBeNull()
    expect(parseDraft('مش JSON')).toBeNull()
    expect(parseDraft(serializeDraft({ productName: '' }))).toBeNull()

    expect(isDraftPayloadEmpty({ a: '', b: null, c: [] })).toBe(true)
    expect(isDraftPayloadEmpty({ a: 'x' })).toBe(false)
    expect(draftAgeDays('2026-12-20T00:00:00.000Z', new Date('2026-12-21T00:00:00.000Z'))).toBe(1)
    expect(isDraftExpired('2026-12-01T00:00:00.000Z', 14, new Date('2026-12-20T00:00:00.000Z'))).toBe(true)
    expect(isDraftExpired('2026-12-19T00:00:00.000Z', 14, new Date('2026-12-20T00:00:00.000Z'))).toBe(false)
  })
})
