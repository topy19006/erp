import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import {
  assertQuoteConvertible,
  defaultValidUntil,
  getQuotePolicy,
  isExpired,
  listQuotesForFollowUp
} from '@main/modules/costing/quoteValidity'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const tx = ctx.sqlite.transaction(() => {
    for (const m of STARTUP_MIGRATIONS) {
      if (m.sql) ctx.sqlite.exec(m.sql)
      if (m.apply) m.apply(ctx.sqlite)
    }
  })
  tx()
  return ctx
}

describe('صالحية العرض (حل 10)', () => {
  it('الصالحية ومدة المتابعة من الإعدادات، والافتراضي ١٤ و٣', () => {
    const ctx = setup()
    const policy = getQuotePolicy(ctx.sqlite)
    expect(policy.validityDays).toBe(14)
    expect(policy.followUpDays).toBe(3)
    // عرض بتاريخ ١ ديسمبر صالح لحد ١٥ ديسمبر
    expect(defaultValidUntil(ctx.sqlite, '2026-12-01')).toBe('2026-12-15')
    ctx.sqlite.close()
  })

  it('تغيير الإعداد بيغيّر الصالحية من غير أي كود', () => {
    const ctx = setup()
    ctx.sqlite.prepare(`UPDATE app_settings SET value = '30' WHERE key = 'pricing_quote_validity_days'`).run()
    expect(defaultValidUntil(ctx.sqlite, '2026-12-01')).toBe('2026-12-31')
    ctx.sqlite.close()
  })

  it('العرض المنتهي بيرفض التحويل برسالة فيها رقم العرض وتاريخه', () => {
    const ctx = setup()
    expect(isExpired('2026-11-30', '2026-12-19')).toBe(true)
    expect(isExpired('2026-12-30', '2026-12-19')).toBe(false)
    expect(() =>
      assertQuoteConvertible(ctx.sqlite, { validUntil: '2026-11-30', quoteNumber: 'LCQ-2026-0007' }, '2026-12-19')
    ).toThrow(/LCQ-2026-0007/)
    // العرض الساري بيعدي
    expect(() =>
      assertQuoteConvertible(ctx.sqlite, { validUntil: '2026-12-30', quoteNumber: 'LCQ-2026-0008' }, '2026-12-19')
    ).not.toThrow()
    ctx.sqlite.close()
  })

  it('قائمة المتابعة بتطلع العروض المفتوحة اللي فات ميعادها بس', () => {
    const ctx = setup()
    const customer = ctx.sqlite.prepare(`SELECT id FROM parties LIMIT 1`).get() as { id: number } | undefined
    if (!customer) {
      ctx.sqlite
        .prepare(`INSERT INTO parties (party_role, code, name, created_at) VALUES ('customer','P-Q1','عميل عرض', ?)`)
        .run(new Date().toISOString())
    }
    const party = ctx.sqlite.prepare(`SELECT id FROM parties ORDER BY id DESC LIMIT 1`).get() as { id: number }

    const ins = ctx.sqlite.prepare(
      `INSERT INTO lc_quotations (quote_number, customer_id, status, subtotal_int, vat_amount_int, total_int, valid_until, notes, created_by, created_at)
       VALUES (?, ?, 'draft', ?, 0, ?, ?, '', 1, ?)`
    )
    // عرض قديم منتهي (١ ديسمبر)
    ins.run('LCQ-T-0001', party.id, 1000000, 1000000, '2026-12-15', '2026-12-01T10:00:00.000Z')
    // عرض جديد لسه في وقته (النهاردة ١٩)
    ins.run('LCQ-T-0002', party.id, 2000000, 2000000, '2027-01-02', '2026-12-19T09:00:00.000Z')

    const rows = listQuotesForFollowUp(ctx.sqlite, '2026-12-19')
    const numbers = rows.map((r) => r.quoteNumber)
    expect(numbers).toContain('LCQ-T-0001')
    expect(numbers).not.toContain('LCQ-T-0002')
    const old = rows.find((r) => r.quoteNumber === 'LCQ-T-0001')!
    expect(old.expired).toBe(true)
    expect(old.totalEgp).toBeCloseTo(100, 4)
    // ميعاد المتابعة = تاريخ العرض + ٣ أيام
    expect(old.followUpDue).toBe('2026-12-04')
    ctx.sqlite.close()
  })
})
