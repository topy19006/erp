import type Database from 'better-sqlite3'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import ExcelJS from 'exceljs'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { postSystemJournalEntry } from '@main/modules/accounting/service'

export type PartyRole = 'customer' | 'supplier' | 'both'
export type PartyEntityType = 'individual' | 'company' | 'factory_cmt' | 'internal_dept'
export type PartyStatus = 'active' | 'on_hold' | 'blocked' | 'archived'

export function normalizeArabicName(raw: string): string {
  return String(raw)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function getSettingStr(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? row.value : fallback
}

export function nextPartyCode(sqlite: Database.Database, role: PartyRole): string {
  const prefix = role === 'supplier' ? 'SUP-' : 'CUS-'
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(code, 5) AS INTEGER)), 0) + 1 AS nextSeq
       FROM parties WHERE code LIKE ?`
    )
    .get(`${prefix}%`) as { nextSeq: number }
  return `${prefix}${String(row.nextSeq).padStart(4, '0')}`
}

export interface DuplicateMatchDto {
  id: number
  code: string
  name: string
  phone: string
  taxRegNo: string
  reason: 'phone' | 'tax_reg_no' | 'similar_name'
}

export function findDuplicateParties(
  sqlite: Database.Database,
  input: { name: string; phone?: string; taxRegNo?: string; excludeId?: number }
): DuplicateMatchDto[] {
  const norm = normalizeArabicName(input.name)
  const phone = (input.phone ?? '').trim()
  const tax = (input.taxRegNo ?? '').trim()

  const rows = sqlite
    .prepare(
      `SELECT id, code, name, normalized_name AS normalizedName, phone, tax_reg_no AS taxRegNo
       FROM parties WHERE status != 'archived'`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    normalizedName: string
    phone: string
    taxRegNo: string
  }>

  const matches: DuplicateMatchDto[] = []
  for (const r of rows) {
    if (input.excludeId && r.id === input.excludeId) continue
    if (phone && r.phone.trim() === phone) {
      matches.push({ id: r.id, code: r.code, name: r.name, phone: r.phone, taxRegNo: r.taxRegNo, reason: 'phone' })
    } else if (tax && r.taxRegNo.trim() === tax) {
      matches.push({ id: r.id, code: r.code, name: r.name, phone: r.phone, taxRegNo: r.taxRegNo, reason: 'tax_reg_no' })
    } else if (norm && (r.normalizedName === norm || r.normalizedName.includes(norm) || norm.includes(r.normalizedName))) {
      matches.push({ id: r.id, code: r.code, name: r.name, phone: r.phone, taxRegNo: r.taxRegNo, reason: 'similar_name' })
    }
  }
  return matches
}

export interface SavePartyMasterInput {
  id?: number
  partyRole: PartyRole
  partyType: PartyEntityType
  name: string
  tradeName?: string
  phone?: string
  taxRegNo?: string
  commRegNo?: string
  status?: PartyStatus
  sourceNotes?: string
  tags?: string[]
  defaultSalesperson?: string
  preferredContactMethod?: string
  paymentTermsDays?: number
  /** إيميل التواصل الأساسي: بيتحفظ على جهة الاتصال الأساسية. */
  email?: string
  /** العنوان الأساسي: بيتحفظ على عنوان الفاتورة. */
  addressLine?: string
  addressCity?: string
  addressGovernorate?: string
  creditLimitEgp?: number
  openingBalanceEgp?: number
  openingBalanceType?: 'debit' | 'credit'
  openingBalanceDate?: string
  defaultPriceTier?: string
  defaultDiscountPct?: number
  defaultVatTreatment?: string
  preferredPaymentMethod?: string
  contacts?: Array<{
    name: string
    role?: string
    phone?: string
    whatsapp?: string
    email?: string
    isPrimary?: boolean
    notes?: string
  }>
  addresses?: Array<{
    addressType: 'billing' | 'delivery' | 'factory'
    governorate?: string
    city?: string
    addressLine: string
    isPrimary?: boolean
  }>
}

export function savePartyMaster(
  sqlite: Database.Database,
  actorUserId: number,
  input: SavePartyMasterInput
) {
  const nowIso = new Date().toISOString()
  const norm = normalizeArabicName(input.name)
  const creditLimitInt = toMoneyInt(input.creditLimitEgp ?? 0)
  const openingInt = toMoneyInt(input.openingBalanceEgp ?? 0)
  const discountX100 = Math.round((input.defaultDiscountPct ?? 0) * 100)
  const tagsJson = JSON.stringify(input.tags ?? [])

  const tx = sqlite.transaction(() => {
    let partyId = input.id
    if (partyId) {
      const existing = sqlite
        .prepare(`SELECT id, legacy_customer_id AS custId, legacy_supplier_id AS supId FROM parties WHERE id = ?`)
        .get(partyId) as { id: number; custId: number | null; supId: number | null } | undefined
      if (!existing) throw new Error('الطرف غير موجود')

      sqlite
        .prepare(
          `UPDATE parties
           SET party_role = ?, party_type = ?, name = ?, normalized_name = ?, trade_name = ?,
               phone = ?, tax_reg_no = ?, comm_reg_no = ?, status = ?, source_notes = ?,
               tags_json = ?, default_salesperson = ?, preferred_contact_method = ?,
               payment_terms_days = ?, credit_limit_int = ?, default_price_tier = ?,
               default_discount_pct_x100 = ?, default_vat_treatment = ?, preferred_payment_method = ?
           WHERE id = ?`
        )
        .run(
          input.partyRole,
          input.partyType,
          input.name,
          norm,
          input.tradeName ?? '',
          input.phone ?? '',
          input.taxRegNo ?? '',
          input.commRegNo ?? '',
          input.status ?? 'active',
          input.sourceNotes ?? '',
          tagsJson,
          input.defaultSalesperson ?? '',
          input.preferredContactMethod ?? 'phone',
          input.paymentTermsDays ?? 0,
          creditLimitInt,
          input.defaultPriceTier ?? 'standard',
          discountX100,
          input.defaultVatTreatment ?? getSettingStr(sqlite, 'cus_default_vat_treatment', 'taxable'),
          input.preferredPaymentMethod ?? 'cash',
          partyId
        )

      if (existing.custId) {
        sqlite
          .prepare(`UPDATE customers SET name = ?, phone = ? WHERE id = ?`)
          .run(input.name, input.phone ?? '', existing.custId)
      }
      if (existing.supId) {
        sqlite
          .prepare(`UPDATE suppliers SET name = ?, phone = ? WHERE id = ?`)
          .run(input.name, input.phone ?? '', existing.supId)
      }
    } else {
      const code = nextPartyCode(sqlite, input.partyRole)
      const signedOpening =
        openingInt > 0 ? (input.openingBalanceType === 'credit' ? -openingInt : openingInt) : 0

      let legacyCustomerId: number | null = null
      let legacySupplierId: number | null = null
      if (input.partyRole === 'customer' || input.partyRole === 'both') {
        const cRes = sqlite
          .prepare(
            `INSERT INTO customers (code, name, phone, balance_int, created_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(code, input.name, input.phone ?? '', signedOpening, nowIso)
        legacyCustomerId = Number(cRes.lastInsertRowid)
      }
      if (input.partyRole === 'supplier' || input.partyRole === 'both') {
        const supCode = input.partyRole === 'both' ? nextPartyCode(sqlite, 'supplier') : code
        const sRes = sqlite
          .prepare(
            `INSERT INTO suppliers (code, name, phone, balance_int, created_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(supCode, input.name, input.phone ?? '', signedOpening, nowIso)
        legacySupplierId = Number(sRes.lastInsertRowid)
      }

      const res = sqlite
        .prepare(
          `INSERT INTO parties
             (party_role, code, party_type, name, normalized_name, trade_name, phone,
              tax_reg_no, comm_reg_no, status, source_notes, tags_json, default_salesperson,
              preferred_contact_method, payment_terms_days, credit_limit_int,
              opening_balance_int, opening_balance_type, opening_balance_date, balance_int,
              default_price_tier, default_discount_pct_x100, default_vat_treatment,
              preferred_payment_method, legacy_customer_id, legacy_supplier_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.partyRole,
          code,
          input.partyType,
          input.name,
          norm,
          input.tradeName ?? '',
          input.phone ?? '',
          input.taxRegNo ?? '',
          input.commRegNo ?? '',
          input.status ?? 'active',
          input.sourceNotes ?? '',
          tagsJson,
          input.defaultSalesperson ?? '',
          input.preferredContactMethod ?? 'phone',
          input.paymentTermsDays ?? 0,
          creditLimitInt,
          openingInt,
          input.openingBalanceType ?? 'debit',
          input.openingBalanceDate ?? nowIso.slice(0, 10),
          signedOpening,
          input.defaultPriceTier ?? 'standard',
          discountX100,
          input.defaultVatTreatment ?? getSettingStr(sqlite, 'cus_default_vat_treatment', 'taxable'),
          input.preferredPaymentMethod ?? 'cash',
          legacyCustomerId,
          legacySupplierId,
          nowIso
        )
      partyId = Number(res.lastInsertRowid)

      // Post opening balance via Accounting Core (PostingService)
      if (openingInt > 0) {
        const isDebit = (input.openingBalanceType ?? 'debit') === 'debit'
        const partyAcc = input.partyRole === 'supplier' ? '2100' : '1200'
        postSystemJournalEntry(sqlite, {
          journalType: 'system',
          createdAt: input.openingBalanceDate ? `${input.openingBalanceDate}T00:00:00.000Z` : nowIso,
          description: `رصيد افتتاحي للطرف ${code} - ${input.name}`,
          referenceType: 'party_opening_balance',
          referenceId: String(partyId),
          lines: isDebit
            ? [
                { accountCode: partyAcc, debitInt: openingInt, creditInt: 0 },
                { accountCode: getMappedAccountCode(sqlite, 'opening_equity'), debitInt: 0, creditInt: openingInt }
              ]
            : [
                { accountCode: getMappedAccountCode(sqlite, 'opening_equity'), debitInt: openingInt, creditInt: 0 },
                { accountCode: partyAcc, debitInt: 0, creditInt: openingInt }
              ]
        })
      }
    }

    if (input.contacts) {
      sqlite.prepare(`DELETE FROM party_contacts WHERE party_id = ?`).run(partyId)
      const insC = sqlite.prepare(
        `INSERT INTO party_contacts (party_id, name, role, phone, whatsapp, email, is_primary, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const c of input.contacts) {
        insC.run(
          partyId,
          c.name,
          c.role ?? '',
          c.phone ?? '',
          c.whatsapp ?? '',
          c.email ?? '',
          c.isPrimary ? 1 : 0,
          c.notes ?? ''
        )
      }
    }

    if (input.addresses) {
      sqlite.prepare(`DELETE FROM party_addresses WHERE party_id = ?`).run(partyId)
      const insA = sqlite.prepare(
        `INSERT INTO party_addresses (party_id, address_type, governorate, city, address_line, is_primary)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      for (const a of input.addresses) {
        insA.run(
          partyId,
          a.addressType,
          a.governorate ?? '',
          a.city ?? '',
          a.addressLine,
          a.isPrimary ? 1 : 0
        )
      }
    }

    // إيميل وعنوان مختصرين من نموذج العميل السريع: لو المستخدم بعت قايمة
    // جهات اتصال أو عناوين كاملة، دي هي اللي تتحفظ، وإلا بنحدّث الصف الأساسي.
    if (input.contacts === undefined && input.email !== undefined) {
      const email = String(input.email ?? '').trim()
      const primary = sqlite
        .prepare(
          `SELECT id FROM party_contacts WHERE party_id = ? ORDER BY is_primary DESC, id LIMIT 1`
        )
        .get(partyId) as { id: number } | undefined
      if (primary) {
        sqlite.prepare(`UPDATE party_contacts SET email = ? WHERE id = ?`).run(email, primary.id)
      } else if (email) {
        sqlite
          .prepare(
            `INSERT INTO party_contacts (party_id, name, role, phone, whatsapp, email, is_primary, notes)
             VALUES (?, ?, '', '', '', ?, 1, '')`
          )
          .run(partyId, input.name, email)
      }
    }

    if (input.addresses === undefined && (input.addressLine !== undefined || input.addressCity !== undefined || input.addressGovernorate !== undefined)) {
      const line = String(input.addressLine ?? '').trim()
      const city = String(input.addressCity ?? '').trim()
      const gov = String(input.addressGovernorate ?? '').trim()
      const primaryAddr = sqlite
        .prepare(
          `SELECT id FROM party_addresses WHERE party_id = ? ORDER BY is_primary DESC, id LIMIT 1`
        )
        .get(partyId) as { id: number } | undefined
      if (primaryAddr) {
        sqlite
          .prepare(
            `UPDATE party_addresses SET governorate = ?, city = ?, address_line = ? WHERE id = ?`
          )
          .run(gov, city, line, primaryAddr.id)
      } else if (line) {
        sqlite
          .prepare(
            `INSERT INTO party_addresses (party_id, address_type, governorate, city, address_line, is_primary)
             VALUES (?, 'billing', ?, ?, ?, 1)`
          )
          .run(partyId, gov, city, line)
      }
    }

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: input.id ? 'PARTY_MASTER_UPDATE' : 'PARTY_MASTER_CREATE',
      tableName: 'parties',
      recordId: String(partyId),
      newValue: { name: input.name, partyRole: input.partyRole, status: input.status ?? 'active' }
    })

    return { id: partyId }
  })

  return tx()
}

