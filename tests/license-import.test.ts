import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generateKeyPairSync, sign } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  ANY_MACHINE_FINGERPRINT,
  canonicalLicensePayload,
  importBundledLicense,
  verifyLicenseContent,
  type LicensePayload
} from '@main/services/license'

let dir = ''
let installDir = ''
let licensePath = ''
let privateKey = ''
let publicKey = ''

function signed(payload: Partial<LicensePayload> = {}): string {
  const full: LicensePayload = {
    customerName: 'مصنع علام للمنسوجات',
    machineFingerprint: ANY_MACHINE_FINGERPRINT,
    issuedAt: '2026-12-20',
    expiresAt: '2099-12-31',
    graceDays: 7,
    edition: 'owner',
    ...payload
  }
  const signatureBase64 = sign(
    null,
    Buffer.from(canonicalLicensePayload(full), 'utf8'),
    privateKey
  ).toString('base64')
  return JSON.stringify({ payload: full, signatureBase64 })
}

beforeEach(() => {
  const keys = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
  publicKey = keys.publicKey
  privateKey = keys.privateKey
  dir = mkdtempSync(join(tmpdir(), 'allam-import-'))
  installDir = join(dir, 'install')
  mkdirSync(installDir, { recursive: true })
  licensePath = join(dir, 'userData', 'license.lic')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('ترخيص المالك اللي بييجي مع التثبيت', () => {
  it('بصمة * بتشتغل على أي جهاز', () => {
    const content = signed()
    const first = verifyLicenseContent(content, {
      machineFingerprint: 'ALLAM-1111-2222-3333-4444',
      publicKeyPem: publicKey
    })
    const second = verifyLicenseContent(content, {
      machineFingerprint: 'ALLAM-9999-8888-7777-6666',
      publicKeyPem: publicKey
    })
    expect(first.allowed).toBe(true)
    expect(second.allowed).toBe(true)
  })

  it('أي تعديل في الملف بيلغي التوقيع', () => {
    const content = signed().replace('مصنع علام للمنسوجات', 'مصنع تاني')
    const status = verifyLicenseContent(content, {
      machineFingerprint: 'ALLAM-1111-2222-3333-4444',
      publicKeyPem: publicKey
    })
    expect(status.status).toBe('invalid_signature')
  })

  it('أول تشغيل: بيلاقي license.lic في مجلد التثبيت وينسخه ويفعّل', () => {
    writeFileSync(join(installDir, 'license.lic'), signed(), 'utf8')
    const status = importBundledLicense(licensePath, [installDir], 7, publicKey)
    expect(status?.allowed).toBe(true)
    expect(existsSync(licensePath)).toBe(true)
    expect(readFileSync(licensePath, 'utf8')).toContain('مصنع علام للمنسوجات')
  })

  it('ملف مش موقّع أو متعدّل مش بيتقبل ومش بيتنسخ', () => {
    writeFileSync(join(installDir, 'license.lic'), '{"payload":{},"signatureBase64":"x"}', 'utf8')
    const status = importBundledLicense(licensePath, [installDir], 7, publicKey)
    expect(status).toBeNull()
    expect(existsSync(licensePath)).toBe(false)
  })

  it('لو فيه ترخيص أصلًا مش بنستورد حاجة تانية', () => {
    writeFileSync(join(installDir, 'license.lic'), signed(), 'utf8')
    mkdirSync(join(dir, 'userData'), { recursive: true })
    writeFileSync(licensePath, 'existing', 'utf8')
    expect(importBundledLicense(licensePath, [installDir], 7, publicKey)).toBeNull()
    expect(readFileSync(licensePath, 'utf8')).toBe('existing')
  })
})
