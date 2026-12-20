/**
 * حاسبة استهلاك الرول (DTF / القص والنقش).
 *
 * السؤال اللي بتحلّه: «الرسمة عرض كذا × طول كذا، وعايز عدد كذا — أطبع/أقص كام متر
 * من الرول، وكام رول أشتري؟»
 *
 * كل الأرقام بتتحسب من المدخلات — مفيش أي رقم ثابت في الكود غير القيم الافتراضية
 * اللي المستخدم يقدر يغيّرها (المسافة بين القطع وطول الرول).
 */

export const DEFAULT_GAP_CM = 0.5
export const DEFAULT_ROLL_LENGTH_M = 100

export interface RollConsumptionInput {
  /** عرض الرول بالسنتيمتر. */
  rollWidthCm: number
  /** عرض الرسمة بالسنتيمتر (قبل أي تدوير). */
  pieceWidthCm: number
  /** ارتفاع الرسمة بالسنتيمتر (قبل أي تدوير). */
  pieceHeightCm: number
  /** المسافة بين القطع بالسنتيمتر — افتراضي ٠٫٥. */
  gapCm?: number
  /** العدد المطلوب من الرسمات. */
  qty: number
  /** طول الرول بالمتر — افتراضي ١٠٠. */
  rollLengthM?: number
  /** سعر متر الرول بالجنيه — بييجي من شاشة الخامات، مش رقم ثابت. */
  pricePerMeterEgp?: number | null
}

export interface RollConsumptionResult {
  /** هل الرسمة اتدارت ٩٠° لأنها بتوفّر متر؟ */
  rotated: boolean
  /** العرض والارتفاع بعد التدوير (لو حصل). */
  placedWidthCm: number
  placedHeightCm: number
  /** كام رسمة جنب بعض في عرض الرول. */
  piecesPerRow: number
  /** كام صف. */
  rows: number
  /** الطول المطلوب بالمتر = عدد الصفوف × (الارتفاع + المسافة) ÷ ١٠٠. */
  requiredLengthM: number
  /** الطول لو ما دارناش الرسمة — للمقارنة. */
  lengthWithoutRotationM: number
  /** الطول لو درناها — للمقارنة. */
  lengthWithRotationM: number
  /** عدد الرولات (مقرّب لأعلى). */
  rolls: number
  /** مساحة القطع نفسها بالمتر المربع. */
  usedAreaM2: number
  /** المساحة المستهلكة من الرول بالمتر المربع. */
  consumedAreaM2: number
  /** نسبة الهالك = ١ − (مساحة القطع ÷ مساحة المستهلك). */
  wastePct: number
  /** تكلفة الفيلم/الرول = الأمتار المطلوبة × سعر المتر. null لو مفيش سعر. */
  materialCostEgp: number | null
  /** رسالة رفض واضحة لو المدخلات مستحيلة. */
  error: string | null
}

interface Layout {
  rotated: boolean
  placedWidthCm: number
  placedHeightCm: number
  piecesPerRow: number
  rows: number
  lengthM: number
}

const round2 = (value: number): number => Math.round(value * 100) / 100
const round3 = (value: number): number => Math.round(value * 1000) / 1000

function positive(value: number | null | undefined): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function layout(
  rollWidthCm: number,
  pieceWidthCm: number,
  pieceHeightCm: number,
  gapCm: number,
  qty: number,
  rotated: boolean
): Layout | null {
  const placedWidthCm = rotated ? pieceHeightCm : pieceWidthCm
  const placedHeightCm = rotated ? pieceWidthCm : pieceHeightCm
  if (placedWidthCm > rollWidthCm) return null
  // آخر رسمة في الصف مش محتاجة مسافة بعدها، فبنحسب المسافة مع عرض الرسمة.
  const piecesPerRow = Math.floor((rollWidthCm + gapCm) / (placedWidthCm + gapCm))
  if (piecesPerRow < 1) return null
  const rows = Math.ceil(qty / piecesPerRow)
  const lengthM = (rows * (placedHeightCm + gapCm)) / 100
  return { rotated, placedWidthCm, placedHeightCm, piecesPerRow, rows, lengthM }
}

function emptyResult(error: string): RollConsumptionResult {
  return {
    rotated: false,
    placedWidthCm: 0,
    placedHeightCm: 0,
    piecesPerRow: 0,
    rows: 0,
    requiredLengthM: 0,
    lengthWithoutRotationM: 0,
    lengthWithRotationM: 0,
    rolls: 0,
    usedAreaM2: 0,
    consumedAreaM2: 0,
    wastePct: 0,
    materialCostEgp: null,
    error
  }
}

export function computeRollConsumption(input: RollConsumptionInput): RollConsumptionResult {
  const rollWidthCm = positive(input.rollWidthCm)
  const pieceWidthCm = positive(input.pieceWidthCm)
  const pieceHeightCm = positive(input.pieceHeightCm)
  const qty = Math.floor(positive(input.qty))
  const gapCm = Number.isFinite(Number(input.gapCm)) && Number(input.gapCm) >= 0 ? Number(input.gapCm) : DEFAULT_GAP_CM
  const rollLengthM = positive(input.rollLengthM) || DEFAULT_ROLL_LENGTH_M
  const pricePerMeter =
    input.pricePerMeterEgp === null || input.pricePerMeterEgp === undefined
      ? null
      : Number(input.pricePerMeterEgp)

  if (rollWidthCm <= 0) return emptyResult('عرض الرول لازم يكون أكبر من صفر')
  if (pieceWidthCm <= 0 || pieceHeightCm <= 0) return emptyResult('مقاس الرسمة لازم يكون أكبر من صفر')
  if (qty <= 0) return emptyResult('العدد المطلوب لازم يكون أكبر من صفر')

  const normal = layout(rollWidthCm, pieceWidthCm, pieceHeightCm, gapCm, qty, false)
  const rotated = layout(rollWidthCm, pieceWidthCm, pieceHeightCm, gapCm, qty, true)

  if (!normal && !rotated) {
    return emptyResult('الرسمة أعرض من الرول')
  }

  // نختار التوزيع اللي بياخد أقل متر. لو الاتنين متساويين، من غير تدوير.
  let chosen: Layout
  if (normal && rotated) chosen = rotated.lengthM < normal.lengthM ? rotated : normal
  else chosen = (normal ?? rotated) as Layout

  const consumedAreaM2 = (rollWidthCm / 100) * chosen.lengthM
  const usedAreaM2 = qty * (pieceWidthCm / 100) * (pieceHeightCm / 100)
  const wastePct = consumedAreaM2 > 0 ? (1 - usedAreaM2 / consumedAreaM2) * 100 : 0
  const rolls = Math.ceil(chosen.lengthM / rollLengthM)

  return {
    rotated: chosen.rotated,
    placedWidthCm: round2(chosen.placedWidthCm),
    placedHeightCm: round2(chosen.placedHeightCm),
    piecesPerRow: chosen.piecesPerRow,
    rows: chosen.rows,
    requiredLengthM: round2(chosen.lengthM),
    lengthWithoutRotationM: round2(normal ? normal.lengthM : 0),
    lengthWithRotationM: round2(rotated ? rotated.lengthM : 0),
    rolls,
    usedAreaM2: round3(usedAreaM2),
    consumedAreaM2: round3(consumedAreaM2),
    wastePct: round2(wastePct),
    materialCostEgp:
      pricePerMeter !== null && Number.isFinite(pricePerMeter) && pricePerMeter >= 0
        ? round2(chosen.lengthM * pricePerMeter)
        : null,
    error: null
  }
}
