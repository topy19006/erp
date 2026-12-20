/**
 * تجربة اتصال بمنظومة الفاتورة الإلكترونية (ETA) من غير الواجهة.
 *
 * الاستخدام:
 *   ETA_CLIENT_ID=... ETA_CLIENT_SECRET=... ETA_RIN=... npm run eta:smoke
 *   ETA_SUBMIT=1 ETA_RECEIVER_RIN=... ETA_VERSION=0.9 npm run eta:smoke
 *
 * ملاحظات:
 * - مفيش أي سر مكتوب في الملف ده؛ كله من متغيّرات البيئة.
 * - الإرسال الفعلي بيتطلب ETA_SUBMIT=1، وبيستخدم إصدار 0.9 افتراضيًا
 *   لأن التحقق من التوقيع معطّل فيه (بيئة الاختبار). الإصدار 1.0 محتاج توقيع.
 * - مفيش أي كتابة في قاعدة بيانات البرنامج: السكربت بيستخدم شبكة بس.
 */
import { EtaClient } from '@main/modules/eta/client'
import type { EtaEnvironment } from '@main/modules/eta/config'
import { etaUrls } from '@main/modules/eta/config'

function required(name: string): string {
  const value = (process.env[name] ?? '').trim()
  if (!value) throw new Error(`متغيّر البيئة ${name} مطلوب`)
  return value
}

function todayUtc(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function buildMinimalInvoice(input: {
  rin: string
  receiverRin: string
  activityCode: string
  version: string
}): Record<string, unknown> {
  return {
    issuer: {
      address: {
        branchID: process.env.ETA_BRANCH_ID ?? '0',
        country: 'EG',
        governate: process.env.ETA_GOVERNATE ?? 'Cairo',
        regionCity: process.env.ETA_CITY ?? 'Cairo',
        street: process.env.ETA_STREET ?? 'Test street',
        buildingNumber: process.env.ETA_BUILDING ?? '1'
      },
      type: 'B',
      id: input.rin,
      name: process.env.ETA_ISSUER_NAME ?? 'Test issuer'
    },
    receiver: {
      address: {
        country: 'EG',
        governate: process.env.ETA_RECEIVER_GOVERNATE ?? 'Cairo',
        regionCity: process.env.ETA_RECEIVER_CITY ?? 'Cairo',
        street: process.env.ETA_RECEIVER_STREET ?? 'Test street',
        buildingNumber: process.env.ETA_RECEIVER_BUILDING ?? '2'
      },
      type: 'B',
      id: input.receiverRin,
      name: process.env.ETA_RECEIVER_NAME ?? 'Test receiver'
    },
    documentType: 'I',
    documentTypeVersion: input.version,
    dateTimeIssued: todayUtc(),
    taxpayerActivityCode: input.activityCode,
    internalID: `SMOKE-${Date.now()}`,
    invoiceLines: [
      {
        description: 'بند تجريبي',
        itemType: 'EGS',
        itemCode: `EG-${input.rin}-TEST1`,
        unitType: 'EA',
        quantity: 1,
        unitValue: { currencySold: 'EGP', amountEGP: 100 },
        salesTotal: 100,
        total: 114,
        netTotal: 100,
        discount: { rate: 0, amount: 0 },
        taxableItems: [{ taxType: 'T1', amount: 14, subType: 'V001', rate: 14 }]
      }
    ],
    totalDiscountAmount: 0,
    totalSalesAmount: 100,
    netAmount: 100,
    taxTotals: [{ taxType: 'T1', amount: 14 }],
    totalAmount: 114,
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
    signatures: [{ signatureType: 'I', value: 'placeholder' }]
  }
}

async function main(): Promise<void> {
  const environment = ((process.env.ETA_ENV ?? 'preprod').trim() as EtaEnvironment) ?? 'preprod'
  const urls = etaUrls(environment === 'production' ? 'production' : 'preprod')
  const clientId = required('ETA_CLIENT_ID')
  const clientSecret = required('ETA_CLIENT_SECRET')
  const rin = required('ETA_RIN')
  const activityCode = (process.env.ETA_ACTIVITY_CODE ?? '4620').trim()
  const version = (process.env.ETA_VERSION ?? '0.9').trim()

  console.log(`البيئة: ${environment}`)
  console.log(`الهوية: ${urls.identityUrl}`)
  console.log(`الـAPI: ${urls.apiUrl}`)

  const client = new EtaClient({ environment: environment === 'production' ? 'production' : 'preprod', clientId, clientSecret })

  const token = await client.getAccessToken()
  console.log(`✔ توكن صالح لمدة ${token.expiresIn} ثانية`)

  const types = await client.listDocumentTypes()
  console.log(`✔ أنواع المستندات: ${types.map((type) => `${type.name}(${type.id})`).join(', ')}`)

  const schema = await client.getInvoiceSchema()
  const schemaKeys =
    schema.schema && typeof schema.schema === 'object'
      ? Object.keys(schema.schema as Record<string, unknown>).slice(0, 12).join(', ')
      : '—'
  console.log(`✔ إصدار الفاتورة: ${schema.versionName} (documentTypeId=${schema.documentTypeId}, versionId=${schema.versionId})`)
  console.log(`  مفاتيح السكيما: ${schemaKeys}`)

  if (process.env.ETA_SUBMIT !== '1') {
    console.log('ℹ للإرسال الفعلي: ETA_SUBMIT=1 مع ETA_RECEIVER_RIN')
    return
  }

  const receiverRin = required('ETA_RECEIVER_RIN')
  const document = buildMinimalInvoice({ rin, receiverRin, activityCode, version })
  const result = await client.submitDocuments({ documents: [document] })
  console.log(`✔ submissionUUID: ${result.submissionUUID}`)
  for (const accepted of result.acceptedDocuments ?? []) {
    console.log(`  مقبول: internalId=${accepted.internalId} uuid=${accepted.uuid}`)
  }
  for (const rejected of result.rejectedDocuments ?? []) {
    console.log(`  مرفوض: internalId=${rejected.internalId} — ${rejected.error?.message ?? rejected.error?.code ?? ''}`)
  }
}

main().catch((error) => {
  console.error(`✖ ${(error as Error).message}`)
  process.exitCode = 1
})
