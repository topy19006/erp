/**
 * أوامر مسموحة على الجهاز الرئيسي بس (حل 26).
 *
 * الأوامر دي بتفتح ملف أو مجلد على جهاز السيرفر نفسه (مربع اختيار ملف، مجلد النسخ
 * الاحتياطي، ملف الترخيص، تحديث البرنامج). لو اتنفذت من جهاز تاني، الملف اللي
 * المستخدم قصده على جهازه هو اللي هيتفتح على السيرفر — وده خطأ في العنوان.
 * عشان كده السيرفر بيرفضها صريح.
 *
 * أما التصدير والطباعة (PDF/Excel/كروت التشغيل والتقارير) فمسموحة من أي جهاز:
 * الأمر بيتنفذ على السيرفر بنفس القاعدة، والملف بيترجع للجهاز اللي طلبه عشان
 * يحفظه أو يطبعه على طابعته هو (شوف src/main/ipc/delivery.ts).
 *
 * القايمة دي بتتزامن مع الكود: أي أمر جديد بيفتح مربع ملفات أو بيكتب ملف على
 * جهاز السيرفر لازم يتضاف هنا، والاختبار tests/network-multi-user.test.ts بيتأكد
 * إن كل أمر من النوع ده موجود في القايمة.
 */
export const LOCAL_ONLY_CHANNELS: ReadonlySet<string> = new Set([
  'acc:bank-pick-statement',
  'app:open-log-file',
  'import:excel-preview',
  'license:select-file',
  'network:save-config',
  'settings:pick-backup-folder',
  'settings:pick-secondary-backup-folder',
  'sewing:pick-attachments',
  'silkscreen:attach-design-copy',
  'silkscreen:attach-tech-pack',
  'silkscreen:pick-design-file',
  'silkscreen:pick-design-image',
  'system:export-backup-to',
  'updater:run'
])

/** هل الأمر ده بيتنفذ على الجهاز الرئيسي فقط؟ */
export function isLocalOnlyChannel(channel: string): boolean {
  return LOCAL_ONLY_CHANNELS.has(channel)
}
