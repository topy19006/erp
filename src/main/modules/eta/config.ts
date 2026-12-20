import type Database from 'better-sqlite3'
import type { EtaConfigDto, EtaConfigInputSchema } from '@shared/contracts'
import type { z } from 'zod'
import { writeAuditLog } from '@main/services/audit'

export type EtaEnvironment = 'preprod' | 'production'

export interface EtaUrls {
  identityUrl: string
  apiUrl: string
  portalUrl: string
  profileUrl: string
}

/**
 * الروابط الرسمية للمنظومة. المصدر: صفحة الأسئلة الشائعة في SDK المصلحة.
 * https://sdk.invoicing.eta.gov.eg/faq/
 */
export function etaUrls(environment: EtaEnvironment): EtaUrls {
  return environment === 'production'
    ? {
        identityUrl: 'https://id.eta.gov.eg',
        apiUrl: 'https://api.invoicing.eta.gov.eg',
        portalUrl: 'https://invoicing.eta.gov.eg',
        profileUrl: 'https://profile.eta.gov.eg'
      }
    : {
        identityUrl: 'https://id.preprod.eta.gov.eg',
        apiUrl: 'https://api.preprod.invoicing.eta.gov.eg',
        portalUrl: 'https://preprod.invoicing.eta.gov.eg',
        profileUrl: 'https://profile.preprod.eta.gov.eg'
      }
}

/**
 * تشفير الأسرار. التنفيذ الحقيقي في Electron عبر safeStorage (DPAPI على ويندوز)،
 * وبيتحقن هنا كواجهة عشان الاختبارات تشتغل من غير Electron.
 */
export interface SecretBox {
  encrypt(plain: string): string
  decrypt(payload: string): string
}

const EMPTY_ADDRESS = {
  governate: '',
  regionCity: '',
  street: '',
  buildingNumber: '',
  postalCode: '',
  floor: '',
  room: '',
  landmark: '',
  additionalInformation: ''
}

export interface EtaStoredConfig {
  environment: EtaEnvironment
  clientId: string
  clientSecret: string
  rin: string
  activityCode: string
  branchId: string
  companyName: string
  address: typeof EMPTY_ADDRESS
}

const KEYS = {
  environment: 'environment',
  clientId: 'client_id',
  clientSecret: 'client_secret_enc',
  rin: 'rin',
  activityCode: 'activity_code',
  branchId: 'branch_id',
  companyName: 'company_name',
  address: 'address_json'
} as const

function readRows(sqlite: Database.Database): Map<string, string> {
  const rows = sqlite.prepare(`SELECT key, value FROM eta_config`).all() as Array<{ key: string; value: string }>
  return new Map(rows.map((row) => [row.key, row.value]))
}

function parseEnvironment(raw: string | undefined): EtaEnvironment {
  return raw === 'production' ? 'production' : 'preprod'
}

function parseAddress(raw: string | undefined): typeof EMPTY_ADDRESS {
  if (!raw) return { ...EMPTY_ADDRESS }
  try {
    const parsed = JSON.parse(raw) as Partial<typeof EMPTY_ADDRESS>
    return {
      governate: String(parsed.governate ?? ''),
      regionCity: String(parsed.regionCity ?? ''),
      street: String(parsed.street ?? ''),
      buildingNumber: String(parsed.buildingNumber ?? ''),
      postalCode: String(parsed.postalCode ?? ''),
      floor: String(parsed.floor ?? ''),
      room: String(parsed.room ?? ''),
      landmark: String(parsed.landmark ?? ''),
      additionalInformation: String(parsed.additionalInformation ?? '')
    }
  } catch {
    return { ...EMPTY_ADDRESS }
  }
}

/** الإعدادات من غير أي سر — دي اللي تروح للواجهة. */
export function getEtaConfig(sqlite: Database.Database): EtaConfigDto {
  const rows = readRows(sqlite)
  const clientId = rows.get(KEYS.clientId) ?? ''
  const rin = rows.get(KEYS.rin) ?? ''
  const hasClientSecret = Boolean(rows.get(KEYS.clientSecret))
  return {
    environment: parseEnvironment(rows.get(KEYS.environment)),
    clientId,
    hasClientSecret,
    rin,
    activityCode: rows.get(KEYS.activityCode) ?? '',
    branchId: rows.get(KEYS.branchId) ?? '0',
    companyName: rows.get(KEYS.companyName) ?? '',
    address: parseAddress(rows.get(KEYS.address)),
    configured: Boolean(clientId && hasClientSecret && rin)
  }
}

/** الإعدادات كاملة مع السر المفكوك — للاستخدام الداخلي فقط، مايترجعش للواجهة. */
export function getEtaCredentials(sqlite: Database.Database, box: SecretBox): EtaStoredConfig {
  const rows = readRows(sqlite)
  const encryptedSecret = rows.get(KEYS.clientSecret)
  return {
    environment: parseEnvironment(rows.get(KEYS.environment)),
    clientId: rows.get(KEYS.clientId) ?? '',
    clientSecret: encryptedSecret ? box.decrypt(encryptedSecret) : '',
    rin: rows.get(KEYS.rin) ?? '',
    activityCode: rows.get(KEYS.activityCode) ?? '',
    branchId: rows.get(KEYS.branchId) ?? '0',
    companyName: rows.get(KEYS.companyName) ?? '',
    address: parseAddress(rows.get(KEYS.address))
  }
}

/**
 * يحفظ الإعدادات. السر بيتشفّر قبل التخزين، ولو المستخدم ساب خانة السر فاضية
 * بنحتفظ بالسر القديم بدل ما نمسحه.
 */
export function saveEtaConfig(
  sqlite: Database.Database,
  actorUserId: number,
  input: z.infer<typeof EtaConfigInputSchema>,
  box: SecretBox
): EtaConfigDto {
  const environment = input.environment
  const address = { ...EMPTY_ADDRESS, ...(input.address ?? {}) }
  const clientSecret = (input.clientSecret ?? '').trim()
  const encrypted = clientSecret.length > 0 ? box.encrypt(clientSecret) : null
  const nowIso = new Date().toISOString()

  const upsert = sqlite.prepare(
    `INSERT INTO eta_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )

  sqlite.transaction(() => {
    upsert.run(KEYS.environment, environment, nowIso)
    upsert.run(KEYS.clientId, input.clientId, nowIso)
    upsert.run(KEYS.rin, input.rin, nowIso)
    upsert.run(KEYS.activityCode, input.activityCode, nowIso)
    upsert.run(KEYS.branchId, input.branchId, nowIso)
    upsert.run(KEYS.companyName, input.companyName, nowIso)
    upsert.run(KEYS.address, JSON.stringify(address), nowIso)
    if (encrypted) upsert.run(KEYS.clientSecret, encrypted, nowIso)
    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'SAVE_ETA_CONFIG',
      tableName: 'eta_config',
      recordId: environment,
      // ممنوع أي سر في سجل التدقيق — بنسجّل وجود السر بس.
      newValue: {
        environment,
        clientId: input.clientId,
        rin: input.rin,
        activityCode: input.activityCode,
        branchId: input.branchId,
        companyName: input.companyName,
        secretChanged: Boolean(encrypted)
      }
    })
  })()

  return getEtaConfig(sqlite)
}
