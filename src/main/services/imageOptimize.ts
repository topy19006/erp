import sharp from 'sharp'

/**
 * تحسين الصور قبل ما تدخل مستند مطبوع أو PDF.
 *
 * السبب: شعار العميل أو صورة التصميم بتيجي من الموبايل بعرض 3000–4000 بكسل
 * وبحجم ميجابايت. لما تتخزن كـdata URL وتتحقن في HTML الطباعة، كل صفحة PDF
 * بتكبر، وكل طباعة بتبطأ، والملف النهائي بيتقل لدرجة إنه يتهنج في الطابعة.
 * التحسين بيصغّر الأبعاد لسقف معقول ويضغط PNG من غير ما يغيّر الشكل المقروء.
 */

/** أقصى بعد للصورة المحفوظة (بكسل). أعلى من كده مفيش فايدة في الطباعة. */
export const LOGO_MAX_EDGE_PX = 1200
/** الحجم اللي بعده نحاول نضغط أكتر. */
export const LOGO_MAX_BYTES = 300 * 1024
/** حد أقصى للمدخل قبل أي معالجة: 6MB من نص base64. */
export const LOGO_MAX_INPUT_CHARS = 6_000_000

const DATA_URL_RE = /^data:image\/([a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i

export interface OptimizedImage {
  /** الـdata URL النهائي اللي يتخزن. */
  dataUrl: string
  /** هل اتغيّر فعلًا؟ (SVG أو صورة صغيرة أصلًا بترجع زي ما هي) */
  changed: boolean
  width: number
  height: number
  bytesBefore: number
  bytesAfter: number
  /** نوع المدخل: svg / png / jpeg / webp / غيرها */
  kind: string
}

function fail(message: string): never {
  throw new Error(message)
}

/**
 * يقرأ data URL ويحسّنه: يصحّح اتجاه EXIF، يصغّر الأبعاد لـ`maxEdge`،
 * ويضغط PNG. لو الناتج مش أصغر من الأصل بيرجع الأصل زي ما هو.
 */
export async function optimizeImageDataUrl(
  dataUrl: string,
  options: { maxEdgePx?: number; maxBytes?: number } = {}
): Promise<OptimizedImage> {
  const raw = typeof dataUrl === 'string' ? dataUrl.trim() : ''
  if (!raw) fail('مفيش صورة للتحسين')
  if (raw.length > LOGO_MAX_INPUT_CHARS) fail('حجم الصورة أكبر من المسموح (6 ميجا)')

  const match = DATA_URL_RE.exec(raw)
  if (!match) fail('الصيغة مش مدعومة: لازم صورة data URL بترميز base64')
  const kind = (match[1] ?? '').toLowerCase()
  const payload = match[2] ?? ''

  // SVG متجهي وأصغر بطبيعته: بنسيبه زي ما هو عشان ميتبكسلش.
  if (kind === 'svg+xml') {
    const bytes = Buffer.byteLength(raw, 'utf8')
    return { dataUrl: raw, changed: false, width: 0, height: 0, bytesBefore: bytes, bytesAfter: bytes, kind: 'svg' }
  }

  const inputBuffer = Buffer.from(payload.replace(/\s+/g, ''), 'base64')
  if (inputBuffer.length === 0) fail('ملف الصورة فاضي')

  const maxEdge = options.maxEdgePx ?? LOGO_MAX_EDGE_PX
  const maxBytes = options.maxBytes ?? LOGO_MAX_BYTES

  let pipeline = sharp(inputBuffer, { failOn: 'error' }).rotate()
  const meta = await pipeline.metadata().catch(() => fail('الصورة تالفة أو مش صورة معروفة'))

  const sourceWidth = meta.width ?? 0
  const sourceHeight = meta.height ?? 0
  if (sourceWidth === 0 || sourceHeight === 0) fail('مقدرتش أقرأ أبعاد الصورة')

  const needsResize = sourceWidth > maxEdge || sourceHeight > maxEdge
  const needsSqueeze = inputBuffer.length > maxBytes

  if (!needsResize && !needsSqueeze) {
    return {
      dataUrl: raw,
      changed: false,
      width: sourceWidth,
      height: sourceHeight,
      bytesBefore: inputBuffer.length,
      bytesAfter: inputBuffer.length,
      kind
    }
  }

  pipeline = sharp(inputBuffer, { failOn: 'error' })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
  const output = await pipeline
    .png({ compressionLevel: 9, palette: true, quality: 90, effort: 7 })
    .toBuffer()

  const finalBuffer = output.length < inputBuffer.length ? output : inputBuffer
  const finalDataUrl =
    finalBuffer === output
      ? `data:image/png;base64,${output.toString('base64')}`
      : raw
  const outMeta = await sharp(finalBuffer).metadata().catch(() => meta)

  return {
    dataUrl: finalDataUrl,
    changed: finalBuffer !== inputBuffer,
    width: outMeta.width ?? sourceWidth,
    height: outMeta.height ?? sourceHeight,
    bytesBefore: inputBuffer.length,
    bytesAfter: finalBuffer.length,
    kind
  }
}
