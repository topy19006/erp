import { safeStorage } from 'electron'
import type Database from 'better-sqlite3'
import type { EtaConnectionTestDto } from '@shared/contracts'
import { EtaClient } from './client'
import { etaUrls, getEtaCredentials, type SecretBox } from './config'

const SECRET_PREFIX = 'safe:'

/**
 * تخزين السر بتشفير نظام التشغيل (DPAPI على ويندوز).
 * لو التشفير مش متاح على الجهاز، بنرفض الحفظ بدل ما نخزّن السر خام.
 */
export function electronSecretBox(): SecretBox {
  return {
    encrypt(plain: string): string {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('تشفير الأسرار غير متاح على الجهاز ده — مش هنخزّن كلمة السر خام.')
      }
      return `${SECRET_PREFIX}${safeStorage.encryptString(plain).toString('base64')}`
    },
    decrypt(payload: string): string {
      if (!payload.startsWith(SECRET_PREFIX)) {
        throw new Error('صيغة السر المخزّن غير معروفة — لازم إعادة إدخال السر.')
      }
      return safeStorage.decryptString(Buffer.from(payload.slice(SECRET_PREFIX.length), 'base64'))
    }
  }
}

export function createEtaClient(sqlite: Database.Database, box: SecretBox = electronSecretBox()): EtaClient {
  const config = getEtaCredentials(sqlite, box)
  return new EtaClient({
    environment: config.environment,
    clientId: config.clientId,
    clientSecret: config.clientSecret
  })
}

/**
 * اختبار اتصال كامل: توكن + قائمة أنواع المستندات + مخطط الفاتورة الرسمي.
 * بيرجع نتيجة عربية للواجهة بدل ما يرمي استثناء.
 */
export async function testEtaConnection(
  sqlite: Database.Database,
  box: SecretBox = electronSecretBox()
): Promise<EtaConnectionTestDto> {
  const config = getEtaCredentials(sqlite, box)
  const urls = etaUrls(config.environment)
  const base: EtaConnectionTestDto = {
    ok: false,
    environment: config.environment,
    identityUrl: urls.identityUrl,
    apiUrl: urls.apiUrl,
    tokenExpiresIn: null,
    documentTypes: null,
    invoiceVersion: null,
    message: ''
  }
  if (!config.clientId || !config.clientSecret) {
    return { ...base, message: 'لازم client_id و client_secret من بوابة العميل الأول.' }
  }
  const client = new EtaClient({
    environment: config.environment,
    clientId: config.clientId,
    clientSecret: config.clientSecret
  })
  try {
    const { expiresIn } = await client.getAccessToken()
    const types = await client.listDocumentTypes()
    const invoice = await client.getInvoiceSchema()
    return {
      ...base,
      ok: true,
      tokenExpiresIn: expiresIn,
      documentTypes: types.length,
      invoiceVersion: invoice.versionName,
      message: `الاتصال ناجح. ${types.length} نوع مستند، إصدار الفاتورة ${invoice.versionName}.`
    }
  } catch (error) {
    return { ...base, message: (error as Error).message }
  }
}
