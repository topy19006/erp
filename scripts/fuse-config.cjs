/**
 * إعدادات أقفال Electron (fuses) المطلوبة في النسخة اللي بتتباع.
 *
 * دي بتتحقن في ملف التشغيل وقت التغليف (scripts/after-pack-fuses.cjs) وبتتراجع
 * بعد التغليف (scripts/verify-hardening.cjs + خطوة في CI).
 *
 *   RunAsNode                              مقفول: مفيش ELECTRON_RUN_AS_NODE، يعني
 *                                          مفيش تشغيل البرنامج كـNode لتعديل ملفات.
 *   EnableNodeOptionsEnvironmentVariable    مقفول: NODE_OPTIONS مش بيتقرأ.
 *   EnableNodeCliInspectArguments           مقفول: --inspect مش بيفتح مصحح أخطاء.
 *   EnableEmbeddedAsarIntegrityValidation   مفتوح: app.asar بيتفحص بالهاش وقت التشغيل.
 *   OnlyLoadAppFromAsar                     مفتوح: مفيش تحميل كود من بره app.asar.
 */
const { FuseV1Options } = require('@electron/fuses')

const REQUIRED_FUSES = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true
}

const FUSE_LABELS = {
  [FuseV1Options.RunAsNode]: 'RunAsNode',
  [FuseV1Options.EnableCookieEncryption]: 'EnableCookieEncryption',
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: 'EnableNodeOptionsEnvironmentVariable',
  [FuseV1Options.EnableNodeCliInspectArguments]: 'EnableNodeCliInspectArguments',
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: 'EnableEmbeddedAsarIntegrityValidation',
  [FuseV1Options.OnlyLoadAppFromAsar]: 'OnlyLoadAppFromAsar',
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: 'LoadBrowserProcessSpecificV8Snapshot',
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: 'GrantFileProtocolExtraPrivileges'
}

module.exports = { REQUIRED_FUSES, FUSE_LABELS }
