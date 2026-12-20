import { describe, expect, it } from 'vitest'
import { computeStatutory, progressiveTaxInt, type StatutorySettings } from '@main/modules/hr/statutory'

const empty: StatutorySettings = {
  employeePct: null,
  employerPct: null,
  wageMinInt: null,
  wageMaxInt: null,
  brackets: []
}

const egp = (v: number) => Math.round(v * 100)

describe('التأمينات وضريبة المرتبات — إعدادات المستخدم', () => {
  it('من غير إعدادات: مفيش أي خصم والصافي زي ما هو', () => {
    const r = computeStatutory(egp(10000), empty)
    expect(r.configured).toBe(false)
    expect(r.employeeInsuranceInt).toBe(0)
    expect(r.employerInsuranceInt).toBe(0)
    expect(r.incomeTaxInt).toBe(0)
  })

  it('التأمين بيتحسب على أجر الاشتراك المحدود بالحد الأدنى والأقصى', () => {
    const r = computeStatutory(egp(30000), {
      ...empty,
      employeePct: 11,
      employerPct: 18.75,
      wageMinInt: egp(2000),
      wageMaxInt: egp(10000)
    })
    expect(r.insuranceBaseInt).toBe(egp(10000))
    expect(r.employeeInsuranceInt).toBe(egp(1100))
    expect(r.employerInsuranceInt).toBe(egp(1875))
  })

  it('الأجر أقل من الحد الأدنى بيتحسب على الحد الأدنى', () => {
    const r = computeStatutory(egp(1500), { ...empty, employeePct: 10, wageMinInt: egp(2000) })
    expect(r.insuranceBaseInt).toBe(egp(2000))
    expect(r.employeeInsuranceInt).toBe(egp(200))
  })

  it('الضريبة تصاعدية على الدخل السنوي والحد الأعلى للشريحة بيتحترم', () => {
    // 60,000 الأولى 0%، وبعدها 10% لحد 100,000، وبعدها 15%
    const brackets = [
      { fromInt: 0, toInt: egp(60000), pct: 0 },
      { fromInt: egp(60000), toInt: egp(100000), pct: 10 },
      { fromInt: egp(100000), toInt: null, pct: 15 }
    ]
    expect(progressiveTaxInt(egp(50000), brackets)).toBe(0)
    expect(progressiveTaxInt(egp(80000), brackets)).toBe(egp(2000))
    expect(progressiveTaxInt(egp(120000), brackets)).toBe(egp(4000 + 3000))
  })

  it('الضريبة الشهرية = السنوي ÷ 12 بعد خصم تأمين العامل', () => {
    const r = computeStatutory(egp(10000), {
      ...empty,
      employeePct: 10,
      brackets: [
        { fromInt: 0, toInt: egp(60000), pct: 0 },
        { fromInt: egp(60000), toInt: null, pct: 10 }
      ]
    })
    // إجمالي 10,000 − تأمين 1,000 = 9,000 × 12 = 108,000 سنوي
    expect(r.employeeInsuranceInt).toBe(egp(1000))
    expect(r.taxableAnnualInt).toBe(egp(108000))
    // (108,000 − 60,000) × 10% = 4,800 سنوي ÷ 12 = 400 شهري
    expect(r.incomeTaxInt).toBe(egp(400))
  })

  it('من غير شرائح: مفيش ضريبة حتى لو التأمين متسجل', () => {
    const r = computeStatutory(egp(5000), { ...empty, employeePct: 11 })
    expect(r.incomeTaxInt).toBe(0)
    expect(r.employeeInsuranceInt).toBe(egp(550))
  })
})
