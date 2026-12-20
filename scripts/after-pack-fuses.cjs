/**
 * بعد ما electron-builder يجهّز مجلد التطبيق (afterPack) بنقفل أقفال Electron.
 *
 * الترتيب مهم: electron-builder بيحسب asar integrity ويحقنها في الـexe قبل
 * afterPack، فإحنا بنقلب الأقفال بعدها — وده اللي بيخلي
 * `EnableEmbeddedAsarIntegrityValidation` تشتغل من غير ما تلاقي الهاش ناقص.
 *
 * لو أي قفل مش اتقلب زي المطلوب، البناء بيفشل — أحسن من إننا نسيب نسخة
 * «محصّنة» وهي مش محصّنة.
 */
const path = require('path')
const { flipFuses, FuseVersion, getCurrentFuseWire } = require('@electron/fuses')
const { REQUIRED_FUSES, FUSE_LABELS } = require('./fuse-config.cjs')

function platformName(packager) {
  const platform = packager.platform
  return (platform && (platform.nodeName || platform.name)) || process.platform
}

function executablePathFor(context) {
  const { appOutDir, packager } = context
  const productFilename = packager.appInfo.productFilename
  const platform = platformName(packager)
  if (platform === 'darwin') return path.join(appOutDir, `${productFilename}.app`)
  if (platform === 'win32' || platform === 'windows') {
    return path.join(appOutDir, `${productFilename}.exe`)
  }
  return path.join(appOutDir, packager.executableName || productFilename.toLowerCase())
}

/**
 * asar integrity مدعومة على ويندوز (Electron ≥ 30) وماك بس. على لينكس بنقفل
 * الأقفال التانية من غيرها.
 */
function fusesFor(platform) {
  const fuses = { ...REQUIRED_FUSES }
  if (platform !== 'win32' && platform !== 'windows' && platform !== 'darwin') {
    const { FuseV1Options } = require('@electron/fuses')
    delete fuses[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]
  }
  return fuses
}

module.exports = async function afterPack(context) {
  const platform = platformName(context.packager)
  const target = executablePathFor(context)
  const fuses = fusesFor(platform)

  console.log(`[fuses] قلب الأقفال في ${target}`)
  await flipFuses(target, { version: FuseVersion.V1, ...fuses })

  const wire = await getCurrentFuseWire(target)
  // @electron/fuses بيخزن القيمة على السلك كحرف ASCII: '1' (49) = مفعّل، '0' (48) = مقفول.
  // المقارنة المباشرة بـtrue/false كانت بتفشل البناء دايمًا.
  const asBool = (value) => (value === 49 || value === '1' ? true : value === 48 || value === '0' ? false : value)
  const wrong = []
  for (const [option, expected] of Object.entries(fuses)) {
    const actual = asBool(wire[Number(option)])
    const label = FUSE_LABELS[Number(option)] || `fuse#${option}`
    if (actual !== expected) wrong.push(`${label}: متوقع ${expected} وطلع ${String(wire[Number(option)])}`)
    else console.log(`[fuses] ${label} = ${String(actual)} ✔`)
  }

  if (wrong.length > 0) {
    throw new Error(`[fuses] الأقفال مش مضبوطة بعد التغليف:\n- ${wrong.join('\n- ')}`)
  }
}
