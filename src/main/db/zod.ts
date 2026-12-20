import { createInsertSchema } from 'drizzle-zod'
import { z } from 'zod'
import { parties, partyAddresses, partyContacts } from './schema'

/**
 * مخططات التحقق المشتقة من تعريف الجداول نفسه.
 *
 * الفايدة: التحقق مش مكتوب بالإيد في مكان تاني، فهو مستحيل ينفصل عن الداتابيز.
 * لو عمود بقى `notNull` أو طوله اتغير، التحقق بيتغير معاه تلقائيًا، وأي محاولة
 * حفظ شكلها مخالف للجدول بترفض قبل ما توصل للـSQL.
 *
 * ملاحظة: كل حاجة هنا بتتستورد في العملية الرئيسية بس (main)، عشان drizzle-orm
 * ميتبعتش لباندل الواجهة.
 */

/** الأدوار والأنواع والحالات — مصدر واحد للحقيقة، والقيم بتطابق تعليقات الجدول. */
export const PARTY_ROLES = ['customer', 'supplier', 'both'] as const
export const PARTY_ENTITY_TYPES = ['individual', 'company', 'factory_cmt', 'internal_dept'] as const
export const PARTY_STATUSES = ['active', 'on_hold', 'blocked', 'archived'] as const
export const OPENING_BALANCE_TYPES = ['debit', 'credit'] as const
export const PARTY_ADDRESS_TYPES = ['billing', 'delivery', 'factory'] as const

/**
 * صف parties زي ما هو في الداتابيز، مع تشديد الأعمدة المهمة.
 * `code` و`normalizedName` و`balanceInt` و`openingBalanceInt` و`createdAt`
 * مستبعدين لأنهم بيتولدوا في الخدمة مش جايين من الواجهة.
 */
export const partyInsertSchema = createInsertSchema(parties, {
  name: z.string().trim().min(1, 'اسم الطرف مطلوب'),
  partyRole: z.enum(PARTY_ROLES),
  partyType: z.enum(PARTY_ENTITY_TYPES),
  status: z.enum(PARTY_STATUSES),
  openingBalanceType: z.enum(OPENING_BALANCE_TYPES),
  phone: z.string().trim().max(40),
  taxRegNo: z.string().trim().max(40),
  commRegNo: z.string().trim().max(40),
  paymentTermsDays: z.number().int().min(0).max(365)
}).omit({
  code: true,
  normalizedName: true,
  balanceInt: true,
  openingBalanceInt: true,
  legacyCustomerId: true,
  legacySupplierId: true,
  deletedAt: true,
  createdAt: true
})

export const partyContactSchema = createInsertSchema(partyContacts, {
  name: z.string().trim().min(1, 'اسم جهة الاتصال مطلوب'),
  email: z.string().trim().max(120)
}).omit({ id: true, partyId: true })

export const partyAddressSchema = createInsertSchema(partyAddresses, {
  addressLine: z.string().trim().min(1, 'العنوان مطلوب'),
  addressType: z.enum(PARTY_ADDRESS_TYPES)
}).omit({ id: true, partyId: true })

/**
 * مدخلات `parties:master-save`: أعمدة الجدول القابلة للكتابة، مضاف لها حقول
 * الواجهة اللي بتتحول في الخدمة (المبالغ بالجنيه → قرش، النسبة → ×100،
 * وجهات الاتصال والعناوين بتتحفظ في جداولها).
 */
export const partiesMasterSaveSchema = partyInsertSchema
  .pick({
    partyRole: true,
    partyType: true,
    name: true,
    tradeName: true,
    phone: true,
    taxRegNo: true,
    commRegNo: true,
    status: true,
    sourceNotes: true,
    defaultSalesperson: true,
    preferredContactMethod: true,
    paymentTermsDays: true,
    openingBalanceType: true,
    openingBalanceDate: true,
    defaultPriceTier: true,
    defaultVatTreatment: true,
    preferredPaymentMethod: true
  })
  .extend({
    // الأعمدة اللي ليها default في الجدول بتبقى اختيارية في المخطط المشتق،
    // لكن في واجهة الحفظ لازم المستخدم يحددها صريح.
    partyRole: z.enum(PARTY_ROLES),
    partyType: z.enum(PARTY_ENTITY_TYPES),
    name: z.string().trim().min(1, 'اسم الطرف مطلوب'),
    id: z.number().int().positive().optional(),
    tags: z.array(z.string().trim().min(1)).max(30).optional(),
    creditLimitEgp: z.number().finite().min(0).optional(),
    openingBalanceEgp: z.number().finite().min(0).optional(),
    defaultDiscountPct: z.number().min(0).max(100).optional(),
    // بيانات مختصرة من نموذج العميل: إيميل وعنوان أساسي (بتتحفظ على جهة الاتصال والعنوان الأساسيين)
    email: z.string().trim().max(120).optional(),
    addressLine: z.string().trim().max(200).optional(),
    addressCity: z.string().trim().max(80).optional(),
    addressGovernorate: z.string().trim().max(80).optional(),
    contacts: z.array(partyContactSchema).max(20).optional(),
    // addressType في الجدول له default، فبيطلع اختياري؛ في الحفظ لازم يتحدد.
    addresses: z
      .array(partyAddressSchema.extend({ addressType: z.enum(PARTY_ADDRESS_TYPES) }))
      .max(20)
      .optional()
  })

export type PartiesMasterSavePayload = z.infer<typeof partiesMasterSaveSchema>