export interface PartyMasterRowDto {
  id: number
  partyRole: PartyRole
  code: string
  partyType: PartyEntityType
  name: string
  tradeName: string
  phone: string
  taxRegNo: string
  commRegNo: string
  status: PartyStatus
  tags: string[]
  defaultSalesperson: string
  paymentTermsDays: number
  /** إيميل جهة الاتصال الأساسية. */
  email: string
  /** عنوان الفاتورة الأساسي. */
  addressLine: string
  addressCity: string
  addressGovernorate: string
  creditLimitInt: number | null
  balanceInt: number | null
  defaultPriceTier: string
  defaultDiscountPct: number | null
  legacyCustomerId: number | null
  legacySupplierId: number | null
  createdAt: string
}

export function listPartyMaster(sqlite: Database.Database, actorRole: UserRole): PartyMasterRowDto[] {
  const showFinancial = canViewCostAndProfit(actorRole)
  const rows = sqlite
    .prepare(
      `SELECT id, party_role AS partyRole, code, party_type AS partyType, name,
              trade_name AS tradeName, phone, tax_reg_no AS taxRegNo, comm_reg_no AS commRegNo,
              status, tags_json AS tagsJson, default_salesperson AS defaultSalesperson,
              payment_terms_days AS paymentTermsDays, credit_limit_int AS creditLimitInt,
              balance_int AS balanceInt, default_price_tier AS defaultPriceTier,
              default_discount_pct_x100 AS defaultDiscountPctX100,
              legacy_customer_id AS legacyCustomerId, legacy_supplier_id AS legacySupplierId,
              created_at AS createdAt,
              COALESCE((SELECT pc.email FROM party_contacts pc
                         WHERE pc.party_id = parties.id AND pc.email <> ''
                         ORDER BY pc.is_primary DESC, pc.id LIMIT 1), '') AS email,
              COALESCE((SELECT pa.address_line FROM party_addresses pa
                         WHERE pa.party_id = parties.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressLine,
              COALESCE((SELECT pa.city FROM party_addresses pa
                         WHERE pa.party_id = parties.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressCity,
              COALESCE((SELECT pa.governorate FROM party_addresses pa
                         WHERE pa.party_id = parties.id AND pa.address_line <> ''
                         ORDER BY pa.is_primary DESC, pa.id LIMIT 1), '') AS addressGovernorate
       FROM parties
       WHERE deleted_at IS NULL
       ORDER BY id DESC`
    )
    .all() as Array<
    Omit<PartyMasterRowDto, 'tags' | 'defaultDiscountPct'> & {
      tagsJson: string
      defaultDiscountPctX100: number
      creditLimitInt: number
      balanceInt: number
    }
  >

  return rows.map((r) => ({
    id: r.id,
    partyRole: r.partyRole,
    code: r.code,
    partyType: r.partyType,
    name: r.name,
    tradeName: r.tradeName,
    phone: r.phone,
    taxRegNo: r.taxRegNo,
    commRegNo: r.commRegNo,
    status: r.status,
    tags: JSON.parse(String(r.tagsJson || '[]')) as string[],
    defaultSalesperson: r.defaultSalesperson,
    paymentTermsDays: r.paymentTermsDays,
    email: r.email,
    addressLine: r.addressLine,
    addressCity: r.addressCity,
    addressGovernorate: r.addressGovernorate,
    creditLimitInt: showFinancial ? r.creditLimitInt : null,
    balanceInt: showFinancial ? r.balanceInt : null,
    defaultPriceTier: r.defaultPriceTier,
    defaultDiscountPct: showFinancial ? Number(r.defaultDiscountPctX100) / 100 : null,
    legacyCustomerId: r.legacyCustomerId,
    legacySupplierId: r.legacySupplierId,
    createdAt: r.createdAt
  }))
}

