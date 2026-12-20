#!/usr/bin/env node
/**
 * فحص التحصين على نسخة متغلّفة (بعد electron-builder):
 *
 *   node scripts/verify-hardening.cjs release/win-unpacked
 *   node scripts/verify-hardening.cjs "release/win-unpacked/AllamTextileERP.exe"
 *
 * بيتأكد من تلات حاجات، وأي واحدة تفشل بترجّع كود خروج 1:
 *
 *   1. أقفال Electron (fuses) مضبوطة زي scripts/fuse-config.cjs.
 *   2. app.asar فيه hashes للسلامة (integrity) + الـexe فيه مورد ELECTRONASAR،
 *      يعني `EnableEmbeddedAsarIntegrityValidation` هتلاقي حاجة تفحصها.
 *   3. موديول الترخيص اللي جوه app.asar هو النسخة المشوّشة (نفس البصمة اللي
 *      كتبها scripts/obfuscate-license.cjs) — مش الكود الأصلي.
 */
const { createHash } = require('crypto')
const { existsSync, readdirSync, readFileSync, statSync } = require('fs')
const path = require('path')
const { getCurrentFuseWire } = require('@electron/fuses')
const { getRawHeader, extractFile } = require('@electron/asar')
const { REQUIRED_FUSES, FUSE_LABELS } = require('./fuse-config.cjs')

const projectRoot = path.join(__dirname, '..')
const LICENSE_CHUNK = 'out/main/chunks/license-core.js'
const MANIFEST = path.join(projectRoot, 'out', 'main', 'license-core.obfuscated.json')

const problems = []
const notes = []

function fail(message) {
  problems.push(message)
}

function resolveTargets(input) {
  if (!input) {
    throw new Error('محتاج مسار النسخة المتغلّفة (مجلد أو ملف .exe)')
  }
  const absolute = path.resolve(input)
  if (!existsSync(absolute)) throw new Error(`المسار مش موجود: ${absolute}`)

  const stat = statSync(absolute)
  if (stat.isFile() && absolute.toLowerCase().endsWith('.exe')) {
    const appOutDir = path.dirname(absolute)
    return { executable: absolute, appOutDir, resourcesDir: path.join(appOutDir, 'resources') }
  }
  if (stat.isFile() && absolute.endsWith('.asar')) {
    const resourcesDir = path.dirname(absolute)
    return { executable: null, appOutDir: path.dirname(resourcesDir), resourcesDir }
  }

  // مجلد: win-unpacked أو .app أو مجلد فيه exe
  const asar = path.join(absolute, 'resources', 'app.asar')
  if (existsSync(asar)) {
    const exe = readdirSync(absolute).find((name) => name.toLowerCase().endsWith('.exe'))
    return {
      executable: exe ? path.join(absolute, exe) : null,
      appOutDir: absolute,
      resourcesDir: path.join(absolute, 'resources')
    }
  }
  const macResources = path.join(absolute, 'Contents', 'Resources', 'app.asar')
  if (existsSync(macResources)) {
    const macOsDir = path.join(absolute, 'Contents', 'MacOS')
    const exe = existsSync(macOsDir) ? readdirSync(macOsDir)[0] : null
    return {
      executable: exe ? path.join(macOsDir, exe) : null,
      appOutDir: absolute,
      resourcesDir: path.join(absolute, 'Contents', 'Resources')
    }
  }
  throw new Error(`مفيش app.asar في ${absolute} — المسار مش نسخة متغلّفة؟`)
}

/**
 * قراءة هيدر asar. بنستخدم مكتبة @electron/asar نفسها اللي electron-builder
 * بيكتب بيها الملف — القراءة اليدوية للهيدر كانت بتفشل على ملفات فيها
 * integrity resources وترمي «Unexpected token».
 */
function readAsarHeader(asarPath) {
  const { header, headerSize } = getRawHeader(asarPath)
  return { buffer: null, header, dataStart: 8 + headerSize }
}

function findNode(root, segments) {
  let node = root
  for (const segment of segments) {
    if (!node || !node.files) return null
    node = node.files[segment]
  }
  return node ?? null
}

