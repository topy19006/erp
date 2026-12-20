/**
 * مقارنة أرقام الإصدارات — دالة نقية مشتركة بين العملية الرئيسية والواجهة.
 * الإصدارات هنا بصيغة semver بسيطة: 1.2.3 أو v1.2.3 أو 1.2.3-beta.1
 * (اللاحقة beta مش بتأثر في المقارنة — النسخ التجريبية مش موزّعة على العملاء).
 */
export function parseVersion(value: string): number[] {
  const core = value.trim().replace(/^v/i, '').split('-')[0] ?? ''
  const parts = core.split('.').map((part) => {
    const digits = part.replace(/[^\d]/g, '')
    const parsed = Number(digits)
    return Number.isFinite(parsed) ? parsed : 0
  })
  return parts.length > 0 ? parts : [0]
}

/** سالب لو a أقدم من b، صفر لو نفس الإصدار، موجب لو a أحدث. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index++) {
    const l = left[index] ?? 0
    const r = right[index] ?? 0
    if (l !== r) return l - r
  }
  return 0
}

/** هل candidate أحدث من current؟ */
export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0
}

/** هل النص إصدار صالح (أرقام ونقاط، مع v اختيارية)؟ */
export function isVersionLike(value: string): boolean {
  return /^v?\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?$/.test(value.trim())
}
