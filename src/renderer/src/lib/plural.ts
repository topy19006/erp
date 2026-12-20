/** صيغ العدد في العربية: مفرد، مثنى، جمع (٣–١٠)، وتمييز مفرد (١١+). */
export interface ArabicCountForms {
  one: string
  two: string
  few: string
  many: string
}

/**
 * بيختار صيغة العدد الصح بالعربي عشان الشاشة ما تكتبش «1 أصناف حرجة».
 * الأرقام بتتعرض غربية زي باقي البرنامج، فالنص هو اللي بيتصرف.
 */
export function arabicCount(count: number, forms: ArabicCountForms): string {
  const n = Math.abs(Math.trunc(count))
  if (n === 1) return forms.one
  if (n === 2) return forms.two
  if (n >= 3 && n <= 10) return forms.few
  return forms.many
}