export function checkPartyCreditLimit(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  partyId: number,
  additionalAmountInt: number,
  overrideReason?: string
) {
  const p = sqlite
    .prepare(
      `SELECT id, name, status, credit_limit_int AS creditLimitInt, balance_int AS balanceInt,
              legacy_customer_id AS custId
       FROM parties WHERE id = ?`
    )
    .get(partyId) as
    | {
        id: number
        name: string
        status: PartyStatus
        creditLimitInt: number
        balanceInt: number
        custId: number | null
      }
    | undefined
  if (!p) throw new Error('الطرف غير موجود')
  if (p.status === 'blocked') {
    return {
      allowed: false,
      mode: 'blocked' as const,
      warning: `العميل (${p.name}) محظور — لا يمكن إنشاء أو اعتماد أوامر أو عروض أسعار جديدة`,
      projectedExposureInt: p.balanceInt + additionalAmountInt
    }
  }

  const today = new Date().toISOString().slice(0, 10)
  let overdueInt = 0
  let openOrdersInt = 0
  if (p.custId) {
    const ov = sqlite
      .prepare(
        `SELECT COALESCE(SUM(total_amount_int - paid_amount_int), 0) AS overdueInt
         FROM invoices WHERE customer_id = ? AND status != 'reversed' AND due_date < ? AND total_amount_int > paid_amount_int`
      )
      .get(p.custId, today) as { overdueInt: number }
    overdueInt = ov.overdueInt

    const oo = sqlite
      .prepare(
        `SELECT COALESCE(SUM(selling_price_int), 0) AS openInt
         FROM production_orders WHERE customer_id = ? AND status NOT IN ('delivered', 'cancelled')`
      )
      .get(p.custId) as { openInt: number }
    openOrdersInt = oo.openInt
  }

  const projectedExposureInt = p.balanceInt + openOrdersInt + additionalAmountInt
  const exceeded = p.creditLimitInt > 0 && projectedExposureInt > p.creditLimitInt
  const hasOverdue = overdueInt > 0

  if (!exceeded && !hasOverdue) {
    return { allowed: true, mode: 'ok' as const, warning: '', projectedExposureInt }
  }

  const mode = getSettingStr(sqlite, 'credit_check_mode', 'warn') as 'warn' | 'override' | 'block'
  const reasonText = exceeded
    ? `تجاوز الحد الائتماني للعميل (${p.name})`
    : `وجود فواتير مستحقة متأخرة على العميل (${p.name})`

  if (mode === 'block') {
    return { allowed: false, mode: 'block' as const, warning: reasonText, projectedExposureInt }
  }

  if (mode === 'override') {
    if (actorRole === 'admin' || actorRole === 'manager') {
      if (overrideReason?.trim()) {
        writeAuditLog(sqlite, {
          userId: actorUserId,
          action: 'PARTY_CREDIT_OVERRIDE',
          tableName: 'parties',
          recordId: String(partyId),
          newValue: { overrideReason, projectedExposureInt, creditLimitInt: p.creditLimitInt }
        })
        return { allowed: true, mode: 'override' as const, warning: reasonText, projectedExposureInt }
      }
    }
    return {
      allowed: false,
      mode: 'override' as const,
      warning: `${reasonText} — يتطلب تجاوز المدير مع كتابة السبب`,
      projectedExposureInt
    }
  }

  return { allowed: true, mode: 'warn' as const, warning: reasonText, projectedExposureInt }
}