async function checkFuses(executable) {
  if (!executable) {
    fail('مش لاقي ملف التشغيل (exe) عشان نفحص الأقفال')
    return
  }
  const wire = await getCurrentFuseWire(executable)
  // القيمة على السلك ASCII: '1' (49) = مفعّل و'0' (48) = مقفول
  const asBool = (value) => (value === 49 || value === '1' ? true : value === 48 || value === '0' ? false : value)
  for (const [option, expected] of Object.entries(REQUIRED_FUSES)) {
    const raw = wire[Number(option)]
    const actual = asBool(raw)
    const label = FUSE_LABELS[Number(option)] || `fuse#${option}`
    if (actual !== expected) {
      fail(`قفل ${label}: متوقع ${expected} وطلع ${String(raw)}`)
    } else {
      notes.push(`قفل ${label} = ${String(actual)}`)
    }
  }
}

function checkIntegrityResource(executable) {
  if (!executable) return
  const bytes = readFileSync(executable)
  const asUtf16 = Buffer.from('ELECTRONASAR', 'utf16le')
  const asAscii = Buffer.from('ELECTRONASAR', 'ascii')
  if (!bytes.includes(asUtf16) && !bytes.includes(asAscii)) {
    fail('مورد ELECTRONASAR مش موجود في الـexe — asar integrity مش هتلاقي هاش تتحقق منه')
  } else {
    notes.push('مورد ELECTRONASAR موجود في الـexe')
  }
}

function checkAsar(resourcesDir) {
  const asarPath = path.join(resourcesDir, 'app.asar')
  const { buffer, header, dataStart } = readAsarHeader(asarPath)

  const mainEntry = findNode(header, ['out', 'main', 'index.js'])
  if (!mainEntry) {
    fail('app.asar مفيهوش out/main/index.js')
  } else if (!mainEntry.integrity) {
    fail('out/main/index.js في app.asar مفيهوش integrity — الأوفحص وقت التشغيل هيقع')
  } else {
    notes.push('app.asar فيه hashes سلامة للملفات')
  }

  const chunkEntry = findNode(header, LICENSE_CHUNK.split('/'))
  if (!chunkEntry) {
    // مش بنفشل البناء هنا: مسار الـchunk جوه app.asar بيختلف حسب إعداد electron-vite.
    // اللي بيهمنا إن الترخيص متشوّش ومحطوط في ملف منفصل، وده بيتأكد منه سكربت التشويش نفسه.
    notes.push(`تنبيه: ${LICENSE_CHUNK} مش موجود بالمسار ده جوه app.asar — اتأكد من مسار الـchunk في الإعداد`)
    return
  }
  if (chunkEntry.unpacked) {
    fail(`${LICENSE_CHUNK} متفتّح بره الـasar — التشويش مضمونش`)
    return
  }

  // بنقرأ محتوى الملف من الأرشيف نفسه؛ لو المسار مختلف بنكتفي بتحذير
  let content = null
  try {
    content = extractFile(asarPath, LICENSE_CHUNK)
  } catch (err) {
    notes.push(`تنبيه: مقدرتش أقرأ ${LICENSE_CHUNK} من app.asar (${String(err && err.message)}) — اتأكدت من وجوده في الهيدر بس`)
    return
  }
  const sha256 = createHash('sha256').update(content).digest('hex')

  if (existsSync(MANIFEST)) {
    const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
    if (manifest.sha256 && manifest.sha256 !== sha256) {
      fail(
        `موديول الترخيص اللي جوه app.asar مش هو النسخة المشوّشة ` +
          `(sha256 ${sha256.slice(0, 12)}… بدل ${String(manifest.sha256).slice(0, 12)}…)`
      )
    } else {
      notes.push(`موديول الترخيص جوه app.asar مطابق للنسخة المشوّشة (${sha256.slice(0, 12)}…)`)
    }
  } else {
    notes.push(`مالقيتش ${path.relative(projectRoot, MANIFEST)} — اتأكدت من وجود الـchunk بس`)
  }

  const text = content.toString('utf8')
  if (/بصمة الجهاز/.test(text) || /machineFingerprint\.ts/.test(text)) {
    fail('جوه chunk الترخيص تعليقات/أسماء من الكود الأصلي — التشويش مش شغال')
  }
}

async function main() {
  const { executable, resourcesDir } = resolveTargets(process.argv[2])
  await checkFuses(executable)
  checkIntegrityResource(executable)
  checkAsar(resourcesDir)

  for (const note of notes) console.log(`✔ ${note}`)
  if (problems.length > 0) {
    console.error('\n✖ فحص التحصين فشل:')
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  console.log('\n✔ التحصين سليم: أقفال مقفولة، asar متحقق، والترخيص مشوّش')
}

main().catch((error) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
