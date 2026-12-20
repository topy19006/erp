import type { EtaEnvironment } from './config'
import { etaUrls } from './config'

export interface EtaDocumentTypeVersionSummary {
  id: number
  name: string
  description?: string
  versionNumber?: number | string
  status: string
  activeFrom?: string
  activeTo?: string | null
}

export interface EtaDocumentTypeSummary {
  id: number
  name: string
  description?: string
  activeFrom?: string
  activeTo?: string | null
  documentTypeVersions: EtaDocumentTypeVersionSummary[]
}

export interface EtaDocumentTypeVersionDetail extends EtaDocumentTypeVersionSummary {
  /** مخطط JSON بترميز Base64 — بيتفك ويستخدم للتحقق المحلي. */
  jsonSchema?: string
  xmlSchema?: string
}

export interface EtaWorkflowParameter {
  id: number
  parameter: string
  value: number
  activeFrom?: string
  activeTo?: string | null
}

export interface EtaDocumentTypeDetail extends EtaDocumentTypeSummary {
  workflowParameters?: EtaWorkflowParameter[]
}

export interface EtaSubmitResult {
  submissionUUID: string
  acceptedDocuments?: Array<{ uuid: string; longId?: string; internalId: string }>
  rejectedDocuments?: Array<{ internalId: string; error?: { code?: string; message?: string; details?: unknown } }>
}

export class EtaApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor(message: string, status: number, code: string, details: unknown = null) {
    super(message)
    this.name = 'EtaApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export interface EtaClientOptions {
  environment: EtaEnvironment
  clientId: string
  clientSecret: string
  /** حقن fetch للاختبارات. */
  fetchImpl?: typeof fetch
  /** حقن ساعة للاختبارات. */
  now?: () => number
  /** مهلة الطلب بالمللي ثانية. */
  timeoutMs?: number
}

/**
 * المسارات الرسمية للـAPI. فيه تعارض بين صفحة التوثيق (`/api/v1.0/...`)
 * ومجموعة Postman الرسمية (`/api/v1/...`)، فبنجرب الاثنين بالترتيب
 * وبنتذكر اللي اشتغل. المصدر:
 * https://sdk.invoicing.eta.gov.eg/api/02-get-document-types/
 * https://sdk.invoicing.eta.gov.eg/files/Egyptian%20eInvoicing%20SDK.postman_collection.json
 */
const PATH_CANDIDATES = {
  documentTypes: ['/api/v1/documenttypes', '/api/v1.0/documenttypes'],
  submit: ['/api/v1/documentsubmissions', '/api/v1.0/documentsubmissions']
} as const

type PathKey = keyof typeof PATH_CANDIDATES

const TOKEN_REFRESH_MARGIN_MS = 60_000

export class EtaClient {
  private readonly urls: ReturnType<typeof etaUrls>
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly clientId: string
  private readonly clientSecret: string
  private token: { value: string; expiresAtMs: number } | null = null
  private readonly resolvedPaths = new Map<PathKey, string>()

