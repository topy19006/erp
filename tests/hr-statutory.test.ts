import { describe, expect, it } from 'vitest'
import {
  computeStatutory,
  loadStatutorySettings,
  progressiveTaxInt,
  type StatutorySettings
} from '@main/modules/hr/statutory'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { MONEY_SCALE } from '@shared/money'

const empty: StatutorySettings = {
  employeePct: null,
  employerPct: null,
  wageMinInt: null,
  wageMaxInt: null,
  brackets: []
}

const egp = (v: number) => Math.round(v * MONEY_SCALE)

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

describe('قراءة الإعدادات من قاعدة البيانات', () => {
  function setup(values: Record<string, string>) {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    const ins = ctx.sqlite.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example) VALUES (?, ?, '', NULL, NULL, 1)`
    )
    for (const [k, v] of Object.entries(values)) ins.run(k, v)
    return ctx
  }

  it('الحد الأدنى والأقصى بالجنيه بيتحولوا للمقياس الداخلي', () => {
    const ctx = setup({
      hr_insurance_employee_pct: '11',
      hr_insurance_wage_min_int: '2700',
      hr_insurance_wage_max_int: '16700'
    })
    const s = loadStatutorySettings(ctx.sqlite)
    expect(s.wageMinInt).toBe(egp(2700))
    expect(s.wageMaxInt).toBe(egp(16700))
    expect(s.employeePct).toBe(11)
    const r = computeStatutory(egp(30000), s)
    expect(r.insuranceBaseInt).toBe(egp(16700))
    expect(r.employeeInsuranceInt).toBe(egp(1837))
  })

  it('الشرائح بالجنيه في السنة بتتحول للمقياس الداخلي', () => {
    const ctx = setup({
      hr_tax_brackets_json: JSON.stringify([
        { fromInt: 0, toInt: 60000, pct: 0 },
        { fromInt: 60000, toInt: null, pct: 10 }
      ])
    })
    const s = loadStatutorySettings(ctx.sqlite)
    expect(s.brackets[0]?.toInt).toBe(egp(60000))
    expect(s.brackets[1]?.toInt).toBeNull()
    expect(progressiveTaxInt(egp(80000), s.brackets)).toBe(egp(2000))
  })

  it('قيم فاضية = إعداد غير مكتمل ومفيش خصم', () => {
    const ctx = setup({
      hr_insurance_employee_pct: '',
      hr_insurance_wage_min_int: '',
      hr_tax_brackets_json: ''
    })
    const s = loadStatutorySettings(ctx.sqlite)
    expect(s.employeePct).toBeNull()
    expect(s.wageMinInt).toBeNull()
    expect(s.brackets).toEqual([])
    expect(computeStatutory(egp(10000), s).employeeInsuranceInt).toBe(0)
  })
})
