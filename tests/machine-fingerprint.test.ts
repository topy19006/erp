import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { generateKeyPairSync, sign } from 'crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  UNKNOWN_PART,
  buildFingerprint,
  computeHardwareFingerprint,
  computeLegacyFingerprint,
  getMachineFingerprint,
  isSameMachine,
  normalizeSerial,
  parseFingerprint,
  readMachineIdentityFile,
  resolveMachineIdentity,
  type FingerprintParts
} from '@main/services/machineFingerprint'
import { canonicalLicensePayload, verifyLicenseContent } from '@main/services/license'

const BASE: FingerprintParts = { board: 'A1B2C', disk: 'D3E4F', mac: '0A1B2' }

function variant(overrides: Partial<FingerprintParts>): FingerprintParts {
  return { ...BASE, ...overrides }
}

function signLicenseFor(payloadFingerprint: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
  const payload = {
    customerName: 'مصنع اختبار',
    machineFingerprint: payloadFingerprint,
    issuedAt: '2026-12-20',
    expiresAt: '2099-12-31',
    graceDays: 7,
    edition: 'standard'
  }
  const signature = sign(null, Buffer.from(canonicalLicensePayload(payload), 'utf8'), privateKey)
  return {
    publicKeyPem: publicKey,
    raw: JSON.stringify({ payload, signatureBase64: signature.toString('base64') })
  }
}

describe('بصمة الجهاز المركّبة', () => {
  it('بصمة الجهاز بالصيغة اللي سيرفر التراخيص بيفهمها', () => {
    const { fingerprint, parts } = computeHardwareFingerprint()
    expect(fingerprint).toMatch(/^ALLAM-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)
    // سيرفر التراخيص: normalizeFingerprint
    expect(fingerprint).toMatch(/^[A-Z0-9-]{8,64}$/)
    // سيرفر التراخيص: parseExpectedFingerprint (بصمة متوقعة في إنشاء العميل)
    expect(fingerprint.replace(/-/g, '')).toMatch(/^ALLAM[0-9A-F]{16}$/)
    // أجزاء مقروءة
    expect(parseFingerprint(fingerprint)).toEqual(parts)
    for (const value of Object.values(parts)) {
      expect(value).toMatch(/^[0-9A-F]{5}$/)
    }
  })

  it('نفس البصمة في كل نداء (الكاش)', () => {
    expect(getMachineFingerprint()).toBe(getMachineFingerprint())
    expect(computeHardwareFingerprint().fingerprint).toBe(getMachineFingerprint())
  })

  it('البصمة القديمة لسه بنفس الشكل القديم — عشان نتعرف على الأجهزة القديمة', () => {
    const legacy = computeLegacyFingerprint()
    expect(legacy).toMatch(/^ALLAM-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)
    // مش بنفس صيغة البصمة الجديدة (خانة الإصدار) في الأغلب
    expect(legacy).not.toBe(computeHardwareFingerprint().fingerprint)
  })

  it('تطبيع السيريالات: مسافات وحروف صغيرة وقيم وهمية', () => {
    expect(normalizeSerial('  ab-12 cd  ')).toBe('AB-12CD')
    expect(normalizeSerial('To be filled by O.E.M.')).toBe('')
    expect(normalizeSerial('Default string')).toBe('')
    expect(normalizeSerial('0000000000')).toBe('')
    expect(normalizeSerial('')).toBe('')
    expect(normalizeSerial(null)).toBe('')
    expect(normalizeSerial(123 as unknown as string)).toBe('')
  })
})

