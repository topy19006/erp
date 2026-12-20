import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { generateKeyPairSync, sign } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  canonicalLicensePayload,
  importBundledLicense,
  importBundledLicenseWithDiagnostics,
  type LicensePayload
} from '../src/main/services/license'
import { bundledLicenseDirs } from '../src/main/services/licenseDirs'

/**
 * الترخيص المدموج مع النسخة لازم يتقرأ على أي نظام وأي شكل تثبيت.
 *
 * العطل الحقيقي اللي الكيس ده بيمنعه: على ويندوز البرنامج فتح على شاشة التفعيل
 * رغم إن `license.lic` موجود جنب الـexe — لأن البحث كان بيدوّر في
 * `process.resourcesPath` وبس، والنسخة المحمولة بتشغّل البرنامج من مكان تاني.
 */

const KEYS = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})

function signedLicense(
  payload: Partial<LicensePayload> = {},
  privateKey = KEYS.privateKey
): string {
  const full: LicensePayload = {
    customerName: 'مصنع علام للمنسوجات',
    machineFingerprint: '*',
    issuedAt: '2026-01-01',
    expiresAt: '2099-12-31',
    graceDays: 0,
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

let root = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'allam-bundled-license-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('importBundledLicense — قراءة الترخيص المدموج', () => {
  it('بيلاقي license.lic في مجلد فيه مسافات وحروف عربية (زي سطح مكتب المستخدم)', () => {
    const desktop = join(root, 'Users', 'Muhammad Allam', 'Desktop', 'ALLAM-ERP-owner', 'AllamTextileERP', 'resources')
    mkdirSync(desktop, { recursive: true })
    writeFileSync(join(desktop, 'license.lic'), signedLicense(), 'utf8')
    const licensePath = join(root, 'userData', 'license.lic')

    const status = importBundledLicense(licensePath, [join(root, 'nope'), desktop], 0, KEYS.publicKey)

    expect(status?.allowed).toBe(true)
    expect(status?.status).toBe('valid')
    expect(existsSync(licensePath)).toBe(true)
    expect(readFileSync(licensePath, 'utf8')).toContain('"machineFingerprint"')
  })

  it('بيجرّب كل المسارات بالترتيب ويسجّل سبب رفض كل واحد', () => {
    const withBad = join(root, 'bad')
    const withGood = join(root, 'good')
    const missing = join(root, 'missing')
    mkdirSync(withBad, { recursive: true })
    mkdirSync(withGood, { recursive: true })
    // ترخيص موقّع بمفتاح تاني = مرفوض، مش «مش موجود»
    const otherKeys = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    writeFileSync(join(withBad, 'license.lic'), signedLicense({}, otherKeys.privateKey), 'utf8')
    writeFileSync(join(withGood, 'license.lic'), signedLicense(), 'utf8')

    const result = importBundledLicenseWithDiagnostics(
      join(root, 'userData', 'license.lic'),
      [missing, withBad, withGood],
      0,
      KEYS.publicKey
    )

    expect(result.status?.allowed).toBe(true)
    expect(result.attempts.map((a) => a.outcome)).toEqual(['missing', 'rejected', 'imported'])
    expect(result.attempts[1]?.status).toBe('invalid_signature')
    expect(result.attempts[2]?.found).toBe(true)
  })

  it('ترخيص متثبت أصلاً ما بيتلمسش', () => {
    const installed = join(root, 'userData', 'license.lic')
    mkdirSync(join(root, 'userData'), { recursive: true })
    writeFileSync(installed, signedLicense(), 'utf8')

    const result = importBundledLicenseWithDiagnostics(installed, [root], 0, KEYS.publicKey)

    expect(result.alreadyInstalled).toBe(true)
    expect(result.status).toBeNull()
    expect(result.attempts).toHaveLength(0)
  })

  it('ملف موجود بس مش مقروء بيتسجّل unreadable مش missing', () => {
    // مجلد باسم license.lic: موجود في نظام الملفات بس مش ملف
    const weird = join(root, 'weird')
    mkdirSync(join(weird, 'license.lic'), { recursive: true })

    const result = importBundledLicenseWithDiagnostics(
      join(root, 'userData', 'license.lic'),
      [weird],
      0,
      KEYS.publicKey
    )

    expect(result.status).toBeNull()
    expect(result.attempts[0]).toMatchObject({ found: true, outcome: 'unreadable' })
  })
})

describe('bundledLicenseDirs — كل أماكن الترخيص المحتملة', () => {
  it('بيجرّب مجلد الموارد ومجلد الـexe ومجلد النسخة المحمولة والـcwd', () => {
    const dirs = bundledLicenseDirs({
      PORTABLE_EXECUTABLE_DIR: '/home/mohamed/Desktop/ALLAM-ERP-owner'
    } as NodeJS.ProcessEnv)

    expect(dirs.length).toBeGreaterThan(0)
    expect(dirs).toContain('/home/mohamed/Desktop/ALLAM-ERP-owner')
    expect(dirs).toContain(process.cwd())
    expect(dirs).toContain(join(process.cwd(), 'resources'))
    // resourcesPath متاح جوه electron — في الاختبارات ممكن يكون فاضي
    if (process.resourcesPath) expect(dirs).toContain(process.resourcesPath)
    // كل المسارات نصية ومش فاضية
    expect(dirs.every((d) => typeof d === 'string' && d.trim().length > 0)).toBe(true)
  })

  it('بيتجاهل المسافات الزايدة في متغير البيئة', () => {
    const dirs = bundledLicenseDirs({ PORTABLE_EXECUTABLE_DIR: '   ' } as NodeJS.ProcessEnv)
    expect(dirs).not.toContain('   ')
  })
})