export function archiveParty(sqlite: Database.Database, actorUserId: number, partyId: number) {
  const p = sqlite
    .prepare(
      `SELECT id, legacy_customer_id AS custId, legacy_supplier_id AS supId, balance_int AS balanceInt
       FROM parties WHERE id = ?`
    )
    .get(partyId) as { id: number; custId: number | null; supId: number | null; balanceInt: number } | undefined
  if (!p) throw new Error('الطرف غير موجود')

  const now = new Date().toISOString()
  sqlite
    .prepare(`UPDATE parties SET status = 'archived', deleted_at = ? WHERE id = ?`)
    .run(now, partyId)
  if (p.custId) sqlite.prepare(`UPDATE customers SET deleted_at = ? WHERE id = ?`).run(now, p.custId)
  if (p.supId) sqlite.prepare(`UPDATE suppliers SET deleted_at = ? WHERE id = ?`).run(now, p.supId)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PARTY_ARCHIVE',
    tableName: 'parties',
    recordId: String(partyId)
  })
}

export function mergeParties(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    sourcePartyId: number
    targetPartyId: number
    confirmDifferentRoleOrStatus?: boolean
  }
) {
  if (input.sourcePartyId === input.targetPartyId) throw new Error('لا يمكن دمج الطرف مع نفسه')
  const src = sqlite
    .prepare(
      `SELECT id, party_role AS role, status, balance_int AS balanceInt,
              legacy_customer_id AS custId, legacy_supplier_id AS supId
       FROM parties WHERE id = ?`
    )
    .get(input.sourcePartyId) as
    | { id: number; role: string; status: string; balanceInt: number; custId: number | null; supId: number | null }
    | undefined
  const tgt = sqlite
    .prepare(
      `SELECT id, party_role AS role, status, balance_int AS balanceInt,
              legacy_customer_id AS custId, legacy_supplier_id AS supId
       FROM parties WHERE id = ?`
    )
    .get(input.targetPartyId) as
    | { id: number; role: string; status: string; balanceInt: number; custId: number | null; supId: number | null }
    | undefined
  if (!src || !tgt) throw new Error('أحد الطرفين غير موجود')

  if ((src.role !== tgt.role || src.status !== tgt.status) && !input.confirmDifferentRoleOrStatus) {
    throw new Error('لا يمكن دمج طرفين بدور أو حالة مختلفة بدون تأكيد صريح')
  }

  const tx = sqlite.transaction(() => {
    if (src.custId && tgt.custId) {
      sqlite.prepare(`UPDATE production_orders SET customer_id = ? WHERE customer_id = ?`).run(tgt.custId, src.custId)
      sqlite.prepare(`UPDATE invoices SET customer_id = ? WHERE customer_id = ?`).run(tgt.custId, src.custId)
      sqlite.prepare(`UPDATE dtf_quotations SET customer_id = ? WHERE customer_id = ?`).run(tgt.custId, src.custId)
      sqlite.prepare(`UPDATE lc_quotations SET customer_id = ? WHERE customer_id = ?`).run(tgt.custId, src.custId)
      sqlite.prepare(`UPDATE lc_customer_pricing_overrides SET customer_id = ? WHERE customer_id = ?`).run(tgt.custId, src.custId)
    }

    sqlite.prepare(`UPDATE party_contacts SET party_id = ? WHERE party_id = ?`).run(tgt.id, src.id)
    sqlite.prepare(`UPDATE party_addresses SET party_id = ? WHERE party_id = ?`).run(tgt.id, src.id)
    sqlite.prepare(`UPDATE party_specs SET party_id = ? WHERE party_id = ?`).run(tgt.id, src.id)
    sqlite.prepare(`UPDATE party_price_overrides SET party_id = ? WHERE party_id = ?`).run(tgt.id, src.id)

    sqlite
      .prepare(`UPDATE parties SET balance_int = balance_int + ? WHERE id = ?`)
      .run(src.balanceInt, tgt.id)
    if (tgt.custId) {
      sqlite
        .prepare(`UPDATE customers SET balance_int = balance_int + ? WHERE id = ?`)
        .run(src.balanceInt, tgt.custId)
    }

    const now = new Date().toISOString()
    sqlite.prepare(`UPDATE parties SET status = 'archived', deleted_at = ? WHERE id = ?`).run(now, src.id)
    if (src.custId) sqlite.prepare(`UPDATE customers SET deleted_at = ? WHERE id = ?`).run(now, src.custId)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'PARTY_MERGE',
      tableName: 'parties',
      recordId: String(tgt.id),
      oldValue: { mergedFromId: src.id, mergedBalanceInt: src.balanceInt },
      newValue: { survivingPartyId: tgt.id }
    })
  })
  tx()
}

