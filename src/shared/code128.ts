/**
 * مولّد باركود Code 128-B (حل 20) — من غير مكتبة رسومات.
 *
 * ليه مكتوب هنا: كارت الأمر بيتطبع PDF من العملية الرئيسية، ومكتبة jsbarcode
 * بترسم على SVG/Canvas في المتصفح بس. عشان الكارت يتطبع بنفس الباركود اللي
 * الشاشة بتعرضه، الترميز نفسه لازم يبقى دالة نقية مشتركة — والجدول تحت هو
 * جدول Code 128 القياسي (نفس جدول jsbarcode اللي البرنامج بيستخدمه في المخزون).
 *
 * الاختبار بيقارن الناتج بترميز jsbarcode نفسه، فأي غلطة في الجدول بتظهر فورًا.
 */

/** أنماط الأعمدة: ١٠٦ رمز + رمز الإيقاف، كل رمز ١١ موديول (الإيقاف ١٣). */
export const CODE128_BARS: readonly string[] = [
  '11011001100', '11001101100', '11001100110', '10010011000', '10010001100', '10001001100',
  '10011001000', '10011000100', '10001100100', '11001001000', '11001000100', '11000100100',
  '10110011100', '10011011100', '10011001110', '10111001100', '10011101100', '10011100110',
  '11001110010', '11001011100', '11001001110', '11011100100', '11001110100', '11101101110',
  '11101001100', '11100101100', '11100100110', '11101100100', '11100110100', '11100110010',
  '11011011000', '11011000110', '11000110110', '10100011000', '10001011000', '10001000110',
  '10110001000', '10001101000', '10001100010', '11010001000', '11000101000', '11000100010',
  '10110111000', '10110001110', '10001101110', '10111011000', '10111000110', '10001110110',
  '11101110110', '11010001110', '11000101110', '11011101000', '11011100010', '11011101110',
  '11101011000', '11101000110', '11100010110', '11101101000', '11101100010', '11100011010',
  '11101111010', '11001000010', '11110001010', '10100110000', '10100001100', '10010110000',
  '10010000110', '10000101100', '10000100110', '10110010000', '10110000100', '10011010000',
  '10011000010', '10000110100', '10000110010', '11000010010', '11001010000', '11110111010',
  '11000010100', '10001111010', '10100111100', '10010111100', '10010011110', '10111100100',
  '10011110100', '10011110010', '11110100100', '11110010100', '11110010010', '11011011110',
  '11011110110', '11110110110', '10101111000', '10100011110', '10001011110', '10111101000',
  '10111100010', '11110101000', '11110100010', '10111011110', '10111101110', '11101011110',
  '11110101110', '11010000100', '11010010000', '11010011100', '1100011101011'
]

const START_B = 104
const STOP = 106
const MODULO = 103
/** أطول نص بنرمزه — باركود طويل أوي بيتقرأ غلط على طابعة الورشة. */
export const CODE128_MAX_LENGTH = 40

/** النص صالح للترميز في مجموعة B (حروف إنجليزي وأرقام ورموز الطباعة)؟ */
export function isCode128BEncodable(text: string): boolean {
  if (!text) return false
  if (text.length > CODE128_MAX_LENGTH) return false
  return /^[\x20-\x7E]+$/.test(text)
}

/**
 * ترميز Code 128-B: رمز البداية + قيمة كل حرف + خانة التحقق + الإيقاف.
 * الناتج سلسلة موديولات «1» (عمود أسود) و«0» (مسافة).
 */
export function encodeCode128B(text: string): string {
  const value = String(text ?? '')
  if (!isCode128BEncodable(value)) {
    throw new Error('النص مش قابل للترميز في Code 128-B (حروف إنجليزي وأرقام بس، بحد أقصى ٤٠ حرف)')
  }
  const codes: number[] = [START_B]
  for (const char of value) codes.push(char.charCodeAt(0) - 32)

  let checksum = START_B
  for (let i = 1; i < codes.length; i++) checksum += codes[i]! * i
  checksum %= MODULO

  const bars = codes.map((code) => CODE128_BARS[code]!)
  bars.push(CODE128_BARS[checksum]!)
  bars.push(CODE128_BARS[STOP]!)
  return bars.join('')
}

export interface Code128SvgOptions {
  /** ارتفاع الأعمدة بالبكسل (بدون النص). */
  height?: number
  /** عرض الموديول الواحد بالبكسل. */
  moduleWidth?: number
  /** المسافة البيضا (بالموديول) على الجانبين — ١٠ هي الحد القياسي. */
  quietZone?: number
  /** النص اللي بيتكتب تحت الباركود (افتراضيًا نفس النص المرمز). */
  caption?: string
  /** لون الأعمدة. */
  color?: string
}

/**
 * الباركود كـSVG جاهز للتحقن في HTML الطباعة (A4) — من غير أي مكتبة خارجية.
 */
export function code128Svg(text: string, options: Code128SvgOptions = {}): string {
  const modules = encodeCode128B(text)
  const height = options.height ?? 60
  const moduleWidth = options.moduleWidth ?? 2
  const quietZone = options.quietZone ?? 10
  const color = options.color ?? '#000000'
  const caption = options.caption ?? text

  const totalModules = modules.length + quietZone * 2
  const width = totalModules * moduleWidth
  const captionHeight = caption ? 16 : 0

  const rects: string[] = []
  let index = 0
  while (index < modules.length) {
    if (modules[index] === '1') {
      let run = 1
      while (modules[index + run] === '1') run++
      rects.push(
        `<rect x="${(quietZone + index) * moduleWidth}" y="0" width="${run * moduleWidth}" height="${height}" fill="${color}" />`
      )
      index += run
    } else {
      index++
    }
  }

  const captionText = caption
    ? `<text x="${width / 2}" y="${height + 13}" text-anchor="middle" font-family="monospace" font-size="12" fill="${color}">${escapeXml(caption)}</text>`
    : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + captionHeight}" viewBox="0 0 ${width} ${height + captionHeight}" role="img" aria-label="barcode ${escapeXml(text)}">${rects.join('')}${captionText}</svg>`
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
