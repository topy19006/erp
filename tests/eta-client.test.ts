import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { getEtaConfig, getEtaCredentials, saveEtaConfig, type SecretBox } from '@main/modules/eta/config'
import { EtaApiError, EtaClient } from '@main/modules/eta/client'

type Db = ReturnType<typeof openDatabase>['sqlite']

const fakeBox: SecretBox = {
  encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
  decrypt: (payload) => Buffer.from(payload.replace(/^enc:/, ''), 'base64').toString('utf8')
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('إعدادات ربط ETA', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-eta-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('بيخزّن السر مشفّر ومش بيرجّعه للواجهة', () => {
    const saved = saveEtaConfig(
      sqlite,
      1,
      {
        environment: 'preprod',
        clientId: 'client-123',
        clientSecret: 'super-secret',
        rin: '123456789',
        activityCode: '4620',
        branchId: '0',
        companyName: 'مصنع اختبار'
      },
      fakeBox
    )
    expect(saved).toMatchObject({ environment: 'preprod', clientId: 'client-123', hasClientSecret: true, configured: true })
    expect(JSON.stringify(saved)).not.toContain('super-secret')

    const raw = sqlite.prepare(`SELECT value FROM eta_config WHERE key = 'client_secret_enc'`).get() as { value: string }
    expect(raw.value.startsWith('enc:')).toBe(true)
    expect(raw.value).not.toContain('super-secret')

    expect(getEtaCredentials(sqlite, fakeBox).clientSecret).toBe('super-secret')
  })

  it('لو السر سيب فاضي بيفضل القديم', () => {
    saveEtaConfig(
      sqlite,
      1,
      { environment: 'preprod', clientId: 'c1', clientSecret: 'first-secret', rin: '1', activityCode: '1', branchId: '0', companyName: 'أ' },
      fakeBox
    )
    saveEtaConfig(
      sqlite,
      1,
      { environment: 'production', clientId: 'c1', rin: '1', activityCode: '1', branchId: '0', companyName: 'أ' },
      fakeBox
    )
    const config = getEtaConfig(sqlite)
    expect(config.environment).toBe('production')
    expect(config.hasClientSecret).toBe(true)
    expect(getEtaCredentials(sqlite, fakeBox).clientSecret).toBe('first-secret')
  })
})

describe('عميل ETA', () => {
  it('بيجيب توكن مرة واحدة، بيتعامل مع اختلاف مسار documenttypes، ويفك السكيما', async () => {
    const calls: string[] = []
    let tokenCalls = 0
    const schemaJson = { type: 'object', required: ['issuer', 'receiver'] }
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.endsWith('/connect/token')) {
        tokenCalls += 1
        return jsonResponse({ access_token: 'token-1', token_type: 'Bearer', expires_in: 3600 })
      }
      if (url.endsWith('/api/v1/documenttypes')) return jsonResponse({ errorCode: 'NotFound' }, 404)
      if (url.endsWith('/api/v1.0/documenttypes')) {
        return jsonResponse({
          result: [
            {
              id: 7,
              name: 'i',
              description: 'Invoice',
              documentTypeVersions: [
                { id: 70, name: '0.9', status: 'published', versionNumber: 0.9 },
                { id: 71, name: '1.0', status: 'published', versionNumber: 1.0 }
              ]
            }
          ]
        })
      }
      if (url.endsWith('/api/v1.0/documenttypes/7/versions/71')) {
        return jsonResponse({
          id: 71,
          name: '1.0',
          status: 'published',
          jsonSchema: Buffer.from(JSON.stringify(schemaJson), 'utf8').toString('base64')
        })
      }
      return jsonResponse({ errorCode: 'Unexpected' }, 500)
    }) as typeof fetch

    const client = new EtaClient({ environment: 'preprod', clientId: 'c', clientSecret: 's', fetchImpl })
    const types = await client.listDocumentTypes()
    expect(types).toHaveLength(1)
    const schema = await client.getInvoiceSchema()
    expect(schema.versionName).toBe('1.0')
    expect(schema.schema).toEqual(schemaJson)

    // التوكن اتطلب مرة واحدة بس لكل النداءات
    expect(tokenCalls).toBe(1)
    // المسار الرسمي القديم اتجرب مرة واحدة وبعدها اتحفظ اللي نجح
    expect(calls.filter((call) => call.includes('/api/v1/documenttypes'))).toHaveLength(1)
    expect(client.identityUrl).toContain('id.preprod.eta.gov.eg')
    expect(client.apiUrl).toContain('api.preprod.invoicing.eta.gov.eg')
  })

  it('بيجرب مسار الإرسال البديل ويرجّع submissionUUID', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/connect/token')) return jsonResponse({ access_token: 't', expires_in: 3600 })
      if (url.endsWith('/api/v1/documentsubmissions')) return jsonResponse({ errorCode: 'NotFound' }, 404)
      if (url.endsWith('/api/v1.0/documentsubmissions')) {
        return jsonResponse({ submissionUUID: 'SUB-1', acceptedDocuments: [{ uuid: 'UUID-1', internalId: 'INV-1' }] }, 202)
      }
      return jsonResponse({}, 500)
    }) as typeof fetch

    const client = new EtaClient({ environment: 'preprod', clientId: 'c', clientSecret: 's', fetchImpl })
    const result = await client.submitDocuments({ documents: [{ documentType: 'I' }] })
    expect(result.submissionUUID).toBe('SUB-1')
    expect(result.acceptedDocuments?.[0]?.uuid).toBe('UUID-1')
  })

  it('بيرمي خطأ واضح لو بيانات الاعتماد ناقصة', async () => {
    const client = new EtaClient({ environment: 'preprod', clientId: '', clientSecret: '' })
    await expect(client.getAccessToken()).rejects.toBeInstanceOf(EtaApiError)
  })

  it('بيمسح التوكن عند 401 وبيجيب واحد جديد', async () => {
    let tokenCalls = 0
    let apiCalls = 0
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/connect/token')) {
        tokenCalls += 1
        return jsonResponse({ access_token: `token-${tokenCalls}`, expires_in: 3600 })
      }
      apiCalls += 1
      if (apiCalls === 1) return jsonResponse({ message: 'expired' }, 401)
      return jsonResponse({ result: [] })
    }) as typeof fetch

    const client = new EtaClient({ environment: 'preprod', clientId: 'c', clientSecret: 's', fetchImpl })
    await expect(client.listDocumentTypes()).rejects.toBeInstanceOf(EtaApiError)
    await client.listDocumentTypes()
    expect(tokenCalls).toBe(2)
  })
})