export function listPartySpecs(sqlite: Database.Database, partyId: number) {
  return sqlite
    .prepare(
      `SELECT id, party_id AS partyId, department, spec_key AS specKey, spec_value AS specValue
       FROM party_specs WHERE party_id = ? ORDER BY department ASC, id ASC`
    )
    .all(partyId) as Array<{
    id: number
    partyId: number
    department: string
    specKey: string
    specValue: string
  }>
}

export function savePartySpec(
  sqlite: Database.Database,
  actorUserId: number,
  input: { partyId: number; department: 'sewing' | 'silkscreen' | 'dtf_lc' | 'general'; specKey: string; specValue: string }
) {
  const existing = sqlite
    .prepare(`SELECT id FROM party_specs WHERE party_id = ? AND department = ? AND spec_key = ?`)
    .get(input.partyId, input.department, input.specKey) as { id: number } | undefined
  if (existing) {
    sqlite.prepare(`UPDATE party_specs SET spec_value = ? WHERE id = ?`).run(input.specValue, existing.id)
  } else {
    sqlite
      .prepare(`INSERT INTO party_specs (party_id, department, spec_key, spec_value) VALUES (?, ?, ?, ?)`)
      .run(input.partyId, input.department, input.specKey, input.specValue)
  }
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PARTY_SPEC_SAVE',
    tableName: 'party_specs',
    recordId: String(input.partyId),
    newValue: input
  })
}