describe('التسامح الجزئي: قطعة واحدة تتغير مش مشكلة، اتنين لأ', () => {
  const original = buildFingerprint(BASE)

  it('نفس الجهاز', () => {
    expect(isSameMachine(original, buildFingerprint(BASE))).toBe(true)
  })

  it('اللوحة اتغيرت لوحدها = نفس الجهاز', () => {
    expect(isSameMachine(original, buildFingerprint(variant({ board: '99999' })))).toBe(true)
  })

  it('الهارد اتغير لوحده = نفس الجهاز', () => {
    expect(isSameMachine(original, buildFingerprint(variant({ disk: '11111' })))).toBe(true)
  })

  it('الماك اتغير لوحده = نفس الجهاز (كارت شبكة جديد)', () => {
    expect(isSameMachine(original, buildFingerprint(variant({ mac: '22222' })))).toBe(true)
  })

  it('قطعتين اتغيروا = جهاز جديد', () => {
    expect(isSameMachine(original, buildFingerprint(variant({ board: '99999', mac: '22222' })))).toBe(
      false
    )
    expect(isSameMachine(original, buildFingerprint(variant({ disk: '11111', mac: '22222' })))).toBe(
      false
    )
  })

  it('التلاتة اتغيروا = جهاز جديد', () => {
    expect(
      isSameMachine(original, buildFingerprint({ board: '99999', disk: '11111', mac: '22222' }))
    ).toBe(false)
  })

  it('البصمة القديمة (قطعة واحدة) بتتقارن بالمطابقة الكاملة بس', () => {
    const legacy = 'ALLAM-33D4-EE97-DA0B-12BD'
    expect(parseFingerprint(legacy)).toBeNull()
    expect(isSameMachine(legacy, legacy)).toBe(true)
    expect(isSameMachine(legacy, 'ALLAM-33D4-EE97-DA0B-12BE')).toBe(false)
    expect(isSameMachine(legacy, original)).toBe(false)
  })

  it('قطعة مش مقروءة مش بتتحسب في التسامح', () => {
    const partiallyUnknown = buildFingerprint({ board: UNKNOWN_PART, disk: 'D3E4F', mac: '0A1B2' })
    // الماك اتغير واللوحة مش مقروءة: قطعة واحدة قابلة للمقارنة واتغيرت → جهاز تاني
    expect(isSameMachine(partiallyUnknown, buildFingerprint({ board: UNKNOWN_PART, disk: 'D3E4F', mac: 'FFFFF' }))).toBe(
      false
    )
    // الهارد بس اتغير واللوحة مش مقروءة → القطعة الوحيدة المعروفة مطابقة → نفس الجهاز
    expect(isSameMachine(partiallyUnknown, buildFingerprint({ board: UNKNOWN_PART, disk: 'D3E4F', mac: '0A1B2' }))).toBe(
      true
    )
  })

  it('بصمة فاضية أو غريبة مرفوضة', () => {
    expect(isSameMachine('', original)).toBe(false)
    expect(isSameMachine(original, '')).toBe(false)
    expect(isSameMachine('garbage', 'garbage')).toBe(true)
    expect(isSameMachine('garbage', original)).toBe(false)
  })
})

