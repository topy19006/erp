import Fuse, { type IFuseOptions } from 'fuse.js'

/**
 * بحث ضبابي عربي موحّد للقوائم الكبيرة (العملاء، المواد، الأوامر).
 *
 * المشكلة اللي بيحلها: البحث القديم كان `.includes()` حرفي، فأي فرق في شكل
 * الحرف يخلي النتيجة صفر — «أحمد» مش بتلاقي «احمد»، و«مصطفى» مش بتلاقي
 * «مصطفي»، والتشكيل بيكسر المطابقة، وأرقام التليفون المكتوبة بالأرقام
 * العربية مش بتلاقي المكتوبة بالإنجليزية. وكمان أي غلطة إملائية بتفشّل
 * البحث تمامًا.
 *
 * الحل: تطبيع عربي قبل الفهرسة وقبل البحث + Fuse.js للتسامح مع الأخطاء
 * والترتيب حسب القرب.
 */

/** التشكيل والتطويل: علامات عربية بتتشال قبل المطابقة. */
const TASHKEEL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g
const TATWEEL_RE = /\u0640/g
/** الأرقام العربية الهندية والفارسية → إنجليزية. */
const ARABIC_DIGITS_RE = /[\u0660-\u0669\u06F0-\u06F9]/g
/** أي حاجة مش حرف أو رقم بتتحول مسافة. */
const NON_ALNUM_RE = /[^\p{L}\p{N}]+/gu

/**
 * تطبيع نص عربي للمقارنة: يشيل التشكيل والتطويل، يوحّد الألف والهمزة
 * والتاء المربوطة والياء، يحوّل الأرقام العربية لإنجليزية، ويشيل الترقيم.
 */
export function normalizeArabicSearch(input: string | null | undefined): string {
  if (!input) return ''
  let text = String(input).normalize('NFKC')
  text = text.replace(TASHKEEL_RE, '').replace(TATWEEL_RE, '')
  text = text.replace(ARABIC_DIGITS_RE, (digit) => String(digit.charCodeAt(0) & 0xf))
  text = text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
  text = text.replace(NON_ALNUM_RE, ' ').trim().toLowerCase()
  return text.replace(/\s+/g, ' ')
}

export interface ArabicFuseConfig<T> {
  /** الحقول اللي بتتفهرس (مفاتيح مباشرة على العنصر). */
  keys: ReadonlyArray<keyof T & string>
  /** 0 = مطابقة تامة، 1 = أي حاجة. الافتراضي متسامح مع غلطة حرف. */
  threshold?: number
  /** أقل عدد حروف للمطابقة الجزئية. */
  minMatchCharLength?: number
}

/**
 * يبني فهرس بحث ضبابي على أي قائمة عناصر، بنفس التطبيع العربي.
 * العناصر نفسها بترجع زي ما هي — التطبيع بيحصل وقت الفهرسة بس.
 */
export function createArabicFuse<T extends object>(
  items: readonly T[],
  config: ArabicFuseConfig<T>
): Fuse<T> {
  const options: IFuseOptions<T> = {
    keys: config.keys as unknown as string[],
    threshold: config.threshold ?? 0.34,
    ignoreLocation: true,
    minMatchCharLength: config.minMatchCharLength ?? 1,
    includeScore: true,
    shouldSort: true,
    getFn: (item, path) => {
      const key = Array.isArray(path) ? path.join('.') : String(path)
      const raw = (item as Record<string, unknown>)[key]
      return raw === null || raw === undefined ? '' : normalizeArabicSearch(String(raw))
    }
  }
  return new Fuse(items as T[], options)
}

/**
 * ينفّذ بحث على فهرس جاهز. الاستعلام الفاضي بيرجع كل العناصر بترتيبها الأصلي،
 * عشان الشاشة تتصرف بنفس منطق «مفيش فلتر».
 */
export function fuzzySearch<T>(fuse: Fuse<T>, query: string | null | undefined, limit = 200): T[] {
  const normalized = normalizeArabicSearch(query)
  if (!normalized) return fuse.getIndex().docs.slice(0, limit)
  return fuse
    .search(normalized, { limit })
    .map((result) => result.item)
    .slice(0, limit)
}
