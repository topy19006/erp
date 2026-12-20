/**
 * كود كارت الأمر (حل 20): المسح بيرجّع رقم الأمر نفسه.
 *
 * القرار: الباركود بيحمل رقم الأمر زي ما هو (SS-2026-0001، SEW-2026-0004...)
 * من غير أي تشفير. كده أي ماسح عادي — حتى اللي بيرمي النص في خانة — بيرجّع
 * رقم مفهوم، ولو الماسح مش متوصل الشغل بيكمل بالكتابة اليدوية.
 */

import { isCode128BEncodable } from './code128'

/** بادئة اختيارية لو حد كتب الكود بالإيد قبل الرقم. */
export const ORDER_CODE_PREFIX = 'PO:'

/** الرقم اللي بيتطبع في الباركود: رقم الأمر نفسه بعد التنظيف. */
export function orderCardCode(orderNumber: string): string {
  const clean = String(orderNumber ?? '').trim().toUpperCase()
  if (!clean) throw new Error('رقم الأمر فاضي — مفيش باركود يتطبع')
  if (!isCode128BEncodable(clean)) {
    throw new Error('رقم الأمر فيه حروف مش قابلة للطباعة كباركود')
  }
  return clean
}

/**
 * تنظيف اللي رجع من الماسح: بادئة، مسافات، سطر جديد في الآخر، حروف صغيرة.
 * الماسح بيبعت Enter بعد الكود فالسطر الجديد بيتشال هنا.
 */
export function normalizeScannedCode(raw: string): string {
  let code = String(raw ?? '')
    .replace(/[\r\n\t]+/g, '')
    .trim()
    .toUpperCase()
  if (code.startsWith(ORDER_CODE_PREFIX)) code = code.slice(ORDER_CODE_PREFIX.length).trim()
  return code
}

/** شكل رقم أمر إنتاج: بادئة حروف + شرطة + سنة + تسلسل (SS-2026-0001). */
export function looksLikeOrderNumber(code: string): boolean {
  return /^[A-Z]{2,4}-\d{4}-\d{3,5}$/.test(normalizeScannedCode(code))
}
