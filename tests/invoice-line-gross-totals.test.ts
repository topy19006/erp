import { describe, expect, it } from 'vitest'
import { grossLineTotals } from '@shared/invoiceLineTotals'

const EGP = 10000 // مقياس الفلوس ×10000
const PCT = 10000 // مقياس نسبة الضريبة ×10000

describe('إجمالي السطر في وضع «قبل الخصم والإضافات»', () => {
  it('يحسب السطر البسيط: 120 متر × 85 ج.م وضريبة 14%', () => {
    const r = grossLineTotals({ qtyX1000: 120_000, unitPriceInt: 85 * EGP, discountInt: 0, vatRatePctInt: 14 * PCT })
    expect(r.baseInt).toBe(10_200 * EGP)
    expect(r.vatInt).toBe(1_428 * EGP)
    expect(r.totalInt).toBe(11_628 * EGP)
  })

  it('بيخصم خصم السطر قبل الضريبة', () => {
    const r = grossLineTotals({ qtyX1000: 6_000, unitPriceInt: 450 * EGP, discountInt: 150 * EGP, vatRatePctInt: 14 * PCT })
    expect(r.baseInt).toBe(2_550 * EGP)
    expect(r.vatInt).toBe(357 * EGP)
    expect(r.totalInt).toBe(2_907 * EGP)
  })

  it('سطر بنسبة ضريبة صفر ما بيدفعش ضريبة', () => {
    const r = grossLineTotals({ qtyX1000: 25_000, unitPriceInt: 60 * EGP, discountInt: 0, vatRatePctInt: 0 })
    expect(r.baseInt).toBe(1_500 * EGP)
    expect(r.vatInt).toBe(0)
    expect(r.totalInt).toBe(1_500 * EGP)
  })

  it('النتيجة ما بتتضاعفش بالـ10000 (الغلط اللي كان في الطباعة)', () => {
    const r = grossLineTotals({ qtyX1000: 120_000, unitPriceInt: 85 * EGP, discountInt: 0, vatRatePctInt: 14 * PCT })
    expect(r.vatInt).toBeLessThan(2_000 * EGP)
    expect(r.totalInt).toBeLessThan(12_000 * EGP)
  })
})
