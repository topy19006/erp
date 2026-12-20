/**
 * يولّد زوج مفاتيح Ed25519 مؤقت للاختبار الآلي (مش مفتاح البرنامج الحقيقي).
 *   npx tsx tools/license-maker/tests/make-test-key.ts <out-dir>
 */
import { generateKeyPairSync } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'

const outDir = resolve(process.argv[2] || '.')
mkdirSync(outDir, { recursive: true })
const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})
writeFileSync(join(outDir, 'test-private.pem'), privateKey, 'utf8')
writeFileSync(join(outDir, 'test-public.pem'), publicKey, 'utf8')
console.log(JSON.stringify({ ok: true, dir: outDir }))
