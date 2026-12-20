import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { generateKeyPairSync } from 'crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'
import { tmpdir } from 'os'
import { createApp } from '../cloud/src/app'
import { adminCreateLicense, adminExtend, adminSetStatus } from '../cloud/src/admin'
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
  cloudStatePath,
  readCloudState,
  resolveCloudLicenseStatus
} from '@main/services/cloudLicense'
import { LICENSE_CLIENT_KEY } from '@shared/licenseConfig'
import { TestD1 } from './stubs/d1'
import { sha256Hex } from '../cloud/src/auth'

const SCHEMA = readFileSync(join(__dirname, '..', 'cloud', 'migrations', '0001_init.sql'), 'utf8')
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

  it('١٤ يوم من غير اتصال بيقفل البرنامج لحد ما النت يرجع', async () => {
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
    expect(status?.allowed).toBe(false)
    expect(status?.status).toBe('offline_expired')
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