export function savePartyPriceOverride(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    partyId: number
    department: string
    serviceOrItemCode: string
    overrideMode: 'fixed' | 'discount_pct'
    value: number
    validFrom?: string
    validTo?: string
    notes?: string
  }
) {
  const valueInt =
    input.overrideMode === 'fixed' ? toMoneyInt(input.value) : Math.round(input.value * 100)
  const res = sqlite
    .prepare(
      `INSERT INTO party_price_overrides
         (party_id, department, service_or_item_code, override_mode, value_int, valid_from, valid_to, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.partyId,
      input.department,
      input.serviceOrItemCode,
      input.overrideMode,
      valueInt,
      input.validFrom ?? '',
      input.validTo ?? '',
      input.notes ?? ''
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PARTY_PRICE_OVERRIDE',
    tableName: 'party_price_overrides',
    recordId: String(res.lastInsertRowid),
    newValue: input
  })
  return { id: Number(res.lastInsertRowid) }
}

export function lookupPartyPriceOverride(
  sqlite: Database.Database,
  actorRole: UserRole,
  input: { partyId?: number; customerId?: number; department: string; serviceOrItemCode: string; asOfDate?: string }
) {
  if (!canViewCostAndProfit(actorRole)) return null
  const dateStr = input.asOfDate ?? new Date().toISOString().slice(0, 10)
  let partyId = input.partyId
  if (!partyId && input.customerId) {
    const p = sqlite
      .prepare(`SELECT id FROM parties WHERE legacy_customer_id = ?`)
      .get(input.customerId) as { id: number } | undefined
    partyId = p?.id
  }
  if (!partyId) return null

  return (
    (sqlite
      .prepare(
        `SELECT id, override_mode AS overrideMode, value_int AS valueInt, valid_from AS validFrom, valid_to AS validTo
         FROM party_price_overrides
         WHERE party_id = ? AND department = ? AND service_or_item_code = ?
           AND (valid_from = '' OR valid_from <= ?)
           AND (valid_to = '' OR valid_to >= ?)
         ORDER BY id DESC LIMIT 1`
      )
      .get(partyId, input.department, input.serviceOrItemCode, dateStr, dateStr) as
      | { id: number; overrideMode: 'fixed' | 'discount_pct'; valueInt: number; validFrom: string; validTo: string }
      | undefined) ?? null
  )
}

export interface PartyImportRow {
  name: string
  partyRole?: PartyRole
  partyType?: PartyEntityType
  phone?: string
  taxRegNo?: string
  creditLimitEgp?: number
}

export function previewAndImportParties(
  sqlite: Database.Database,
  actorUserId: number,
  rows: PartyImportRow[],
  commit: boolean
) {
  const errors: Array<{ rowIndex: number; name: string; error: string }> = []
  const validRows: PartyImportRow[] = []

  rows.forEach((r, idx) => {
    if (!r.name || !r.name.trim()) {
      errors.push({ rowIndex: idx + 1, name: r.name ?? '', error: 'الاسم مطلوب' })
      return
    }
    const dups = findDuplicateParties(sqlite, {
      name: r.name,
      phone: r.phone,
      taxRegNo: r.taxRegNo
    })
    if (dups.length > 0) {
      errors.push({
        rowIndex: idx + 1,
        name: r.name,
        error: `تكرار محتمل مع ${dups[0]!.code} (${dups[0]!.name})`
      })
      return
    }
    validRows.push(r)
  })

  let importedCount = 0
  if (commit) {
    for (const vr of validRows) {
      savePartyMaster(sqlite, actorUserId, {
        partyRole: vr.partyRole ?? 'customer',
        partyType: vr.partyType ?? 'company',
        name: vr.name.trim(),
        phone: vr.phone ?? '',
        taxRegNo: vr.taxRegNo ?? '',
        creditLimitEgp: vr.creditLimitEgp ?? 0
      })
      importedCount++
    }
  }

  return {
    totalRows: rows.length,
    validCount: validRows.length,
    importedCount,
    errors
  }
}

export async function exportPartiesToExcel(
  sqlite: Database.Database,
  actorRole: UserRole,
  filePath: string
) {
  const list = listPartyMaster(sqlite, actorRole)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('دليل الأطراف')
  ws.views = [{ rightToLeft: true }]
  ws.addRow(['الكود', 'الاسم', 'الدور', 'النوع', 'الهاتف', 'الرقم الضريبي', 'الحالة', 'الرصيد'])
  for (const p of list) {
    ws.addRow([
      p.code,
      p.name,
      p.partyRole,
      p.partyType,
      p.phone,
      p.taxRegNo,
      p.status,
      p.balanceInt === null ? '—' : Number(p.balanceInt) / 10000
    ])
  }
  await wb.xlsx.writeFile(filePath)
}
