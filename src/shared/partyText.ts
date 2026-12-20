/**
 * نصوص بيانات الطرف اللي بتظهر على الفاتورة وكشف الحساب:
 * شروط السداد والعنوان. مشتركة بين الخدمات والواجهة عشان الصياغة تبقى واحدة.
 */

/** شروط السداد بالأيام في صيغة تُقرأ على الفاتورة وكشف الحساب. */
export function paymentTermsLabel(days: number | null | undefined): string {
  const n = Number(days ?? 0)
  if (!Number.isFinite(n) || n <= 0) return 'سداد فوري'
  if (n === 1) return 'يوم واحد من تاريخ الفاتورة'
  if (n === 2) return 'يومان من تاريخ الفاتورة'
  if (n >= 3 && n <= 10) return `${n} أيام من تاريخ الفاتورة`
  return `${n} يوم من تاريخ الفاتورة`
}

/** عنوان الطرف كسطر واحد: العنوان ثم المدينة ثم المحافظة. */
export function addressLabel(party: {
  addressLine?: string | null
  addressCity?: string | null
  addressGovernorate?: string | null
}): string {
  return [party.addressLine, party.addressCity, party.addressGovernorate]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' — ')
}
