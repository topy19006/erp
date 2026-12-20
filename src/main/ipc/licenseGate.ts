import type { LicenseFeature } from '@shared/contracts'
import { readLicenseGate } from '@main/services/cloudLicense'
import type { IpcHandlerDef } from './registry'

/**
 * بوابة الترخيص في طبقة الأوامر.
 *
 * 1. الوضع المحدود: لما مهلة الأوفلاين تخلص، أي أمر بيكتب في الداتابيز بيترفض
 *    برسالة واضحة. القراءة والتقارير والشاشات بتفضل شغالة، وأوامر الترخيص
 *    وتسجيل الدخول مسموحة عشان العميل يقدر يتأكد ويرجع طبيعي.
 * 2. الميزات: السيرفر بيقول كل ترخيص فيه إيه (تصدير، نسخ احتياطي...)، والقناة
 *    اللي محتاجة ميزة مش موجودة بتترفض.
 */

export const READ_ONLY_MESSAGE =
  'محتاج اتصال بالنت لتأكيد الترخيص — الشغل المحفوظ متاح للقراءة'

export const FEATURE_MESSAGES: Record<LicenseFeature, string> = {
  reports_export: 'تصدير PDF/Excel مش متاح في باقة الترخيص دي',
  cloud_backup: 'النسخ الاحتياطي مش متاح في باقة الترخيص دي',
  eta: 'حساب وقت التشغيل (ETA) مش متاح في باقة الترخيص دي'
}

/** القنوات المسموحة في الوضع المحدود: الترخيص والدخول وحالة التطبيق. */
const READ_ONLY_ALLOWED: RegExp[] = [/^license:/, /^auth:/, /^app:/, /^system:license/]

/** قنوات بتفتح بميزة من السيرفر. */
const FEATURE_CHANNELS: Record<string, LicenseFeature> = {
  'backup:create': 'cloud_backup',
  'system:export-backup-to': 'cloud_backup',
  'settings:pick-backup-folder': 'cloud_backup',
  'settings:pick-secondary-backup-folder': 'cloud_backup'
}

/** القناة دي محتاجة أنهي ميزة؟ (التصدير بأي اسم قناة فيه export). */
export function requiredFeature(channel: string): LicenseFeature | null {
  const explicit = FEATURE_CHANNELS[channel]
  if (explicit) return explicit
  if (/export/i.test(channel)) return 'reports_export'
  return null
}

/**
 * بترجع رسالة الرفض لو الأمر ممنوع، أو null لو مسموح.
 * `licensePath` فاضي (وضع الجهاز البعيد) = مفيش بوابة محلية.
 */
export function checkLicenseGate(
  def: Pick<IpcHandlerDef, 'channel' | 'mutates'>,
  licensePath: string | null | undefined,
  now: Date = new Date()
): string | null {
  if (!licensePath) return null
  const gate = readLicenseGate(licensePath, now)

  if (gate.readOnly && def.mutates && !READ_ONLY_ALLOWED.some((re) => re.test(def.channel))) {
    return READ_ONLY_MESSAGE
  }

  const feature = requiredFeature(def.channel)
  if (feature && !gate.features.includes(feature)) {
    return FEATURE_MESSAGES[feature]
  }

  return null
}
