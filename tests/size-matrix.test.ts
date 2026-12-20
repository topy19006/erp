import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SIZES,
  gridToMatrix,
  matrixTotals,
  normalizeQty
} from '@shared/sizeMatrix'

describe('مصفوفة المقاسات (حل 13)', () => {
  it('بيجمع إجمالي كل مقاس وكل لون والإجمالي العام', () => {
    const totals = matrixTotals([
      { size: 'S', color: 'أسود', qty: 10 },
      { size: 'M', color: 'أسود', qty: 20 },
      { size: 'L', color: 'أسود', qty: 30 },
      { size: 'XL', color: 'أسود', qty: 0 },
      { size: 'S', color: 'أبيض', qty: 5 },
      { size: 'M', color: 'أبيض', qty: 7 }
    ])

    expect(totals.bySize.S).toBe(15)
    expect(totals.bySize.M).toBe(27)
    expect(totals.bySize.L).toBe(30)
    expect(totals.bySize.XL).toBeUndefined()
    expect(totals.byColor['أسود']).toBe(60)
    expect(totals.byColor['أبيض']).toBe(12)
    expect(totals.total).toBe(72)
  })

  it('الخلايا الفاضية أو الغلط بتتحسب صفر ومش بتدخل المصفوفة', () => {
    expect(normalizeQty('')).toBe(0)
    expect(normalizeQty('0')).toBe(0)
    expect(normalizeQty('-5')).toBe(0)
    expect(normalizeQty('abc')).toBe(0)
    expect(normalizeQty('12')).toBe(12)
    expect(normalizeQty('3.6')).toBe(4)

    const matrix = gridToMatrix(
      [
        { size: 'L', color: 'أسود', qty: 30 },
        { size: 'S', color: 'أسود', qty: 0 },
        { size: 'M', color: 'أسود', qty: 20 }
      ],
      { sizes: DEFAULT_SIZES, colors: ['أسود'] }
    )

    expect(matrix).toEqual([
      { size: 'M', color: 'أسود', qty: 20 },
      { size: 'L', color: 'أسود', qty: 30 }
    ])
  })

  it('إجمالي الأمر = مجموع الخلايا، ومجموع المقاسات = مجموع الألوان', () => {
    const cells = [
      { size: 'S', color: 'أسود', qty: 12 },
      { size: 'M', color: 'أبيض', qty: 24 },
      { size: 'L', color: 'أحمر', qty: 36 }
    ]
    const totals = matrixTotals(cells)
    const sumSizes = Object.values(totals.bySize).reduce((a, b) => a + b, 0)
    const sumColors = Object.values(totals.byColor).reduce((a, b) => a + b, 0)

    expect(totals.total).toBe(72)
    expect(sumSizes).toBe(72)
    expect(sumColors).toBe(72)
  })
})
