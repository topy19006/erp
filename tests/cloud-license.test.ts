import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { generateKeyPairSync } from 'crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'
import { tmpdir } from 'os'
import { createApp } from '../cloud/src/app'
import {
  adminAttention,
  adminCreateLicense,
  adminExtend,
  adminSetFeatures,
  adminLicenseDetail,
  adminSetFingerprint,
  adminStats,
  adminSetStatus
} from '../cloud/src/admin'
import type { Env } from '../cloud/src/handlers'
import { canonicalLicensePayload, signLicense, verifyLicense } from '../cloud/src/license'

const testKeys = vi.hoisted(() => ({ publicKey: '', privateKey: '' }))

vi.mock('@main/services/license', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/services/license')>()
  return {
    ...actual,
    loadLicenseFromFile: (licenseFilePath: string, defaultGraceDays = 7) => {
      if (!existsSync(licenseFilePath)) {
        return {
          status: 'missing',
          allowed: false,
          machineFingerprint: actual.getMachineFingerprint(),
          messageKey: 'license.status.missing'
        }
      }
      return actual.verifyLicenseContent(readFileSync(licenseFilePath, 'utf8'), {
        machineFingerprint: actual.getMachineFingerprint(),
        publicKeyPem: testKeys.publicKey,
        defaultGraceDays
      })
    },
    saveAndVerifyLicenseFile: (licenseFilePath: string, rawJson: string, defaultGraceDays = 7) => {
      const status = actual.verifyLicenseContent(rawJson, {
        machineFingerprint: actual.getMachineFingerprint(),
        publicKeyPem: testKeys.publicKey,
        defaultGraceDays
      })
      if (status.allowed) {
        mkdirSync(dirname(licenseFilePath), { recursive: true })
        writeFileSync(licenseFilePath, rawJson, 'utf8')
      }
      return status
    }
  }
})

import {
  canonicalLicensePayload as appCanonical,
  getMachineFingerprint,
  verifyLicenseContent
} from '@main/services/license'
import {
  activateWithCode,
  clearPlansCache,
  cloudStatePath,
  getLicensePlans,
  readCloudState,
  resolveCloudLicenseStatus
} from '@main/services/cloudLicense'
import { LICENSE_CLIENT_KEY } from '@shared/licenseConfig'
import { TestD1 } from './stubs/d1'
import { sha256Hex } from '../cloud/src/auth'

const SCHEMA = [
  readFileSync(join(__dirname, '..', 'cloud', 'migrations', '0001_init.sql'), 'utf8'),
  readFileSync(join(__dirname, '..', 'cloud', 'migrations', '0002_license_plan_lock_price.sql'), 'utf8'),
  readFileSync(join(__dirname, '..', 'cloud', 'migrations', '0003_plan_catalog.sql'), 'utf8'),
  readFileSync(join(__dirname, '..', 'cloud', 'migrations', '0004_trial_grants.sql'), 'utf8'),
  readFileSync(join(__dirname, '..', 'cloud', 'migrations', '0005_license_features.sql'), 'utf8')
].join('\n')
const PANEL = readFileSync(join(__dirname, '..', 'cloud', 'public', 'index.html'), 'utf8')
const ADMIN_PASSWORD = 'test-owner-password'

const DAY_MS = 24 * 60 * 60 * 1000

interface Harness {
  env: Env
  publicKey: string
  privateKey: string
  app: ReturnType<typeof createApp>
  dir: string
  licensePath: string
}

let harness: Harness

async function makeHarness(): Promise<Harness> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
  testKeys.publicKey = publicKey
  testKeys.privateKey = privateKey
  const salt = 'testsalt'
  const env: Env = {
    DB: new TestD1(SCHEMA),
    API_KEY: LICENSE_CLIENT_KEY,
    ADMIN_PASSWORD_HASH: `${salt}:${await sha256Hex(`${salt}:${ADMIN_PASSWORD}`)}`,
    SESSION_SECRET: 'test-session-secret',
    LICENSE_PRIVATE_KEY: privateKey
  }
  const dir = mkdtempSync(join(tmpdir(), 'allam-cloud-'))
  return {
    env,
    publicKey,
    privateKey,
    app: createApp({ panelHtml: PANEL }),
    dir,
    licensePath: join(dir, 'license.lic')
  }
}

const meta = () => ({ now: new Date(), ip: '127.0.0.1' })

