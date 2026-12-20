#!/usr/bin/env node
/**
 * توليد أسرار سيرفر التراخيص مرة واحدة.
 *
 *   node cloud/scripts/init-secrets.mjs --out-dir /workspace/allam-license-keys
 *
 * بيطلع:
 *   private.pem      مفتاح التوقيع الخاص (سر — بره الريبو، وميتطبعش على الشاشة)
 *   public.pem       المفتاح العام اللي بيتحط في البرنامج
 *   admin-password.txt  كلمة سر لوحة الإدارة (تتقرأ مرة وتتحفظ)
 *   cloud/.dev.vars  ملف الأسرار للتشغيل المحلي (مستثنى في .gitignore)
 *
 * المفتاح الخاص بيفضل على الجهاز/السيرفر، وبس الـpublic بيتنشر.
 */
import { generateKeyPairSync, randomBytes, createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { resolve, join } from 'node:path'

function getArg(flag, fallback) {
  const index = process.argv.indexOf(flag)
  return index === -1 ? fallback : process.argv[index + 1]
}

const outDir = resolve(getArg('--out-dir', './license-keys'))
const devVarsPath = resolve(getArg('--dev-vars', join(process.cwd(), 'cloud', '.dev.vars')))

mkdirSync(outDir, { recursive: true })

const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})

writeFileSync(join(outDir, 'public.pem'), publicKey, 'utf8')
writeFileSync(join(outDir, 'private.pem'), privateKey, { encoding: 'utf8', mode: 0o600 })
chmodSync(join(outDir, 'private.pem'), 0o600)

const apiKey = randomBytes(24).toString('hex')
const sessionSecret = randomBytes(32).toString('hex')
const adminPassword = randomBytes(18).toString('base64url')
const salt = randomBytes(12).toString('hex')
const adminHash = `${salt}:${createHash('sha256').update(`${salt}:${adminPassword}`).digest('hex')}`

writeFileSync(join(outDir, 'admin-password.txt'), `${adminPassword}\n`, {
  encoding: 'utf8',
  mode: 0o600
})
writeFileSync(join(outDir, 'api-key.txt'), `${apiKey}\n`, { encoding: 'utf8', mode: 0o600 })

const privateKeyOneLine = privateKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')

const devVars = [
  `API_KEY="${apiKey}"`,
  `ADMIN_PASSWORD_HASH="${adminHash}"`,
  `SESSION_SECRET="${sessionSecret}"`,
  `LICENSE_PRIVATE_KEY="${privateKeyOneLine}"`,
  ''
].join('\n')
writeFileSync(devVarsPath, devVars, 'utf8')

console.log('تم توليد الأسرار.')
console.log('')
console.log('المفتاح العام (بيتحط في src/main/services/license.ts):')
console.log(publicKey.trim())
console.log('')
console.log(`المفتاح الخاص: ${join(outDir, 'private.pem')}  (سر — ميتحطش في الريبو)`)
console.log(`كلمة سر اللوحة: ${join(outDir, 'admin-password.txt')}`)
console.log(`مفتاح البرنامج (API_KEY): ${join(outDir, 'api-key.txt')}`)
console.log(`ملف أسرار التطوير المحلي: ${devVarsPath}`)
