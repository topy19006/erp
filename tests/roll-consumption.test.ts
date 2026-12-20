import { describe, expect, it } from 'vitest'
import { computeRollConsumption } from '@shared/rollConsumption'

describe('حاسبة استهلاك الرول', () => {
  it('رول ٦٠ سم، رسمة ٢٠×٣٠، عدد ٣٠٠ = ٢ في الصف و١٥٠ صف و٤٥٫٧٥ متر ورول واحد', () => {
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 300
    })
    expect(res.error).toBeNull()
    expect(res.piecesPerRow).toBe(2)
    expect(res.rows).toBe(150)
    // ١٥٠ صف × (٣٠ + ٠٫٥) ÷ ١٠٠
    expect(res.requiredLengthM).toBe(45.75)
    expect(res.rolls).toBe(1)
    expect(res.rotated).toBe(false)
  })

  it('الهالك = ١ − (مساحة القطع ÷ مساحة المستهلك)', () => {
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 300
    })
    // مساحة القطع ٣٠٠ × ٠٫٢ × ٠٫٣ = ١٨ م²، والمستهلك ٠٫٦ × ٤٥٫٧٥ = ٢٧٫٤٥ م²
    expect(res.usedAreaM2).toBe(18)
    expect(res.consumedAreaM2).toBe(27.45)
    expect(res.wastePct).toBe(34.43)
  })

  it('التدوير ٩٠° بيتختار لما بيوفّر متر', () => {
    // رسمة ٥٠×١٠ على رول ٦٠: بدون تدوير ١ في الصف = ١٠٫٥ م،
    // وبعد التدوير ٥ في الصف = ١٠٫١ م — التدوير أوفر.
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 50,
      pieceHeightCm: 10,
      qty: 100
    })
    expect(res.rotated).toBe(true)
    expect(res.piecesPerRow).toBe(5)
    expect(res.rows).toBe(20)
    expect(res.requiredLengthM).toBe(10.1)
    expect(res.lengthWithoutRotationM).toBe(10.5)
  })

  it('رسمة أعرض من الرول → رسالة واضحة مش قسمة على سالب', () => {
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 80,
      pieceHeightCm: 70,
      qty: 10
    })
    expect(res.error).toBe('الرسمة أعرض من الرول')
    expect(res.requiredLengthM).toBe(0)
    expect(res.piecesPerRow).toBe(0)
  })

  it('رسمة أعرض من الرول بس التدوير بينقذها', () => {
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 80,
      pieceHeightCm: 40,
      qty: 10
    })
    expect(res.error).toBeNull()
    expect(res.rotated).toBe(true)
    expect(res.placedWidthCm).toBe(40)
  })

  it('عدد الرولات بيقرّب لأعلى: ٢٥٠ متر على رول ١٠٠ = ٣ رولات', () => {
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 1000
    })
    expect(res.requiredLengthM).toBe(152.5)
    expect(res.rolls).toBe(2)

    const bigger = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 1700
    })
    expect(bigger.requiredLengthM).toBe(259.25)
    expect(bigger.rolls).toBe(3)
  })

  it('تكلفة الفيلم من سعر المتر في شاشة الخامات', () => {
    const res = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 300,
      pricePerMeterEgp: 12.5
    })
    expect(res.materialCostEgp).toBe(571.88) // ٤٥٫٧٥ م × ١٢٫٥
  })

  it('المسافة بين القطع بتغيّر الطول', () => {
    const tight = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 300,
      gapCm: 0
    })
    const wide = computeRollConsumption({
      rollWidthCm: 60,
      pieceWidthCm: 20,
      pieceHeightCm: 30,
      qty: 300,
      gapCm: 2
    })
    expect(tight.requiredLengthM).toBe(30) // بدون مسافة بيدخل ٣ في الصف
    expect(wide.requiredLengthM).toBe(48)
  })
})