describe('هوية الجهاز المحفوظة (machine-id.json)', () => {
  let dir: string
  let anchorPath: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'allam-machine-'))
    anchorPath = join(dir, 'machine-id.json')
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const current = { fingerprint: buildFingerprint(BASE), parts: BASE }

  it('أول تشغيل بيكتب ملف الهوية بالبصمة الجديدة', () => {
    const identity = resolveMachineIdentity({ anchorPath, current })
    expect(identity.source).toBe('fresh')
    expect(identity.fingerprint).toBe(current.fingerprint)
    expect(existsSync(anchorPath)).toBe(true)
    const anchor = readMachineIdentityFile(anchorPath)
    expect(anchor?.fingerprint).toBe(current.fingerprint)
    expect(anchor?.parts).toEqual(BASE)
  })

  it('الجهاز اللي اشتغل قبل التحديث بيتبنّى بصمته القديمة', () => {
    const legacy = computeLegacyFingerprint()
    const identity = resolveMachineIdentity({
      anchorPath,
      current,
      legacyFingerprint: legacy,
      legacyProbe: () => true
    })
    expect(identity.source).toBe('legacy')
    expect(identity.fingerprint).toBe(legacy)
    expect(readMachineIdentityFile(anchorPath)?.fingerprint).toBe(legacy)
  })

  it('من غير دليل على نسخة قديمة: بصمة جديدة', () => {
    const identity = resolveMachineIdentity({
      anchorPath,
      current,
      legacyFingerprint: computeLegacyFingerprint(),
      legacyProbe: () => false
    })
    expect(identity.source).toBe('fresh')
  })

  it('لو البروب رمى استثناء بنكمل بهوية جديدة', () => {
    const identity = resolveMachineIdentity({
      anchorPath,
      current,
      legacyProbe: () => {
        throw new Error('boom')
      }
    })
    expect(identity.source).toBe('fresh')
  })

  it('تغيير قطعة واحدة: الهوية بتفضل زي ما هي', () => {
    resolveMachineIdentity({ anchorPath, current })
    const afterDiskSwap = { fingerprint: buildFingerprint(variant({ disk: 'AAAAA' })), parts: variant({ disk: 'AAAAA' }) }
    const identity = resolveMachineIdentity({ anchorPath, current: afterDiskSwap })
    expect(identity.source).toBe('tolerant')
    expect(identity.fingerprint).toBe(current.fingerprint)
    expect(readMachineIdentityFile(anchorPath)?.fingerprint).toBe(current.fingerprint)
  })

  it('تغيير قطعتين: هوية جديدة ومحتاج تفعيل', () => {
    resolveMachineIdentity({ anchorPath, current })
    const newBoard = variant({ board: 'BBBBB', mac: 'CCCCC' })
    const identity = resolveMachineIdentity({
      anchorPath,
      current: { fingerprint: buildFingerprint(newBoard), parts: newBoard }
    })
    expect(identity.source).toBe('rotated')
    expect(identity.fingerprint).toBe(buildFingerprint(newBoard))
    expect(readMachineIdentityFile(anchorPath)?.fingerprint).toBe(buildFingerprint(newBoard))
  })

  it('ملف هوية تالف بيتعامل معاه كأنه مش موجود', () => {
    writeFileSync(anchorPath, '{not json', 'utf8')
    const identity = resolveMachineIdentity({ anchorPath, current })
    expect(identity.source).toBe('fresh')
    expect(readMachineIdentityFile(anchorPath)?.fingerprint).toBe(current.fingerprint)
  })

  it('من غير مسار هوية: البصمة الحالية زي ما هي', () => {
    const identity = resolveMachineIdentity({ anchorPath: null, current })
    expect(identity.fingerprint).toBe(current.fingerprint)
    expect(identity.anchorPath).toBeNull()
  })
})

describe('الترخيص الموقّع مع البصمة المركّبة', () => {
  const machineFingerprint = buildFingerprint(BASE)

  it('ترخيص مربوط بنفس الجهاز بيتقبل', () => {
    const { raw, publicKeyPem } = signLicenseFor(machineFingerprint)
    const status = verifyLicenseContent(raw, { machineFingerprint, publicKeyPem })
    expect(status.allowed).toBe(true)
    expect(status.status).toBe('valid')
  })

  it('ترخيص اتغير فيه قطعة واحدة (هارد جديد) لسه بيتقبل', () => {
    const { raw, publicKeyPem } = signLicenseFor(machineFingerprint)
    const status = verifyLicenseContent(raw, {
      machineFingerprint: buildFingerprint(variant({ disk: 'BBBBB' })),
      publicKeyPem
    })
    expect(status.allowed).toBe(true)
  })

  it('ترخيص على جهاز تاني (قطعتين مختلفين) بيترفض', () => {
    const { raw, publicKeyPem } = signLicenseFor(machineFingerprint)
    const status = verifyLicenseContent(raw, {
      machineFingerprint: buildFingerprint({ board: '99999', disk: '88888', mac: '77777' }),
      publicKeyPem
    })
    expect(status.allowed).toBe(false)
    expect(status.status).toBe('hardware_mismatch')
  })

  it('ترخيص قديم (بصمة قطعة واحدة) على جهاز جديد بيترفض', () => {
    const legacy = 'ALLAM-33D4-EE97-DA0B-12BD'
    const { raw, publicKeyPem } = signLicenseFor(legacy)
    const status = verifyLicenseContent(raw, { machineFingerprint, publicKeyPem })
    expect(status.allowed).toBe(false)
    expect(status.status).toBe('hardware_mismatch')
  })

  it('التوقيع الغلط لسه بيترفض قبل أي كلام عن البصمة', () => {
    const { raw } = signLicenseFor(machineFingerprint)
    const other = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    const status = verifyLicenseContent(raw, {
      machineFingerprint,
      publicKeyPem: other.publicKey
    })
    expect(status.status).toBe('invalid_signature')
  })
})
