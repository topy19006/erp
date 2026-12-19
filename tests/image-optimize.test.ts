import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { optimizeImageDataUrl, LOGO_MAX_EDGE_PX } from '@main/services/imageOptimize'

async function makePng(width: number, height: number): Promise<string> {
  const buffer = await sharp({
    create: { width, height, channels: 3, background: { r: 12, g: 122, b: 87 } }
  })
    .png()
    .toBuffer()
  return `data:image/png;base64,${buffer.toString('base64')}`
}

describe('تحسين صور الشعارات قبل الطباعة', () => {
  it('يصغّر صورة كبيرة لأقصى بعد مسموح', async () => {
    const big = await makePng(3000, 2000)
    const result = await optimizeImageDataUrl(big)

    expect(result.changed).toBe(true)
    expect(result.width).toBeLessThanOrEqual(LOGO_MAX_EDGE_PX)
    expect(result.height).toBeLessThanOrEqual(LOGO_MAX_EDGE_PX)
    // النسبة محفوظة (3000×2000 = 3:2)
    expect(Math.round((result.width / result.height) * 100)).toBe(150)
  })

  it('حجم الملف بيقل فعلًا', async () => {
    const big = await makePng(2400, 1600)
    const result = await optimizeImageDataUrl(big)
    expect(result.bytesAfter).toBeLessThan(result.bytesBefore)
    expect(result.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('الصورة الصغيرة بتفضل زي ما هي', async () => {
    const small = await makePng(300, 120)
    const result = await optimizeImageDataUrl(small)
    expect(result.changed).toBe(false)
    expect(result.dataUrl).toBe(small)
    expect(result.width).toBe(300)
    expect(result.height).toBe(120)
  })

  it('SVG بيفضل زي ما هو عشان ميتبكسلش', async () => {
    const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')
    const result = await optimizeImageDataUrl(svg)
    expect(result.changed).toBe(false)
    expect(result.kind).toBe('svg')
    expect(result.dataUrl).toBe(svg)
  })

  it('يرفض نص مش صورة برسالة واضحة', async () => {
    await expect(optimizeImageDataUrl('hello')).rejects.toThrow(/data URL/)
    await expect(optimizeImageDataUrl('')).rejects.toThrow(/مفيش صورة/)
  })

  it('يرفض بيانات صورة تالفة', async () => {
    const broken = 'data:image/png;base64,' + Buffer.from('not-an-image').toString('base64')
    await expect(optimizeImageDataUrl(broken)).rejects.toThrow()
  })
})
