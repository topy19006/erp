import { describe, expect, it } from 'vitest'
import { computeWorkCenterRate, minutesCost } from '@shared/workCenterRate'

const base = {
  monthlyDirectLaborEgp: 8000,
  monthlyDepreciationEgp: 1850,
  monthlyMaintenanceEgp: 900,
  monthlyConsumablesEgp: 300,
  monthlySpaceEgp: 5000,
  billableHoursPerMonth: 1040
}

describe('بطاقة معدل مركز العمل', () => {
  it('سعر الساعة = مجموع تكاليف الشهر ÷ الساعات القابلة للبيع', () => {
    // (8000 + 1850 + 900 + 300 + 5000) = 16,050 ÷ 1,040 = 15.4327
    const res = computeWorkCenterRate(base)
    expect(res.totalMonthlyCostEgp).toBe(16050)
    expect(res.hourlyRateEgp).toBe(15.4327)
    expect(res.hourlyRateInt).toBe(154327)
  })

  it('سعر الدقيقة = سعر الساعة ÷ ٦٠', () => {
    const res = computeWorkCenterRate(base)
    expect(res.minuteRateEgp).toBeCloseTo(0.257212, 6)
  })

  it('المعادلة المكتوبة بتطابق الأرقام المدخلة', () => {
    const res = computeWorkCenterRate(base)
    expect(res.formula).toBe('(8000.00 + 1850.00 + 900.00 + 300.00 + 5000.00) ÷ 1040 ساعة')
  })

  it('لو التكاليف زادت، السعر بيزيد بنفس النسبة', () => {
    const before = computeWorkCenterRate(base)
    const after = computeWorkCenterRate({ ...base, monthlyDirectLaborEgp: 16000 })
    // الزيادة 8,000 على 16,050 = +49.84% تقريبًا
    expect(after.hourlyRateEgp).toBeGreaterThan(before.hourlyRateEgp)
    expect(after.totalMonthlyCostEgp).toBe(24050)
    expect(after.hourlyRateEgp).toBe(23.125)
  })

  it('نفس التكلفة على ساعات أقل = سعر ساعة أعلى', () => {
    const full = computeWorkCenterRate(base)
    const less = computeWorkCenterRate({ ...base, billableHoursPerMonth: 520 })
    expect(less.hourlyRateEgp).toBeCloseTo(full.hourlyRateEgp * 2, 4)
  })

  it('تكلفة دقائق على المركز', () => {
    const res = computeWorkCenterRate(base)
    // 33 دقيقة × (15.4327 ÷ 60) = 8.487985
    expect(minutesCost(res.hourlyRateEgp, 33).toDecimalPlaces(6).toNumber()).toBe(8.487985)
  })

  it('يرفض الساعات صفر', () => {
    expect(() => computeWorkCenterRate({ ...base, billableHoursPerMonth: 0 })).toThrow(
      /الساعات القابلة للبيع/
    )
  })

  it('يقبل ساعات أكتر من شهر واحد لما المركز فيه أكتر من ماكينة', () => {
    // 5 ماكينات × 208 ساعة = 1,040 ساعة
    const res = computeWorkCenterRate(base)
    expect(res.billableHoursPerMonth).toBe(1040)
    expect(res.hourlyRateEgp).toBe(15.4327)
  })

  it('يرفض ساعات مستحيلة (أكبر من 10 ماكينات شغالة 24 ساعة)', () => {
    expect(() => computeWorkCenterRate({ ...base, billableHoursPerMonth: 9000 })).toThrow(/7440/)
  })

  it('يرفض تكلفة سالبة', () => {
    expect(() => computeWorkCenterRate({ ...base, monthlySpaceEgp: -1 })).toThrow(/بالسالب/)
  })

  it('يرفض مركز كله أصفار بدل ما يطلع سعر صفر', () => {
    expect(() =>
      computeWorkCenterRate({
        monthlyDirectLaborEgp: 0,
        monthlyDepreciationEgp: 0,
        monthlyMaintenanceEgp: 0,
        monthlyConsumablesEgp: 0,
        monthlySpaceEgp: 0,
        billableHoursPerMonth: 200
      })
    ).toThrow(/تكلفة واحدة/)
  })

  it('يرفض قيمة مش رقم', () => {
    expect(() =>
      computeWorkCenterRate({ ...base, monthlyDirectLaborEgp: Number.NaN })
    ).toThrow(/رقم صحيح/)
  })
})

describe('توحيد فترة التكاليف', () => {
  const monthly = {
    monthlyDirectLaborEgp: 8000,
    monthlyDepreciationEgp: 1850,
    monthlyMaintenanceEgp: 900,
    monthlyConsumablesEgp: 300,
    monthlySpaceEgp: 5000,
    billableHoursPerMonth: 1040
  }

  it('نفس أرقام الشهر مكتوبة كسنوي بتتقسم على ١٢ قبل القسمة على الساعات', () => {
    const asMonthly = computeWorkCenterRate({ ...monthly, costPeriod: 'monthly' })
    const asAnnual = computeWorkCenterRate({
      monthlyDirectLaborEgp: 8000 * 12,
      monthlyDepreciationEgp: 1850 * 12,
      monthlyMaintenanceEgp: 900 * 12,
      monthlyConsumablesEgp: 300 * 12,
      monthlySpaceEgp: 5000 * 12,
      billableHoursPerMonth: 1040,
      costPeriod: 'annual'
    })
    expect(asAnnual.totalCostEgp).toBe(16050 * 12)
    expect(asAnnual.totalMonthlyCostEgp).toBe(16050)
    expect(asAnnual.hourlyRateEgp).toBe(asMonthly.hourlyRateEgp)
  })

  it('الفترة مكتوبة في المعادلة عشان الرقم يبقى قابل للمراجعة', () => {
    const annual = computeWorkCenterRate({ ...monthly, costPeriod: 'annual' })
    expect(annual.formula).toContain('÷ 12 شهر')
    expect(annual.costPeriod).toBe('annual')
  })

  it('الافتراضي شهري', () => {
    const res = computeWorkCenterRate(monthly)
    expect(res.costPeriod).toBe('monthly')
    expect(res.totalMonthlyCostEgp).toBe(16050)
  })
})
