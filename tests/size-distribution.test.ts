import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SIZE_PRESET,
  applyDistribution,
  pctsFromQtys,
  setRowPct,
  totalPct
} from '@shared/sizeDistribution'

describe('نسبة التوزيع في مصفوفة المقاسات', () => {
  it('التوزيع الافتراضي ٢٠/٣٠/٣٠/٢٠ على ١٠٠ قطعة', () => {
    const rows = applyDistribution(100, DEFAULT_SIZE_PRESET)
    expect(rows.map((r) => r.qty)).toEqual([20, 30, 30, 20])
    expect(totalPct(rows)).toBe(100)
  })

  it('مجموع الكميات بيساوي الإجمالي بالظبط حتى مع كسور', () => {
    const rows = applyDistribution(97, DEFAULT_SIZE_PRESET)
    expect(rows.reduce((s, r) => s + r.qty, 0)).toBe(97)
  })

  it('لو النسب مجموعها مش ١٠٠ بيتوزّع بالتناسب', () => {
    const rows = applyDistribution(60, [
      { size: 'M', pct: 10 },
      { size: 'L', pct: 10 }
    ])
    expect(rows.map((r) => r.qty)).toEqual([30, 30])
  })

  it('تعديل نسبة صف واحد بيعيد حساب الكميات', () => {
    const rows = setRowPct(
      100,
      [
        { size: 'M', pct: 50 },
        { size: 'L', pct: 50 }
      ],
      0,
      80
    )
    // ٨٠ من ١٣٠ نسبة = ٦٢ قطعة، والباقي للمقاس الأخير
    expect(rows[0]!.qty).toBe(62)
    expect(rows[1]!.qty).toBe(38)

    const even = setRowPct(
      100,
      [
        { size: 'M', pct: 50 },
        { size: 'L', pct: 50 }
      ],
      0,
      80
    )
    expect(even.reduce((s, r) => s + r.qty, 0)).toBe(100)
  })

  it('كتابة الكميات بتحسب النسب وبتجمع ١٠٠٪', () => {
    const rows = pctsFromQtys([
      { size: 'M', qty: 30 },
      { size: 'L', qty: 70 }
    ])
    expect(rows.map((r) => r.pct)).toEqual([30, 70])
    expect(totalPct(rows)).toBe(100)
  })

  it('إجمالي صفر مفيش نسب', () => {
    const rows = applyDistribution(0, DEFAULT_SIZE_PRESET)
    expect(rows.every((r) => r.qty === 0)).toBe(true)
  })
})