async function call(path: string, body?: Record<string, unknown>, headers: Record<string, string> = {}) {
  const response = await harness.app.handle(
    new Request(`http://license.test${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': LICENSE_CLIENT_KEY, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    harness.env
  )
  const text = await response.text()
  let parsed: Record<string, unknown> = {}
  try {
    parsed = JSON.parse(text) as Record<string, unknown>
  } catch {
    parsed = { raw: text }
  }
  return { status: response.status, body: parsed, headers: response.headers }
}

async function createLicense(overrides: Partial<{
  customerName: string
  kind: string
  days: number
  maxDevices: number
}> = {}) {
  const result = await adminCreateLicense(
    harness.env,
    {
      customerName: overrides.customerName ?? 'مصنع النور',
      kind: overrides.kind ?? 'annual',
      days: overrides.days ?? 365,
      maxDevices: overrides.maxDevices ?? 1,
      contact: '01000000000'
    },
    meta()
  )
  const license = (result.body as unknown as { license: { id: string; code: string; expiresAt: string } }).license
  return license
}

function mockFetchToServer(): void {
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    harness.app.handle(new Request(url, init), harness.env)
  )
}

beforeEach(async () => {
  harness = await makeHarness()
})

afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(harness.dir, { recursive: true, force: true })
})

describe('صيغة الترخيص بين السيرفر والبرنامج', () => {
  it('السيرفر بيبني نفس السلسلة اللي البرنامج بيوقّع عليها بالحرف', () => {
    const payload = {
      customerName: 'مصنع النور',
      machineFingerprint: 'ALLAM-1111-2222-3333-4444',
      issuedAt: '2026-12-20',
      expiresAt: '2027-12-20',
      graceDays: 7,
      edition: 'standard'
    }
    expect(canonicalLicensePayload(payload)).toBe(appCanonical(payload))
  })

  it('ترخيص موقّع من السيرفر بيتقبل في البرنامج', async () => {
    const fingerprint = 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    const signed = await signLicense(
      {
        customerName: 'مصنع النور',
        machineFingerprint: fingerprint,
        issuedAt: '2026-12-20',
        expiresAt: '2099-12-31',
        graceDays: 7,
        edition: 'standard'
      },
      harness.privateKey
    )
    const status = verifyLicenseContent(JSON.stringify(signed), {
      machineFingerprint: fingerprint,
      publicKeyPem: harness.publicKey
    })
    expect(status.allowed).toBe(true)
    expect(status.status).toBe('valid')
    expect(await verifyLicense(signed, harness.publicKey)).toBe(true)
  })
})

describe('التفعيل بكود', () => {
  it('كود صحيح بيرجّع ترخيص موقّع مربوط ببصمة الجهاز', async () => {
    const license = await createLicense()
    const response = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD',
      machineName: 'PC-FACTORY',
      appVersion: '1.0.0'
    })
    expect(response.status).toBe(200)
    expect(response.body.ok).toBe(true)
    const signed = response.body.license as unknown as Record<string, unknown>
    const status = verifyLicenseContent(JSON.stringify(signed), {
      machineFingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD',
      publicKeyPem: harness.publicKey
    })
    expect(status.allowed).toBe(true)
    expect(status.customerName).toBe('مصنع النور')
  })

  it('كود غلط بيترفض برسالة invalid_code', async () => {
    const response = await call('/v1/activate', {
      code: 'ALLAM-ZZZZ-ZZZZ-ZZZZ',
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(response.status).toBe(404)
    expect(response.body.error).toBe('invalid_code')
  })

  it('الكود بيقبل من غير شرطات ومن حروف صغيرة', async () => {
    const license = await createLicense()
    const messy = license.code.replace(/-/g, ' ').toLowerCase()
    const response = await call('/v1/activate', {
      code: messy,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(response.status).toBe(200)
  })

  it('نفس الجهاز بيعيد التفعيل من غير ما ياخد مكان جديد', async () => {
    const license = await createLicense({ maxDevices: 1 })
    const first = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    const second = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
  })

  it('جهاز تاني فوق الحد بيترفض بـdevice_limit', async () => {
    const license = await createLicense({ maxDevices: 1 })
    await call('/v1/activate', { code: license.code, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    const response = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-9999-8888-7777-6666'
    })
    expect(response.status).toBe(403)
    expect(response.body.error).toBe('device_limit')
  })

  it('طلب من غير مفتاح API بيترفض', async () => {
    const license = await createLicense()
    const response = await call(
      '/v1/activate',
      { code: license.code, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' },
      { 'x-api-key': 'wrong' }
    )
    expect(response.status).toBe(401)
  })

  it('بعد ٢٠ محاولة في الدقيقة بيرد 429', async () => {
    const license = await createLicense()
    let lastStatus = 0
    for (let i = 0; i < 25; i += 1) {
      const response = await call('/v1/activate', {
        code: license.code,
        fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
      })
      lastStatus = response.status
      if (lastStatus === 429) break
    }
    expect(lastStatus).toBe(429)
  })
})

describe('النبضة والإيقاف والتمديد', () => {
  it('النبضة بترجّع active وترخيص محدّث', async () => {
    const license = await createLicense()
    const activated = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    const heartbeat = await call('/v1/heartbeat', {
      licenseId: activated.body.licenseId,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(heartbeat.status).toBe(200)
    expect(heartbeat.body.status).toBe('active')
    expect(heartbeat.body.license).toBeTruthy()
  })

  it('إيقاف الترخيص من اللوحة بيوصل للعميل في النبضة', async () => {
    const license = await createLicense()
    await call('/v1/activate', { code: license.code, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    await adminSetStatus(harness.env, { id: license.id, status: 'suspended' }, meta())
    const heartbeat = await call('/v1/heartbeat', {
      licenseId: license.id,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(heartbeat.body.status).toBe('suspended')
    expect(heartbeat.body.license).toBeNull()
  })

  it('التمديد بيغيّر تاريخ الانتهاء اللي بيرجع في النبضة', async () => {
    const license = await createLicense({ days: 30 })
    await call('/v1/activate', { code: license.code, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    const extended = await adminExtend(harness.env, { id: license.id, days: 365 }, meta())
    expect(extended.status).toBe(200)
    const heartbeat = await call('/v1/heartbeat', {
      licenseId: license.id,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    const payload = (heartbeat.body.license as unknown as { payload: { expiresAt: string } }).payload
    expect(payload.expiresAt).toBe((extended.body as unknown as { expiresAt: string }).expiresAt)
  })

  it('جهاز مفكوك الربط بيترفض في النبضة', async () => {
    const license = await createLicense()
    await call('/v1/activate', { code: license.code, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    await call('/v1/deactivate', { licenseId: license.id, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    const heartbeat = await call('/v1/heartbeat', {
      licenseId: license.id,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(heartbeat.status).toBe(409)
    expect(heartbeat.body.error).toBe('device_deactivated')
  })

  it('فكّ الربط بيفتح مكان لجهاز جديد', async () => {
    const license = await createLicense({ maxDevices: 1 })
    await call('/v1/activate', { code: license.code, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    await call('/v1/deactivate', { licenseId: license.id, fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' })
    const response = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-9999-8888-7777-6666'
    })
    expect(response.status).toBe(200)
  })
})

describe('لوحة الإدارة', () => {
  it('بترفض الدخول بكلمة سر غلط وبتقبل الصح', async () => {
    const wrong = await call('/v1/admin/login', { password: 'nope' })
    expect(wrong.status).toBe(401)
    const right = await call('/v1/admin/login', { password: ADMIN_PASSWORD })
    expect(right.status).toBe(200)
    expect(right.headers.get('set-cookie')).toContain('allam_admin=')
  })

  it('الأوامر الإدارية محتاجة جلسة', async () => {
    const response = await call('/v1/admin/stats')
    expect(response.status).toBe(401)
  })

  it('الجلسة بتفتح الإحصائيات وقائمة العملاء', async () => {
    const login = await call('/v1/admin/login', { password: ADMIN_PASSWORD })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] as string
    await createLicense()
    const stats = await call('/v1/admin/stats', undefined, { cookie })
    expect(stats.status).toBe(200)
    expect((stats.body.stats as { total: number }).total).toBe(1)
    const list = await call('/v1/admin/licenses?q=النور', undefined, { cookie })
    expect((list.body.items as unknown[]).length).toBe(1)
  })

  it('التعديل الإداري من غير ترويسة CSRF بيترفض', async () => {
    const login = await call('/v1/admin/login', { password: ADMIN_PASSWORD })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] as string
    const response = await harness.app.handle(
      new Request('http://license.test/v1/admin/licenses', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ customerName: 'عميل' })
      }),
      harness.env
    )
    expect(response.status).toBe(403)
  })

  it('اللوحة بتتقدم كصفحة HTML', async () => {
    const response = await harness.app.handle(new Request('http://license.test/admin'), harness.env)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).toContain('لوحة تراخيص ALLAM')
  })
})

describe('توليد ملف ترخيص من اللوحة', () => {
  it('بيرجع .lic موقّع بيقبله البرنامج لنفس البصمة ويرفضه لغيرها', async () => {
    const login = await call('/v1/admin/login', { password: ADMIN_PASSWORD })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] as string
    const res = await call(
      '/v1/admin/license-file',
      {
        customerName: 'مصنع اللوحة',
        machineFingerprint: 'allam-9fd3-abb5-4961-1614',
        kind: 'annual',
        days: 365,
        graceDays: 7
      },
      { cookie, 'x-csrf': '1' }
    )
    expect(res.status).toBe(201)
    const body = res.body as {
      file: string
      fileName: string
      license: { fingerprint: string; expiresAt: string; code: string }
    }
    expect(body.license.fingerprint).toBe('ALLAM-9FD3-ABB5-4961-1614')
    expect(body.fileName).toContain('ALLAM-9FD3-ABB5-4961-1614')

    const ok = verifyLicenseContent(body.file, {
      machineFingerprint: 'ALLAM-9FD3-ABB5-4961-1614',
      publicKeyPem: harness.publicKey
    })
    expect(ok.status).toBe('valid')
    expect(ok.allowed).toBe(true)

    const other = verifyLicenseContent(body.file, {
      machineFingerprint: 'ALLAM-1111-2222-3333-4444',
      publicKeyPem: harness.publicKey
    })
    expect(other.status).toBe('hardware_mismatch')

    const list = await call('/v1/admin/licenses?q=اللوحة', undefined, { cookie })
    expect((list.body.items as unknown[]).length).toBe(1)
  })

  it('الترخيص الدائم من اللوحة تاريخه 2099-12-31', async () => {
    const login = await call('/v1/admin/login', { password: ADMIN_PASSWORD })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] as string
    const res = await call(
      '/v1/admin/license-file',
      {
        customerName: 'مصنع دائم',
        machineFingerprint: 'ALLAM-2222-3333-4444-5555',
        kind: 'perpetual'
      },
      { cookie, 'x-csrf': '1' }
    )
    expect(res.status).toBe(201)
    const body = res.body as { file: string; license: { expiresAt: string } }
    expect(body.license.expiresAt).toBe('2099-12-31')
    const parsed = JSON.parse(body.file) as { payload: { expiresAt: string } }
    expect(parsed.payload.expiresAt).toBe('2099-12-31')
    const ok = verifyLicenseContent(body.file, {
      machineFingerprint: 'ALLAM-2222-3333-4444-5555',
      publicKeyPem: harness.publicKey
    })
    expect(ok.status).toBe('valid')
  })

  it('بصمة بصيغة غلط بترفض من غير ما تتسجل', async () => {
    const login = await call('/v1/admin/login', { password: ADMIN_PASSWORD })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] as string
    const res = await call(
      '/v1/admin/license-file',
      { customerName: 'س', machineFingerprint: 'ALLAM-123' },
      { cookie, 'x-csrf': '1' }
    )
    expect(res.status).toBe(400)
    const list = await call('/v1/admin/licenses', undefined, { cookie })
    expect((list.body.items as unknown[]).length).toBe(0)
  })
})

describe('البرنامج: التفعيل السحابي والحالة', () => {
  it('تفعيل بكود بيحفظ الترخيص والحالة محليًا', async () => {
    mockFetchToServer()
    const license = await createLicense()
    const result = await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    expect(result.ok).toBe(true)
    expect(result.status?.allowed).toBe(true)
    expect(result.status?.customerName).toBe('مصنع النور')
    expect(existsSync(harness.licensePath)).toBe(true)
    const state = readCloudState(harness.licensePath)
    expect(state?.licenseId).toBe(license.id)
    expect(state?.serverStatus).toBe('active')
  })

  it('كود غلط بيرجع خطأ واضح من غير ما يكتب ملف', async () => {
    mockFetchToServer()
    const result = await activateWithCode({
      licensePath: harness.licensePath,
      code: 'ALLAM-ZZZZ-ZZZZ-ZZZZ',
      apiBase: 'http://license.test'
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('invalid_code')
    expect(existsSync(harness.licensePath)).toBe(false)
  })

  it('ترخيص موقّع بمفتاح تاني بيترفض قبل ما يتخزن', async () => {
    const other = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    const forged = await signLicense(
      {
        customerName: 'مزور',
        machineFingerprint: getMachineFingerprint(),
        issuedAt: '2026-12-20',
        expiresAt: '2099-12-31',
        graceDays: 7,
        edition: 'standard'
      },
      other.privateKey
    )
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ ok: true, licenseId: 'lic_x', kind: 'annual', license: forged }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    )
    const result = await activateWithCode({
      licensePath: harness.licensePath,
      code: 'ALLAM-AAAA-BBBB-CCCC',
      apiBase: 'http://license.test'
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('malformed_response')
    expect(existsSync(harness.licensePath)).toBe(false)
  })

  it('بعد التفعيل البرنامج بيفتح أوفلاين من غير نت', async () => {
    mockFetchToServer()
    const license = await createLicense()
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline')
    })
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7
    })
    expect(status?.allowed).toBe(true)
    expect(status?.status).toBe('valid')
  })

  it('الإيقاف بياخد مهلة سماح ٣ أيام وبعدها بيقفل', async () => {
    mockFetchToServer()
    const license = await createLicense()
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    await adminSetStatus(harness.env, { id: license.id, status: 'suspended' }, meta())

    // النبضة بتحصل بعد ٧ أيام من آخر اتصال — هنا بنقدّم الساعة عشان نشوف الإيقاف
    const duringGrace = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 8 * DAY_MS)
    })
    expect(duringGrace?.allowed).toBe(true)
    expect(duringGrace?.status).toBe('suspended_grace')
    expect(duringGrace?.graceDaysRemaining).toBeGreaterThan(0)

    const afterGrace = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 12 * DAY_MS)
    })
    expect(afterGrace?.allowed).toBe(false)
    expect(afterGrace?.status).toBe('suspended')
  })

  it('١٥ يوم من غير اتصال: البرنامج بيفتح قراءة فقط، ومش بيقفل (السيرفر مش موجود ≠ السيرفر رفض)', async () => {
    mockFetchToServer()
    const license = await createLicense()
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline')
    })
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 15 * DAY_MS)
    })
    expect(status?.allowed).toBe(true)
    expect(status?.status).toBe('offline_limited')
    expect(status?.readOnly).toBe(true)
  })

  it('سنة كاملة من غير اتصال: لسه بيفتح قراءة فقط ومش بيقفل', async () => {
    mockFetchToServer()
    const license = await createLicense()
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline')
    })
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 365 * DAY_MS)
    })
    expect(status?.allowed).toBe(true)
    expect(status?.status).toBe('offline_limited')
    expect(status?.readOnly).toBe(true)
    expect(status?.messageKey).toBe('license.status.offlineLimited')
  })

  it('فشل الشبكة وقت النبضة مش بيمسح الترخيص المحلي ولا بيقفل البرنامج', async () => {
    mockFetchToServer()
    const license = await createLicense()
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    vi.stubGlobal('fetch', async () => {
      throw new Error('ENOTFOUND')
    })
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 9 * DAY_MS)
    })
    expect(status?.allowed).toBe(true)
    expect(status?.status).toBe('offline_limited')
    expect(status?.readOnly).toBe(true)
    expect(existsSync(harness.licensePath)).toBe(true)
    expect(readCloudState(harness.licensePath)?.serverStatus).toBe('active')
  })

  it('الترخيص الدائم مش بيبعت نبضة خالص', async () => {
    mockFetchToServer()
    const license = await createLicense({ kind: 'perpetual', days: 0 })
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    const fetchSpy = vi.fn(async () => {
      throw new Error('must not be called')
    })
    vi.stubGlobal('fetch', fetchSpy)
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 400 * DAY_MS)
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(status?.allowed).toBe(true)
    expect(status?.status).toBe('valid')
  })

  it('التمديد بيوصل للبرنامج في أول نبضة', async () => {
    mockFetchToServer()
    const license = await createLicense({ days: 30 })
    await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    const extended = await adminExtend(harness.env, { id: license.id, days: 365 }, meta())
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7,
      now: new Date(Date.now() + 8 * DAY_MS)
    })
    expect(status?.allowed).toBe(true)
    expect(status?.expiresAt).toBe((extended.body as unknown as { expiresAt: string }).expiresAt)
  })

  it('من غير ترخيص سحابي بيرجع null عشان البرنامج يروح للنسخة التجريبية', async () => {
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7
    })
    expect(status).toBeNull()
  })

  it('ملف الترخيص الأوفلاين القديم لسه شغال كـfallback', () => {
    const fingerprint = getMachineFingerprint()
    expect(cloudStatePath(harness.licensePath).endsWith('cloud-license.json')).toBe(true)
    writeFileSync(
      harness.licensePath,
      JSON.stringify({
        payload: {
          customerName: 'x',
          machineFingerprint: fingerprint,
          issuedAt: '2026-12-20',
          expiresAt: '2099-12-31'
        },
        signatureBase64: 'bad'
      }),
      'utf8'
    )
    const status = verifyLicenseContent(readFileSync(harness.licensePath, 'utf8'), {
      machineFingerprint: fingerprint
    })
    expect(status.allowed).toBe(false)
    expect(status.status).toBe('invalid_signature')
  })
})

describe('قفل الكود على بصمة جهاز محددة', () => {
  const LOCKED = 'ALLAM-33D4-EE97-DA0B-12BD'

  async function createLocked(fingerprint: string | null = LOCKED) {
    const result = await adminCreateLicense(
      harness.env,
      {
        customerName: 'مصنع مقفول',
        kind: 'annual',
        days: 30,
        maxDevices: 1,
        expectedFingerprint: fingerprint
      },
      meta()
    )
    return (result.body as unknown as { license: { id: string; code: string } }).license
  }

  it('بصمة محددة: التفعيل من نفس البصمة بينجح', async () => {
    const license = await createLocked()
    const response = await call('/v1/activate', { code: license.code, fingerprint: LOCKED })
    expect(response.status).toBe(200)
    expect(response.body.ok).toBe(true)
  })

  it('بصمة محددة: جهاز تاني بيترفض fingerprint_mismatch', async () => {
    const license = await createLocked()
    const response = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-9999-8888-7777-6666'
    })
    expect(response.status).toBe(403)
    expect(response.body.error).toBe('fingerprint_mismatch')
  })

  it('محاولة الجهاز الغريب بتتسجل ببصمته في سجل الترخيص', async () => {
    const license = await createLocked()
    await call('/v1/activate', { code: license.code, fingerprint: 'ALLAM-9999-8888-7777-6666' })
    const detail = await adminLicenseDetail(harness.env, license.id)
    const log = (detail.body as unknown as { log: Array<Record<string, unknown>> }).log
    const mismatch = log.find((entry) => entry.reason === 'fingerprint_mismatch')
    expect(mismatch).toBeTruthy()
    expect(mismatch?.fingerprint).toBe('ALLAM-9999-8888-7777-6666')
  })

  it('من غير بصمة: أي جهاز بيفعّل زي الأول', async () => {
    const license = await createLocked(null)
    const response = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-1234-5678-9ABC-DEF0'
    })
    expect(response.status).toBe(200)
  })

  it('صيغة بصمة غلط بترفض عند إنشاء العميل', async () => {
    const result = await adminCreateLicense(
      harness.env,
      { customerName: 'غلط', kind: 'annual', days: 30, expectedFingerprint: 'ABC-123' },
      meta()
    )
    expect(result.status).toBe(400)
    expect((result.body as unknown as { error: string }).error).toBe('bad_fingerprint')
  })

  it('تغيير البصمة من اللوحة بيفتح الجهاز الجديد ويقفل القديم', async () => {
    const license = await createLocked()
    await call('/v1/activate', { code: license.code, fingerprint: LOCKED })
    const updated = await adminSetFingerprint(
      harness.env,
      { id: license.id, expectedFingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD' },
      meta()
    )
    expect(updated.status).toBe(200)
    const oldDevice = await call('/v1/activate', { code: license.code, fingerprint: LOCKED })
    expect(oldDevice.status).toBe(403)
    const newDevice = await call('/v1/activate', {
      code: license.code,
      fingerprint: 'ALLAM-AAAA-BBBB-CCCC-DDDD'
    })
    expect(newDevice.status).toBe(200)
  })

  it('البرنامج بيرجع خطأ واضح للواجهة لما الكود مقفول على جهاز تاني', async () => {
    mockFetchToServer()
    const license = await createLocked()
    const result = await activateWithCode({
      licensePath: harness.licensePath,
      code: license.code,
      apiBase: 'http://license.test'
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('fingerprint_mismatch')
    expect(existsSync(harness.licensePath)).toBe(false)
  })
})

describe('خطط المدة والسعر', () => {
  function isoPlus(days: number): string {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }

  async function createWithPlan(plan: string, priceEgp?: number | null) {
    const result = await adminCreateLicense(
      harness.env,
      { customerName: 'مصنع الخطط', plan, priceEgp: priceEgp ?? null },
      meta()
    )
    return (result.body as unknown as {
      license: { id: string; code: string; expiresAt: string; plan: string; priceEgp: number | null }
    }).license
  }

  it('شهري = ٣٠ يوم من النهارده', async () => {
    const license = await createWithPlan('monthly')
    expect(license.expiresAt).toBe(isoPlus(30))
    expect(license.plan).toBe('monthly')
  })

  it('ربع سنوي = ٩٠ يوم', async () => {
    const license = await createWithPlan('quarterly')
    expect(license.expiresAt).toBe(isoPlus(90))
  })

  it('سنوي = ٣٦٥ يوم', async () => {
    const license = await createWithPlan('annual')
    expect(license.expiresAt).toBe(isoPlus(365))
  })

  it('يومي = يوم واحد', async () => {
    const license = await createWithPlan('daily')
    expect(license.expiresAt).toBe(isoPlus(1))
  })

  it('الدائم: مفيش تاريخ انتهاء حقيقي', async () => {
    const license = await createWithPlan('perpetual')
    expect(license.expiresAt).toBe('2099-12-31')
    const detail = await adminLicenseDetail(harness.env, license.id)
    const body = detail.body as unknown as { license: { kind: string; plan: string } }
    expect(body.license.kind).toBe('perpetual')
    expect(body.license.plan).toBe('perpetual')
  })

  it('السعر بيتسجل، والإحصائية بتجمع المدفوع وتعدّ التراخيص المدفوعة', async () => {
    await createWithPlan('annual', 5000)
    await createWithPlan('monthly', 700.5)
    await createWithPlan('quarterly', null)
    const stats = await adminStats(harness.env, meta())
    const s = (stats.body as unknown as { stats: { revenue_egp: number; paid_licenses: number } }).stats
    expect(s.revenue_egp).toBeCloseTo(5700.5, 2)
    expect(s.paid_licenses).toBe(2)
  })

  it('السعر السالب بيترفض', async () => {
    const result = await adminCreateLicense(
      harness.env,
      { customerName: 'سعر غلط', plan: 'monthly', priceEgp: -5 },
      meta()
    )
    expect(result.status).toBe(400)
  })

  it('التمديد بخطة بيضيف أيام الخطة على تاريخ الانتهاء الحالي', async () => {
    const license = await createWithPlan('monthly')
    const extended = await adminExtend(harness.env, { id: license.id, plan: 'quarterly' }, meta())
    const body = extended.body as unknown as { expiresAt: string }
    expect(body.expiresAt).toBe(isoPlus(30 + 90))
  })
})


describe('كتالوج الخطط العام GET /plans', () => {
  it('بيرجّع الخطط الخمس بأسعارها ومددها من غير auth', async () => {
    const response = await harness.app.handle(
      new Request('http://license.test/plans', { method: 'GET' }),
      harness.env
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    const body = (await response.json()) as {
      plans: Array<{ key: string; name_ar: string; days: number | null; price: number }>
    }
    expect(body.plans).toHaveLength(5)
    const plan = (key: string): { days: number | null; price: number } => {
      const found = body.plans.find((item) => item.key === key)
      expect(found).toBeTruthy()
      return found as { days: number | null; price: number }
    }
    expect(plan('daily').price).toBe(60)
    expect(plan('daily').days).toBe(1)
    expect(plan('monthly').price).toBe(600)
    expect(plan('monthly').days).toBe(30)
    expect(plan('quarterly').price).toBe(1500)
    expect(plan('quarterly').days).toBe(90)
    expect(plan('yearly').price).toBe(4800)
    expect(plan('yearly').days).toBe(365)
    expect(plan('perpetual').price).toBe(12000)
    expect(plan('perpetual').days).toBeNull()
  })

  it('بيرد على OPTIONS بترويسات CORS عشان المتصفح', async () => {
    const response = await harness.app.handle(
      new Request('http://license.test/plans', { method: 'OPTIONS' }),
      harness.env
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
  })
})


describe('كتالوج الخطط في البرنامج (getLicensePlans)', () => {
  const serverBody = {
    plans: [
      { key: 'daily', name_ar: 'يومي', days: 1, price: 60 },
      { key: 'monthly', name_ar: 'شهري (٣٠ يوم)', days: 30, price: 600 },
      { key: 'yearly', name_ar: 'سنوي (٣٦٥ يوم)', days: 365, price: 4800 },
      { key: 'perpetual', name_ar: 'دائم', days: null, price: 12000 }
    ],
    currency: 'EGP',
    vat_rate: 0.14
  }

  beforeEach(() => {
    clearPlansCache()
  })

  it('بيجيب الخطط من السيرفر ويحوّلها للشكل اللي الواجهة بتستخدمه', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify(serverBody), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
    )
    const result = await getLicensePlans({ apiBase: 'http://license.test' })
    expect(result?.currency).toBe('EGP')
    expect(result?.vatRate).toBe(0.14)
    expect(result?.stale).toBe(false)
    expect(result?.plans).toHaveLength(4)
    expect(result?.plans[0]).toEqual({ key: 'daily', nameAr: 'يومي', days: 1, price: 60 })
    expect(result?.plans[3]).toEqual({ key: 'perpetual', nameAr: 'دائم', days: null, price: 12000 })
  })

  it('الكاش ٦ ساعات: مش بيبعت طلب تاني للسيرفر', async () => {
    const spy = vi.fn(
      async () =>
        new Response(JSON.stringify(serverBody), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    )
    vi.stubGlobal('fetch', spy)
    await getLicensePlans({ apiBase: 'http://license.test' })
    const second = await getLicensePlans({ apiBase: 'http://license.test' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(second?.plans).toHaveLength(4)
  })

  it('بعد ٦ ساعات بيجدد من السيرفر', async () => {
    const spy = vi.fn(
      async () =>
        new Response(JSON.stringify(serverBody), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    )
    vi.stubGlobal('fetch', spy)
    const start = new Date('2026-12-20T10:00:00.000Z')
    await getLicensePlans({ apiBase: 'http://license.test', now: start })
    await getLicensePlans({
      apiBase: 'http://license.test',
      now: new Date(start.getTime() + 7 * 60 * 60 * 1000)
    })
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('شبكة مقطوعة ومفيش كاش: بيرجع null عشان الواجهة تستخدم الاحتياطي', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline')
    })
    const result = await getLicensePlans({ apiBase: 'http://license.test' })
    expect(result).toBeNull()
  })

  it('شبكة مقطوعة وفيه كاش قديم: بيرجع الكاش ومعلّم stale', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify(serverBody), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
    )
    await getLicensePlans({ apiBase: 'http://license.test', now: start })
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline')
    })
    const result = await getLicensePlans({
      apiBase: 'http://license.test',
      now: new Date(start.getTime() + 9 * 60 * 60 * 1000)
    })
    expect(result?.stale).toBe(true)
    expect(result?.plans).toHaveLength(4)
  })
})

describe('النسخة التجريبية على السيرفر (تجربة واحدة لكل جهاز)', () => {
  const FP = 'ALLAM-33D4-EE97-DA0B-12BD'

  it('أول طلب بيسجّل تجربة ١٤ يوم ويرجّع ترخيص موقّع', async () => {
    const response = await call('/v1/trial', { fingerprint: FP, machineName: 'PC-TEST' })
    expect(response.status).toBe(200)
    expect(response.body.ok).toBe(true)
    expect(response.body.trialDays).toBe(14)
    const signed = response.body.license as unknown as Record<string, unknown>
    const status = verifyLicenseContent(JSON.stringify(signed), {
      machineFingerprint: FP,
      publicKeyPem: harness.publicKey
    })
    expect(status.allowed).toBe(true)
  })

  it('نفس البصمة تاني: مرفوض — مفيش تجربة جديدة', async () => {
    await call('/v1/trial', { fingerprint: FP })
    const second = await call('/v1/trial', { fingerprint: FP })
    expect(second.status).toBe(409)
    expect(second.body.error).toBe('trial_already_used')
    expect(typeof second.body.expiresAt).toBe('string')
  })

  it('جهاز تاني بياخد تجربته الخاصة', async () => {
    await call('/v1/trial', { fingerprint: FP })
    const other = await call('/v1/trial', { fingerprint: 'ALLAM-1111-2222-3333-4444' })
    expect(other.status).toBe(200)
  })

  it('حالة التجربة بترجّع active وبعدين مفيش تجربة جديدة', async () => {
    await call('/v1/trial', { fingerprint: FP })
    const status = await call('/v1/trial-status', { fingerprint: FP })
    expect(status.status).toBe(200)
    expect(status.body.known).toBe(true)
    expect(status.body.status).toBe('active')
    const unknown = await call('/v1/trial-status', { fingerprint: 'ALLAM-9999-8888-7777-6666' })
    expect(unknown.body.known).toBe(false)
  })

  it('تسجيل تلاعب بيظهر في سجل الترخيص بنوعه', async () => {
    const started = await call('/v1/trial', { fingerprint: FP })
    const licenseId = started.body.licenseId as string
    const report = await call('/v1/tamper', { fingerprint: FP, kind: 'clock_rollback' })
    expect(report.status).toBe(200)
    const detail = await adminLicenseDetail(harness.env, licenseId)
    const log = (detail.body as unknown as { log: Array<Record<string, unknown>> }).log
    expect(log.some((entry) => entry.reason === 'clock_rollback')).toBe(true)
  })

  it('بعد تسجيل التلاعب، حالة التجربة بتبقى tampered', async () => {
    await call('/v1/trial', { fingerprint: FP })
    await call('/v1/tamper', { fingerprint: FP, kind: 'deleted_copy' })
    const status = await call('/v1/trial-status', { fingerprint: FP })
    expect(status.body.status).toBe('tampered')
  })
})

describe('النبضة والميزات والوضع المحدود', () => {
  const FP = 'ALLAM-AAAA-BBBB-CCCC-DDDD'

  it('النبضة بترجّع الميزات ومهلة الأوفلاين', async () => {
    const license = await createLicense()
    await call('/v1/activate', { code: license.code, fingerprint: FP })
    const heartbeat = await call('/v1/heartbeat', { licenseId: license.id, fingerprint: FP })
    expect(heartbeat.status).toBe(200)
    expect(heartbeat.body.features).toEqual(['reports_export', 'cloud_backup', 'eta'])
    expect(heartbeat.body.graceDays).toBeGreaterThanOrEqual(1)
  })

  it('تحديد ميزات أقل للترخيص بينعكس في النبضة', async () => {
    const license = await createLicense()
    await call('/v1/activate', { code: license.code, fingerprint: FP })
    const saved = await adminSetFeatures(
      harness.env,
      { id: license.id, features: ['cloud_backup'] },
      meta()
    )
    expect(saved.status).toBe(200)
    const heartbeat = await call('/v1/heartbeat', { licenseId: license.id, fingerprint: FP })
    expect(heartbeat.body.features).toEqual(['cloud_backup'])
  })

  it('بلاغ الوضع المحدود بيتقبل وبيبان في أحداث المتابعة', async () => {
    const license = await createLicense()
    const response = await call('/v1/limited', {
      licenseId: license.id,
      fingerprint: FP,
      graceDays: 7
    })
    expect(response.status).toBe(200)
    expect(response.body.ok).toBe(true)
    const attention = await adminAttention(harness.env, 10)
    const events = (attention.body as unknown as { events: { kind: string }[] }).events
    expect(events.some((event) => event.kind === 'limited')).toBe(true)
  })

  it('بعد مهلة الأوفلاين البرنامج بيدخل وضع قراءة فقط', async () => {
    const fingerprint = getMachineFingerprint()
    const signed = await signLicense(
      {
        customerName: 'مصنع النور',
        machineFingerprint: fingerprint,
        issuedAt: '2026-12-20',
        expiresAt: '2099-12-31',
        graceDays: 7,
        edition: 'standard'
      },
      harness.privateKey
    )
    writeFileSync(harness.licensePath, JSON.stringify(signed), 'utf8')
    const old = new Date(Date.now() - 8 * DAY_MS).toISOString()
    writeFileSync(
      cloudStatePath(harness.licensePath),
      JSON.stringify({
        licenseId: 'lic_offline',
        kind: 'annual',
        apiBase: 'http://127.0.0.1:9',
        activatedAt: old,
        lastContactAt: old,
        serverStatus: 'active',
        statusChangedAt: null,
        features: ['reports_export'],
        graceDays: 7,
        limitedReportedAt: null
      }),
      'utf8'
    )
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7
    })
    expect(status?.status).toBe('offline_limited')
    expect(status?.readOnly).toBe(true)
    expect(status?.features).toEqual(['reports_export'])
  })

  it('نفس الجهاز بمهلة ٣٠ يوم لسه شغال بعد ٨ أيام أوفلاين', async () => {
    const fingerprint = getMachineFingerprint()
    const signed = await signLicense(
      {
        customerName: 'مصنع النور',
        machineFingerprint: fingerprint,
        issuedAt: '2026-12-20',
        expiresAt: '2099-12-31',
        graceDays: 7,
        edition: 'standard'
      },
      harness.privateKey
    )
    writeFileSync(harness.licensePath, JSON.stringify(signed), 'utf8')
    const old = new Date(Date.now() - 8 * DAY_MS).toISOString()
    writeFileSync(
      cloudStatePath(harness.licensePath),
      JSON.stringify({
        licenseId: 'lic_offline',
        kind: 'annual',
        apiBase: 'http://127.0.0.1:9',
        activatedAt: old,
        lastContactAt: old,
        serverStatus: 'active',
        statusChangedAt: null,
        features: ['reports_export', 'cloud_backup'],
        graceDays: 30,
        limitedReportedAt: null
      }),
      'utf8'
    )
    const status = await resolveCloudLicenseStatus({
      licensePath: harness.licensePath,
      graceDays: 7
    })
    expect(status?.readOnly).toBeUndefined()
    expect(status?.status).toBe('offline_warning')
  })
})
