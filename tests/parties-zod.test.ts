import { describe, expect, it } from 'vitest'
import { partiesMasterSaveSchema, partyInsertSchema } from '@main/db/zod'

const valid = {
  partyRole: 'customer' as const,
  partyType: 'company' as const,
  name: '  شركة النصر للنسيج  ',
  phone: '01012379950',
  creditLimitEgp: 25000,
  openingBalanceEgp: 0,
  openingBalanceType: 'debit' as const,
  paymentTermsDays: 30
}

describe('مخطط الطرف المشتق من الجدول', () => {
  it('يقبل مدخلات صحيحة ويشيل المسافات من الاسم', () => {
    const parsed = partiesMasterSaveSchema.parse(valid)
    expect(parsed.name).toBe('شركة النصر للنسيج')
    expect(parsed.creditLimitEgp).toBe(25000)
  })

  it('يرفض الاسم الفاضي', () => {
    expect(() => partiesMasterSaveSchema.parse({ ...valid, name: '   ' })).toThrow()
  })

  it('يرفض دور طرف مش موجود في الجدول', () => {
    expect(() => partiesMasterSaveSchema.parse({ ...valid, partyRole: 'agent' })).toThrow()
  })

  it('يرفض حالة طرف غير معروفة', () => {
    expect(() => partiesMasterSaveSchema.parse({ ...valid, status: 'deleted' })).toThrow()
  })

  it('يرفض نسبة خصم أكبر من ١٠٠', () => {
    expect(() => partiesMasterSaveSchema.parse({ ...valid, defaultDiscountPct: 120 })).toThrow()
  })

  it('يرفض حد ائتمان سالب', () => {
    expect(() => partiesMasterSaveSchema.parse({ ...valid, creditLimitEgp: -1 })).toThrow()
  })

  it('يقبل جهة اتصال بعنوان، ويرفض جهة اتصال بلا اسم', () => {
    const withContact = partiesMasterSaveSchema.parse({
      ...valid,
      contacts: [{ name: 'محمود', phone: '01000000000' }],
      addresses: [{ addressType: 'delivery', addressLine: 'شارع الجيش' }]
    })
    expect(withContact.contacts).toHaveLength(1)
    expect(withContact.addresses?.[0]?.addressType).toBe('delivery')

    expect(() =>
      partiesMasterSaveSchema.parse({ ...valid, contacts: [{ name: '  ' }] })
    ).toThrow()
  })

  it('بيرمي الحقول الغريبة بدل ما تمرّ للخدمة', () => {
    const parsed = partiesMasterSaveSchema.parse({ ...valid, somethingElse: 'x' }) as Record<
      string,
      unknown
    >
    expect(parsed.somethingElse).toBeUndefined()
  })
})

describe('مخطط الإدخال المباشر للجدول', () => {
  it('مش بيطلب الكود ولا الرصيد — بيتولدوا في الخدمة', () => {
    const shape = partyInsertSchema.shape as Record<string, unknown>
    expect(shape.code).toBeUndefined()
    expect(shape.balanceInt).toBeUndefined()
    expect(shape.createdAt).toBeUndefined()
  })

  it('بيطلب الأعمدة الإلزامية اللي جاية من المستخدم', () => {
    const shape = partyInsertSchema.shape as Record<string, unknown>
    expect(shape.name).toBeDefined()
    expect(shape.partyRole).toBeDefined()
  })
})