  constructor(options: EtaClientOptions) {
    this.urls = etaUrls(options.environment)
    this.clientId = options.clientId
    this.clientSecret = options.clientSecret
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  get environment(): EtaEnvironment {
    return this.urls.identityUrl.includes('preprod') ? 'preprod' : 'production'
  }

  get identityUrl(): string {
    return this.urls.identityUrl
  }

  get apiUrl(): string {
    return this.urls.apiUrl
  }

  /** يمسح التوكن المخزّن — يُستخدم عند 401 أو عند تغيير الإعدادات. */
  clearToken(): void {
    this.token = null
  }

  /**
   * توكن OAuth2 client_credentials. بيتخزن لحد ما يقرب يخلص
   * (صلاحيته ساعة)، لأن المصلحة بتحذّر من طلب توكن جديد مع كل نداء.
   */
  async getAccessToken(force = false): Promise<{ token: string; expiresIn: number }> {
    if (!force && this.token && this.token.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > this.now()) {
      return { token: this.token.value, expiresIn: Math.round((this.token.expiresAtMs - this.now()) / 1000) }
    }
    if (!this.clientId || !this.clientSecret) {
      throw new EtaApiError('بيانات الاعتماد (client_id / client_secret) غير مكتملة', 0, 'MissingCredentials')
    }

    const body = new URLSearchParams({ grant_type: 'client_credentials' })
    const response = await this.fetchWithTimeout(`${this.urls.identityUrl}/connect/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`, 'utf8').toString('base64')}`
      },
      body: body.toString()
    })

    const text = await response.text()
    let json: Record<string, unknown> = {}
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    } catch {
      json = {}
    }
    if (!response.ok) {
      const code = String(json.error ?? `HTTP ${response.status}`)
      const description = String(json.error_description ?? text ?? '')
      throw new EtaApiError(`فشل تسجيل الدخول لمنظومة ETA: ${description || code}`, response.status, code, json)
    }
    const accessToken = String(json.access_token ?? '')
    if (!accessToken) throw new EtaApiError('رد تسجيل الدخول مفيهوش access_token', response.status, 'NoAccessToken', json)
    const expiresIn = Number(json.expires_in ?? 3600)
    this.token = { value: accessToken, expiresAtMs: this.now() + expiresIn * 1000 }
    return { token: accessToken, expiresIn }
  }

  async listDocumentTypes(): Promise<EtaDocumentTypeSummary[]> {
    const json = await this.getJson<EtaDocumentTypeSummary[] | { result?: EtaDocumentTypeSummary[] }>('documenttypes')
    const list = Array.isArray(json) ? json : (json.result ?? [])
    return list
  }

  async getDocumentType(id: number): Promise<EtaDocumentTypeDetail> {
    return this.getJson<EtaDocumentTypeDetail>(`documenttypes/${id}`)
  }

  async getDocumentTypeVersion(documentTypeId: number, versionId: number): Promise<EtaDocumentTypeVersionDetail> {
    return this.getJson<EtaDocumentTypeVersionDetail>(`documenttypes/${documentTypeId}/versions/${versionId}`)
  }

  /**
   * أحدث إصدار منشور لفاتورة المبيعات (document type name = 'i')،
   * مع مخطط JSON الرسمي مفكوك من Base64.
   */
  async getInvoiceSchema(preferredVersion?: string): Promise<{
    documentTypeId: number
    versionId: number
    versionName: string
    schema: unknown
  }> {
    const types = await this.listDocumentTypes()
    const invoice = types.find((type) => type.name?.toLowerCase() === 'i')
    if (!invoice) throw new EtaApiError('مفيش نوع مستند فاتورة (i) في المنظومة', 0, 'InvoiceTypeNotFound')
    const published = (invoice.documentTypeVersions ?? []).filter((version) => version.status === 'published')
    const chosen =
      (preferredVersion ? published.find((version) => version.name === preferredVersion) : undefined) ??
      published.sort((a, b) => Number(b.versionNumber ?? b.name) - Number(a.versionNumber ?? a.name))[0]
    if (!chosen) throw new EtaApiError('مفيش إصدار منشور لنوع الفاتورة', 0, 'InvoiceVersionNotFound')
    const detail = await this.getDocumentTypeVersion(invoice.id, chosen.id)
    if (!detail.jsonSchema) throw new EtaApiError('إصدار الفاتورة من غير jsonSchema', 0, 'MissingJsonSchema')
    const decoded = Buffer.from(detail.jsonSchema, 'base64').toString('utf8')
    return {
      documentTypeId: invoice.id,
      versionId: chosen.id,
      versionName: chosen.name,
      schema: JSON.parse(decoded) as unknown
    }
  }

  async submitDocuments(payload: { documents: unknown[] }): Promise<EtaSubmitResult> {
    const response = await this.request('submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    return (await response.json()) as EtaSubmitResult
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await this.requestPath(path, { method: 'GET' })
    return (await response.json()) as T
  }

  /** نداء GET لمسار نسبي مع إعادة المحاولة بالمسار البديل عند 404. */
  private async requestPath(relative: string, init: RequestInit): Promise<Response> {
    const key: PathKey | null = relative.startsWith('documenttypes') ? 'documentTypes' : null
    if (!key) return this.send(relative, init)
    return this.request(key, init, relative.slice('documenttypes'.length))
  }

  private async request(key: PathKey, init: RequestInit, suffix = ''): Promise<Response> {
    const cached = this.resolvedPaths.get(key)
    if (cached) return this.send(`${cached}${suffix}`, init)
    let lastError: EtaApiError | null = null
    for (const candidate of PATH_CANDIDATES[key]) {
      try {
        const response = await this.send(`${candidate}${suffix}`, init)
        this.resolvedPaths.set(key, candidate)
        return response
      } catch (error) {
        if (error instanceof EtaApiError && (error.status === 404 || error.status === 405)) {
          lastError = error
          continue
        }
        throw error
      }
    }
    throw lastError ?? new EtaApiError('كل المسارات الرسمية رجّعت 404', 404, 'NotFound')
  }

  private async send(relative: string, init: RequestInit): Promise<Response> {
    const { token } = await this.getAccessToken()
    const response = await this.fetchWithTimeout(`${this.urls.apiUrl}${relative}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'ar',
        ...(init.headers as Record<string, string> | undefined),
        Authorization: `Bearer ${token}`
      }
    })
    if (response.ok) return response
    if (response.status === 401) this.clearToken()
    const text = await response.text()
    let json: Record<string, unknown> = {}
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    } catch {
      json = {}
    }
    const code = String(json.errorCode ?? json.error ?? `HTTP ${response.status}`)
    const message = String(json.message ?? json.error_description ?? text ?? '')
    throw new EtaApiError(
      `رفض من منظومة ETA (${response.status}): ${message || code}`,
      response.status,
      code,
      json
    )
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new EtaApiError('انتهت مهلة الاتصال بمنظومة ETA', 0, 'Timeout')
      }
      throw new EtaApiError(`تعذّر الاتصال بمنظومة ETA: ${(error as Error).message}`, 0, 'NetworkError')
    } finally {
      clearTimeout(timer)
    }
  }
}
