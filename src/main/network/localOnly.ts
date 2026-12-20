/**
 * أوامر مسموحة على الجهاز الرئيسي بس (حل 29).
 *
 * الأوامر دي بتفتح مربع حفظ/فتح ملف على جهاز المستخدم أو بتكتب ملف PDF محلي.
 * لو اتصلت من جهاز تاني، الملف هيتكتب على الجهاز الرئيسي مش عند اللي طلبه —
 * وده مربك وخطأ في العنوان. عشان كده السيرفر بيرفضها صريح.
 *
 * القايمة دي بتتزامن مع الكود: أي أمر جديد بيفتح مربع ملفات أو بيكتب ملف
 * لازم يتضاف هنا، والاختبار tests/network-rpc.test.ts بيتأكد إن كل أمر من
 * النوع ده موجود في القايمة.
 */
export const LOCAL_ONLY_CHANNELS: ReadonlySet<string> = new Set([
  'acc:export-statements-pdf',
  'accounting:print-credit-note',
  'accounting:print-invoice',
  'customers:export-report',
  'customers:export-statement-pdf',
  'dtf:export-report',
  'dtf:print-quotation-pdf',
  'dtf:print-tech-sheet',
  'expenses:export-file',
  'export:document',
  'export:table-doc',
  'export:table-xlsx',
  'hr:export-attendance',
  'hr:export-payroll',
  'hr:print-payslip',
  'inv2:export-labels-pdf',
  'inv2:export-reorder-excel',
  'inv2:export-report',
  'inventory:export-report',
  'lc:export-quotation-pdf',
  'lc:export-report',
  'lc:print-tech-sheet',
  'license:select-file',
  'parties:export-excel',
  'production-floor:export-variance-xlsx',
  'production-floor:print-variance',
  'production:print-job-card',
  'reports:daily-brief-export',
  'reports:export',
  'reports:export-executive-pack',
  'reports:export-unified',
  'sewing:export-report',
  'sewing:pick-attachments',
  'sewing:print-pdf',
  'settings:pick-backup-folder',
  'silkscreen:attach-tech-pack',
  'silkscreen:payment-receipt-pdf',
  'silkscreen:pick-design-image',
  'silkscreen:print-tech-sheet',
  'system:export-audit',
  'system:export-backup-to',
  'updater:run'
])

/** هل الأمر ده بيتنفذ على الجهاز الرئيسي فقط؟ */
export function isLocalOnlyChannel(channel: string): boolean {
  return LOCAL_ONLY_CHANNELS.has(channel)
}
