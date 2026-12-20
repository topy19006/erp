import { describe, expect, it } from 'vitest'
import { checkDiscountApproval } from '@shared/discountApproval'
import { toMoneyInt } from '@shared/money'

describe('حدود الموافقة على الخصم (حل 30)', () => {
  it('مفيش حدود متحددة ⇒ أي خصم مرفوض', () => {
    const decision = checkDiscountApproval(
      { amountInt: toMoneyInt(100), pctBp: 500 },
      { maxDiscountAmountInt: 0, maxDiscountPctBp: 0 }
    )
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toBe('no_limit_set')
  })

  it('مفيش خصم ⇒ مسموح حتى من غير حدود', () => {
    const decision = checkDiscountApproval(
      { amountInt: 0, pctBp: 0 },
      { maxDiscountAmountInt: 0, maxDiscountPctBp: 0 }
    )
    expect(decision.allowed).toBe(true)
    expect(decision.reason).toBe('ok')
  })

  it('الأقل بين المبلغ والنسبة هو اللي بيوقف', () => {
    const limit = { maxDiscountAmountInt: toMoneyInt(500), maxDiscountPctBp: 1000 } // 500 ج / 10%

    // 400 ج و5% — الاتنين تحت الحد
    expect(
      checkDiscountApproval({ amountInt: toMoneyInt(400), pctBp: 500 }, limit).allowed
    ).toBe(true)

    // 600 ج و5% — المبلغ عدى
    const overAmount = checkDiscountApproval({ amountInt: toMoneyInt(600), pctBp: 500 }, limit)
    expect(overAmount.allowed).toBe(false)
    expect(overAmount.reason).toBe('over_amount')

    // 400 ج و15% — النسبة عدت
    const overPct = checkDiscountApproval({ amountInt: toMoneyInt(400), pctBp: 1500 }, limit)
    expect(overPct.allowed).toBe(false)
    expect(overPct.reason).toBe('over_pct')
  })

  it('حد المبلغ صفر معناه إن الخصم بالمبلغ ممنوع تمامًا', () => {
    const decision = checkDiscountApproval(
      { amountInt: toMoneyInt(1), pctBp: 100 },
      { maxDiscountAmountInt: 0, maxDiscountPctBp: 5000 }
    )
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toBe('over_amount')
  })
})
