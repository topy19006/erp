/**
 * يطبع بصمة هذا الجهاز (نفس الخوارزمية المستخدمة في التطبيق)
 * الاستخدام:
 *   npx.cmd tsx scripts/get-fingerprint.ts
 */
import { getMachineFingerprint } from '../src/main/services/license'

const fp = getMachineFingerprint()
console.log('\n=================================')
console.log('  ALLAM ERP — بصمة هذا الجهاز')
console.log('=================================')
console.log('  ' + fp)
console.log('=================================\n')
// اكتب البصمة في ملف مؤقت تقرأه أداة HTML
import { writeFileSync } from 'fs'
writeFileSync('scripts/fingerprint.txt', fp, 'utf8')
console.log('✅ تم الحفظ في: scripts/fingerprint.txt')
