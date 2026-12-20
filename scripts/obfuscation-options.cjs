/**
 * إعدادات تشويش موديول الترخيص (main process).
 *
 * المبدأ: تشويش محافظ. الهدف تعطيل قراءة منطق الترخيص والتحقق من البصمة،
 * مش كسر التطبيق. عشان كده:
 *   - controlFlowFlattening شغال (تقسيم المنطق على حالة وswitches).
 *   - stringArray شغال (النصوص الثابتة زي المسارات وأوامر PowerShell متتجمّعش
 *     في مكانها) — مقفولش أبدًا.
 *   - deadCodeInjection / selfDefending / debugProtection / renameProperties /
 *     transformObjectKeys / renameGlobals كلها مقفولة: دي اللي بتكسر أكواد
 *     الباندل (exports/require) أو بتبطّئ التشغيل من غير فايدة حقيقية.
 *
 * البذرة (seed) ثابتة عشان كل بناء يطلع نفس الناتج — مقارنة سهلة وبناء متكرر.
 */
module.exports = {
  target: 'node',
  seed: 20261220,

  // تشويش المنطق
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.5,

  // النصوص الثابتة
  stringArray: true,
  stringArrayThreshold: 0.75,
  stringArrayEncoding: [],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  splitStrings: false,

  // أسماء المتغيرات
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  renameProperties: false,
  transformObjectKeys: false,

  // حاجات بتكسر الباندل أو بتخالف المطلوب — مقفولة عن قصد
  deadCodeInjection: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  numbersToExpressions: false,
  simplify: true,
  compact: true,
  unicodeEscapeSequence: false,
  sourceMap: false,
  log: false
}
