import type { TFunction } from 'i18next'

/**
 * اسم الحالة بالعربي في العرض. القيم في الداتابيز إنجليزية (completed/in_progress…)،
 * وممنوع تطلع خام في واجهة عربية — بنترجمها من `productionStatus` ولو مفيش نرجع النص زي ما هو.
 */
export function statusLabel(t: TFunction, status: string): string {
  if (!status) return '—'
  return t(`productionStatus.${status}`, { defaultValue: status })
}

/** حالة الإجازة أو السلفة بالعربي (pending/approved/rejected/active/settled/cancelled). */
export function hrStatusLabel(t: TFunction, status: string): string {
  if (!status) return '—'
  return t(`hrStatus.${status}`, { defaultValue: status })
}

/** نوع الإجازة بالعربي (annual/sick/unpaid/emergency). */
export function leaveTypeLabel(t: TFunction, leaveType: string): string {
  if (!leaveType) return '—'
  return t(`leaveType.${leaveType}`, { defaultValue: leaveType })
}

/** حالة عرض السعر بالعربي (draft/converted/…). */
export function quotationStatusLabel(t: TFunction, status: string): string {
  if (!status) return '—'
  return t(`quotationStatus.${status}`, { defaultValue: status })
}
