import type { TFunction } from 'i18next'

/**
 * اسم الحالة بالعربي في العرض. القيم في الداتابيز إنجليزية (completed/in_progress…)،
 * وممنوع تطلع خام في واجهة عربية — بنترجمها من `productionStatus` ولو مفيش نرجع النص زي ما هو.
 */
export function statusLabel(t: TFunction, status: string): string {
  if (!status) return '—'
  return t(`productionStatus.${status}`, { defaultValue: status })
}
