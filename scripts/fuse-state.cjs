/**
 * توحيد قراءة حالة القفل من @electron/fuses.
 *
 * النسخ القديمة بترجّع true/false، والنسخ الجديدة بترجّع البايت الخام:
 * 49 = '1' (مفتوح) و 48 = '0' (مقفول). الاتنين معناهم واحد، فالفحص لازم
 * يقارن المعنى مش الشكل — وإلا البناء بيفشل على نسخة مكتبة جديدة رغم إن
 * الأقفال مضبوطة فعلًا.
 */
function fuseOn(raw) {
  if (raw === true || raw === 1 || raw === 49 || raw === '1') return true
  if (raw === false || raw === 0 || raw === 48 || raw === '0') return false
  return raw
}

module.exports = { fuseOn }
