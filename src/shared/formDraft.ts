/**
 * مسودات الفورم (حل 2): حفظ تلقائي لللي المستخدم بيكتبه قبل ما الأمر يتعمل.
 *
 * المشكلة: مصفوفة المقاسات بتتدخل خلية خلية بالإيد (٦ مقاسات × ألوان القطعة)،
 * وأي قفل شاشة أو انقطاع كهربا بيرجّع الفورم من الأول — يعني الشغل كله بيتكرر.
 *
 * القواعد هنا نقية (من غير قاعدة بيانات ولا واجهة) عشان تتختبر لوحدها:
 * - المسودة ليها إصدار: لو شكل البيانات اتغيّر في نسخة جديدة، المسودة القديمة
 *   بتترمي بدل ما تتحمّل في فورم مش فاهمها.
 * - المسودة القديمة بتموت بعد مدة (من الإعدادات) عشان ما تفضلش مسودات من سنة.
 * - مسودة فاضية معناها مفيش حاجة نسترجعها، فمش بنعرض إشعار استرجاع.
 */

/** إصدار شكل المسودة. أي تغيير في شكل البيانات لازم يزوّد الرقم ده. */
export const DRAFT_VERSION = 1

/** أقصى حجم لمحتوى مسودة واحدة (بايت). فوق كده فيه حاجة غلط في الفورم. */
export const MAX_DRAFT_PAYLOAD_BYTES = 200_000

/** مدة بقاء المسودة لو الإعداد مش موجود في قاعدة البيانات. */
export const DEFAULT_DRAFT_RETENTION_DAYS = 14

/** شكل المسودة المخزّنة: الإصدار + وقت الحفظ + البيانات نفسها. */
export interface DraftSnapshot<T> {
  version: number
  savedAt: string
  payload: T
}

/** نطاق المسودة: اسم ثابت لكل فورم (مثال: silk.order-create). */
export function isValidDraftScope(scope: string): boolean {
  return typeof scope === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(scope)
}

/** طول النص بالبايت زي ما بيتخزن فعلاً (UTF-8). */
export function draftByteLength(text: string): number {
  return Buffer.byteLength(String(text ?? ''), 'utf8')
}

/**
 * مسودة فاضية؟ بنبص على أول مستوى من الحقول: كلها فاضية (نص أبيض، null،
 * مصفوفة/كائن فاضي) يبقى مفيش حاجة نسترجعها.
 */
export function isDraftPayloadEmpty(payload: unknown): boolean {
  if (payload === null || payload === undefined) return true
  if (typeof payload === 'string') return payload.trim() === ''
  if (typeof payload !== 'object') return false
  if (Array.isArray(payload)) return payload.length === 0
  const values = Object.values(payload as Record<string, unknown>)
  if (values.length === 0) return true
  return values.every((value) => {
    if (value === null || value === undefined) return true
    if (typeof value === 'string') return value.trim() === ''
    if (Array.isArray(value)) return value.length === 0
    if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length === 0
    return false
  })
}

/** تحويل البيانات لنص المسودة المخزّن. */
export function serializeDraft<T>(payload: T, savedAt: Date = new Date()): string {
  const snapshot: DraftSnapshot<T> = {
    version: DRAFT_VERSION,
    savedAt: savedAt.toISOString(),
    payload
  }
  return JSON.stringify(snapshot)
}

/**
 * قراءة المسودة المخزّنة. بترجع null لو: النص فاضي/تالف، الإصدار مختلف،
 * أو المسودة فاضية أصلًا.
 */
export function parseDraft<T>(
  raw: string | null | undefined,
  options: { expectedVersion?: number } = {}
): DraftSnapshot<T> | null {
  const expectedVersion = options.expectedVersion ?? DRAFT_VERSION
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const candidate = parsed as Partial<DraftSnapshot<T>>
  if (candidate.version !== expectedVersion) return null
  if (typeof candidate.savedAt !== 'string') return null
  if (isDraftPayloadEmpty(candidate.payload)) return null
  return { version: candidate.version, savedAt: candidate.savedAt, payload: candidate.payload as T }
}

/** عمر المسودة بالأيام (سالب لو الوقت المخزّن في المستقبل). */
export function draftAgeDays(savedAt: string, now: Date = new Date()): number {
  const saved = Date.parse(savedAt)
  if (!Number.isFinite(saved)) return Number.POSITIVE_INFINITY
  return (now.getTime() - saved) / 86_400_000
}

/** المسودة قديمة أكتر من مدة البقاء؟ */
export function isDraftExpired(
  savedAt: string,
  retentionDays: number = DEFAULT_DRAFT_RETENTION_DAYS,
  now: Date = new Date()
): boolean {
  const days = Number.isFinite(retentionDays) && retentionDays > 0 ? retentionDays : DEFAULT_DRAFT_RETENTION_DAYS
  return draftAgeDays(savedAt, now) >= days
}

/** نص جاهز للعرض: «مسودة محفوظة ١٠:٤٢». */
export function formatDraftSavedAt(savedAt: string): string {
  const parsed = new Date(savedAt)
  if (Number.isNaN(parsed.getTime())) return ''
  const hh = String(parsed.getHours()).padStart(2, '0')
  const mm = String(parsed.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}
