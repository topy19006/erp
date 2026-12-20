/**
 * حدود الموافقة على الخصم (حل 30).
 *
 * كل دور له حد أقصى للخصم بالمبلغ وبالنسبة، والأقل بينهم هو اللي بيوقف.
 * القيم الافتراضية صفر معناها «مفيش حد متاح» — يعني مفيش خصم من غير ما المالك
 * يحدد الحدود من الشاشة. مفيش أي رقم بيزنس جوه الكود.
 */

export type ApprovalReason = 'ok' | 'no_limit_set' | 'over_amount' | 'over_pct'

export interface DiscountRequest {
  /** مبلغ الخصم بأعداد صحيحة ×10000. */
  amountInt: number
  /** نسبة الخصم بنقاط أساس (10000 = 100%). */
  pctBp: number
}

export interface ApprovalLimit {
  maxDiscountAmountInt: number
  maxDiscountPctBp: number
}

export interface ApprovalDecision {
  allowed: boolean
  reason: ApprovalReason
}

function clean(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** هل الدور ده يقدر يوافق على الخصم المطلوب؟ */
export function checkDiscountApproval(
  request: DiscountRequest,
  limit: ApprovalLimit | null | undefined
): ApprovalDecision {
  const amountInt = clean(request.amountInt)
  const pctBp = clean(request.pctBp)

  // مفيش خصم أصلاً: مفيش حاجة تتوافق عليها
  if (amountInt === 0 && pctBp === 0) return { allowed: true, reason: 'ok' }

  const maxAmount = clean(limit?.maxDiscountAmountInt ?? 0)
  const maxPct = clean(limit?.maxDiscountPctBp ?? 0)

  if (maxAmount === 0 && maxPct === 0) return { allowed: false, reason: 'no_limit_set' }
  if (maxAmount === 0 || amountInt > maxAmount) return { allowed: false, reason: 'over_amount' }
  if (maxPct === 0 || pctBp > maxPct) return { allowed: false, reason: 'over_pct' }

  return { allowed: true, reason: 'ok' }
}

/** رسالة عربي واضحة لكل سبب رفض. */
export function approvalReasonLabel(reason: ApprovalReason): string {
  switch (reason) {
    case 'no_limit_set':
      return 'مفيش حد خصم متحدد للدور ده — حدده من شاشة الصلاحيات الأول'
    case 'over_amount':
      return 'مبلغ الخصم أكبر من الحد المسموح للدور ده'
    case 'over_pct':
      return 'نسبة الخصم أكبر من الحد المسموح للدور ده'
    default:
      return ''
  }
}
