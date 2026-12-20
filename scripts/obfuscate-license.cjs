#!/usr/bin/env node
/**
 * تشويش موديول الترخيص بعد `electron-vite build`.
 *
 * الموديول (`src/main/services/license.ts` + `machineFingerprint.ts`) بيتطلّع
 * في chunk منفصل اسمه `out/main/chunks/license-core.js` (شوف manualChunks في
 * `electron.vite.config.ts`)، والملف ده بس هو اللي بيتشوّش — باقي المين بروسيس
 * بيفضل مقروء عشان أي رسالة خطأ تفضل مفهومة.
 *
 * لو الـchunk مش موجود، البناء بيفشل. السبب: معناه إن الترخيص اندمج تاني في
 * الباندل الأساسي، وهنسيب كود الترخيص مكشوف من غير ما حد ياخد باله.
 */
const { execFileSync } = require('child_process')
const { createHash } = require('crypto')
const { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require('fs')
const path = require('path')
const JavaScriptObfuscator = require('javascript-obfuscator')
const options = require('./obfuscation-options.cjs')

const projectRoot = path.join(__dirname, '..')
const chunkPath = path.join(projectRoot, 'out', 'main', 'chunks', 'license-core.js')
const manifestPath = path.join(projectRoot, 'out', 'main', 'license-core.obfuscated.json')

function fail(message) {
  console.error(`[obfuscate-license] ${message}`)
  process.exit(1)
}

if (!existsSync(chunkPath)) {
  fail(
    `مفيش ${path.relative(projectRoot, chunkPath)} — موديول الترخيص مش في chunk منفصل. ` +
      'اتأكد من manualChunks في electron.vite.config.ts قبل ما تعمل build.'
  )
}

const original = readFileSync(chunkPath, 'utf8')
if (!original.includes('ALLAM-') && !original.includes('getMachineFingerprint')) {
  fail('الـchunk مش فيه كود الترخيص المتوقع — وقفنا عشان ما نشوّشش الملف الغلط.')
}

const started = Date.now()
const result = JavaScriptObfuscator.obfuscate(original, options)
const obfuscated = result.getObfuscatedCode()

if (!obfuscated || obfuscated.length < original.length / 4) {
  fail('ناتج التشويش أصغر من المتوقع بكتير — ممكن يكون الملف فاضي أو التشويش فشل.')
}

// بنكتب النسخة المشوّشة في ملف مؤقت الأول، ونجرّبها، وبعدين نستبدل الأصل.
// كده لو التشويش كسر حاجة، البناء بيفشل ومفيش ملف نص-مشوّش بيفضل في المخرجات.
const tempPath = `${chunkPath}.obf.tmp.js`
writeFileSync(tempPath, obfuscated, 'utf8')

// فحص إن الموديول المشوّش لسه بيفتح وبيرجّع بصمة جهاز سليمة.
// الموديول ده معتمد على Node بس (crypto/child_process/fs/os) + ثوابت مشتركة،
// فممكن نجرّبه مباشرة في Node من غير Electron.
try {
  const fingerprint = execFileSync(
    process.execPath,
    [
      '-e',
      `const os = require('os'), fs = require('fs'), path = require('path');` +
        `const m = require(${JSON.stringify(tempPath)});` +
        `if (typeof m.getMachineFingerprint !== 'function') { console.error('missing getMachineFingerprint'); process.exit(3) }` +
        `const fp = m.getMachineFingerprint();` +
        `if (!/^ALLAM-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(fp)) { console.error('bad fingerprint: ' + fp); process.exit(2) }` +
        // التجربة والتحقق من الترخيص لازم يفضلوا شغالين بعد التشويش
        `const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obf-license-'));` +
        `const trial = m.loadLicenseOrStartTrial(path.join(dir, 'license.lic'), path.join(dir, 'trial.json'), 14);` +
        `if (trial.status !== 'trial' || trial.allowed !== true) { console.error('trial broken: ' + JSON.stringify(trial)); process.exit(4) }` +
        `const forged = JSON.stringify({ payload: { customerName: 'x', machineFingerprint: fp, issuedAt: '2026-12-20', expiresAt: '2099-12-31' }, signatureBase64: 'AAAA' });` +
        `const bad = m.saveAndVerifyLicenseFile(path.join(dir, 'forged.lic'), forged);` +
        `if (bad.status !== 'invalid_signature') { console.error('signature check broken: ' + JSON.stringify(bad)); process.exit(5) }` +
        `fs.rmSync(dir, { recursive: true, force: true });` +
        `process.stdout.write(fp)`
    ],
    { encoding: 'utf8', timeout: 30000 }
  ).trim()
  console.log(`[obfuscate-license] النسخة المشوّشة بتشتغل — بصمة اختبار: ${fingerprint}`)
} catch (error) {
  rmSync(tempPath, { force: true })
  fail(`التشويش كسر الموديول: ${error instanceof Error ? error.message : String(error)}`)
}

renameSync(tempPath, chunkPath)

const sha256 = createHash('sha256').update(readFileSync(chunkPath)).digest('hex')
const manifest = {
  file: path.relative(projectRoot, chunkPath),
  originalBytes: Buffer.byteLength(original),
  obfuscatedBytes: statSync(chunkPath).size,
  sha256,
  options,
  builtAt: new Date().toISOString()
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')

console.log(
  `[obfuscate-license] ${manifest.file}: ${manifest.originalBytes} → ${manifest.obfuscatedBytes} بايت ` +
    `في ${Date.now() - started}ms (sha256 ${sha256.slice(0, 12)}…)`
)
