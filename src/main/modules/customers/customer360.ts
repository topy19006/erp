import type Database from 'better-sqlite3'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { writeAuditLog } from '@main/services/audit'
import { listPartySpecs, normalizeArabicName } from './master'

function getSettingNum(sqlite: Database.Database, key: string, fallback: number): number {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row ? Number(row.value) : fallback
}

export interface CustomerSearchFilters {
  search?: string
  partyType?: string
  status?: string
  tag?: string
  hasOverdue?: boolean
  overCreditLimit?: boolean
  hasCustody?: boolean
}

export function searchCustomerDirectory(
  sqlite: Database.Database,
  actorRole: UserRole,
  filters: CustomerSearchFilters = {}
) {
  const showFinancial = canViewCostAndProfit(actorRole)
  const today = new Date().toISOString().slice(0, 10)
  const rows = sqlite
    .prepare(
      `SELECT p.id, p.code, p.party_role AS partyRole, p.party_type AS partyType,
              p.name, p.normalized_name AS normalizedName, p.phone, p.tax_reg_no AS taxRegNo,
              p.status, p.tags_json AS tagsJson, p.credit_limit_int AS creditLimitInt,
              p.balance_int AS balanceInt, p.legacy_customer_id AS custId,
              COALESCE(
                (SELECT SUM(i.total_amount_int - i.paid_amount_int)
                 FROM invoices i
                 WHERE i.customer_id = p.legacy_customer_id
                   AND i.status != 'reversed' AND i.due_date < ? AND i.total_amount_int > i.paid_amount_int),
                0
              ) AS overdueInt,
              COALESCE(
                (SELECT SUM(sb.qty_int)
                 FROM stock_balances sb
                 WHERE sb.owner_type = 'customer' AND sb.owner_customer_id = p.legacy_customer_id AND sb.qty_int > 0),
                0
              ) AS custodyQtyInt
       FROM parties p
       WHERE p.deleted_at IS NULL AND p.party_role IN ('customer', 'both')
       ORDER BY p.id DESC`
    )
    .all(today) as Array<{
    id: number
    code: string
    partyRole: string
    partyType: string
    name: string
    normalizedName: string
    phone: string
    taxRegNo: string
    status: string
    tagsJson: string
    creditLimitInt: number
    balanceInt: number
    custId: number | null
    overdueInt: number
    custodyQtyInt: number
  }>

  const q = normalizeArabicName(filters.search ?? '')
  const rawQ = (filters.search ?? '').trim().toLowerCase()

  return rows
    .filter((r) => {
      if (rawQ) {
        const hit =
          r.normalizedName.includes(q) ||
          r.code.toLowerCase().includes(rawQ) ||
          r.phone.toLowerCase().includes(rawQ) ||
          r.taxRegNo.toLowerCase().includes(rawQ)
        if (!hit) return false
      }
      if (filters.partyType && filters.partyType !== 'all' && r.partyType !== filters.partyType) {
        return false
      }
      if (filters.status && filters.status !== 'all' && r.status !== filters.status) {
        return false
      }
      if (filters.tag) {
        const tags = JSON.parse(r.tagsJson || '[]') as string[]
        if (!tags.includes(filters.tag)) return false
      }
      if (filters.hasOverdue && r.overdueInt <= 0) return false
      if (filters.overCreditLimit && !(r.creditLimitInt > 0 && r.balanceInt > r.creditLimitInt)) {
        return false
      }
      if (filters.hasCustody && r.custodyQtyInt <= 0) return false
      return true
    })
    .map((r) => ({
      id: r.id,
      code: r.code,
      partyRole: r.partyRole,
      partyType: r.partyType,
      name: r.name,
      phone: r.phone,
      taxRegNo: r.taxRegNo,
      status: r.status,
      tags: JSON.parse(r.tagsJson || '[]') as string[],
      custId: r.custId,
      hasCustody: r.custodyQtyInt > 0,
      balanceInt: showFinancial ? r.balanceInt : null,
      overdueInt: showFinancial ? r.overdueInt : null,
      creditLimitInt: showFinancial ? r.creditLimitInt : null
    }))
}

export function getCustomer360(
  sqlite: Database.Database,
  actorRole: UserRole,
  partyId: number,
  opts?: { fromDate?: string; toDate?: string }
) {
  const showFinancial = canViewCostAndProfit(actorRole)
  const party = sqlite
    .prepare(
      `SELECT id, code, party_role AS partyRole, party_type AS partyType, name, trade_name AS tradeName,
              phone, tax_reg_no AS taxRegNo, comm_reg_no AS commRegNo, status,
              tags_json AS tagsJson, default_salesperson AS defaultSalesperson,
              payment_terms_days AS paymentTermsDays, credit_limit_int AS creditLimitInt,
              opening_balance_int AS openingBalanceInt, opening_balance_type AS openingBalanceType,
              opening_balance_date AS openingBalanceDate, balance_int AS balanceInt,
              legacy_customer_id AS custId, created_at AS createdAt,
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
       FROM parties WHERE id = ?`
    )
    .get(partyId) as
    | {
        id: number
        code: string
        partyRole: string
        partyType: string
        name: string
        tradeName: string
        phone: string
        taxRegNo: string
        commRegNo: string
        status: string
        tagsJson: string
        defaultSalesperson: string
        paymentTermsDays: number
        creditLimitInt: number
        openingBalanceInt: number
        openingBalanceType: string
        openingBalanceDate: string
        balanceInt: number
        custId: number | null
        createdAt: string
        email: string
        addressLine: string
        addressCity: string
        addressGovernorate: string
      }
    | undefined
  if (!party) throw new Error('العميل غير موجود')

  const custId = party.custId
  const today = new Date().toISOString().slice(0, 10)

  // All-department orders
  const ordersRaw = custId
    ? (sqlite
        .prepare(
          `SELECT id, order_number AS orderNumber, department, status, start_date AS startDate,
                  due_date AS dueDate, qty, selling_price_int AS sellingPriceInt,
                  estimated_cost_int AS estimatedCostInt, actual_cost_int AS actualCostInt,
                  profit_int AS profitInt
           FROM production_orders
           WHERE customer_id = ? AND deleted_at IS NULL
           ORDER BY id DESC`
        )
        .all(custId) as Array<{
        id: number
        orderNumber: string
        department: string
        status: string
        startDate: string
        dueDate: string
        qty: number
        sellingPriceInt: number
        estimatedCostInt: number
        actualCostInt: number
        profitInt: number
      }>)
    : []

  const orders = ordersRaw.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    department: o.department,
    status: o.status,
    startDate: o.startDate,
    dueDate: o.dueDate,
    qty: o.qty,
    sellingPriceInt: o.sellingPriceInt,
    estimatedCostInt: showFinancial ? o.estimatedCostInt : null,
    actualCostInt: showFinancial ? o.actualCostInt : null,
    profitInt: showFinancial ? o.profitInt : null
  }))

  // Invoices & payments -> statement of account & aging
  const invoicesRaw = custId
    ? (sqlite
        .prepare(
          `SELECT id, invoice_number AS invoiceNumber, status, total_amount_int AS totalAmountInt,
                  paid_amount_int AS paidAmountInt, issued_at AS issuedAt, due_date AS dueDate
           FROM invoices
           WHERE customer_id = ? AND status != 'reversed'
           ORDER BY issued_at ASC, id ASC`
        )
        .all(custId) as Array<{
        id: number
        invoiceNumber: string
        status: string
        totalAmountInt: number
        paidAmountInt: number
        issuedAt: string
        dueDate: string
      }>)
    : []

  const paymentsRaw = custId
    ? (sqlite
        .prepare(
          `SELECT ip.id, ip.invoice_id AS invoiceId, i.invoice_number AS invoiceNumber,
                  ip.amount_int AS amountInt, ip.method, ip.paid_at AS paidAt, i.issued_at AS issuedAt
           FROM invoice_payments ip
           JOIN invoices i ON i.id = ip.invoice_id
           WHERE i.customer_id = ? AND i.status != 'reversed'
           ORDER BY ip.paid_at ASC, ip.id ASC`
        )
        .all(custId) as Array<{
        id: number
        invoiceId: number
        invoiceNumber: string
        amountInt: number
        method: string
        paidAt: string
        issuedAt: string
      }>)
    : []

  // Ledger-tied statement entries
  const signedOpening =
    party.openingBalanceInt > 0
      ? party.openingBalanceType === 'credit'
        ? -party.openingBalanceInt
        : party.openingBalanceInt
      : 0

  const ledgerEvents: Array<{
    date: string
    type: 'opening' | 'invoice' | 'payment'
    ref: string
    debitInt: number
    creditInt: number
    runningBalanceInt: number
  }> = []

  let running = 0
  if (signedOpening !== 0) {
    running += signedOpening
    ledgerEvents.push({
      date: party.openingBalanceDate || party.createdAt.slice(0, 10),
      type: 'opening',
      ref: 'رصيد افتتاحي',
      debitInt: signedOpening > 0 ? signedOpening : 0,
      creditInt: signedOpening < 0 ? -signedOpening : 0,
      runningBalanceInt: running
    })
  }

  const combined = [
    ...invoicesRaw.map((i) => ({
      date: i.issuedAt.slice(0, 10),
      type: 'invoice' as const,
      ref: i.invoiceNumber,
      debitInt: i.totalAmountInt,
      creditInt: 0
    })),
    ...paymentsRaw.map((p) => ({
      date: p.paidAt.slice(0, 10),
      type: 'payment' as const,
      ref: `سداد ${p.invoiceNumber}`,
      debitInt: 0,
      creditInt: p.amountInt
    }))
  ].sort((a, b) => a.date.localeCompare(b.date))

  for (const ev of combined) {
    running += ev.debitInt - ev.creditInt
    if (opts?.fromDate && ev.date < opts.fromDate) continue
    if (opts?.toDate && ev.date > opts.toDate) continue
    ledgerEvents.push({ ...ev, runningBalanceInt: running })
  }

  // Aging buckets: 0-30, 31-60, 61-90, 90+
  const aging = { b0_30: 0, b31_60: 0, b61_90: 0, b90Plus: 0 }
  let overdueInt = 0
  let lifetimeSalesInt = 0
  for (const inv of invoicesRaw) {
    lifetimeSalesInt += inv.totalAmountInt
    const unpaid = Math.max(0, inv.totalAmountInt - inv.paidAmountInt)
    if (unpaid <= 0) continue
    const dueMs = new Date(inv.dueDate).getTime()
    const todayMs = new Date(today).getTime()
    const daysPast = Math.floor((todayMs - dueMs) / 86400000)
    if (daysPast > 0) overdueInt += unpaid
    if (daysPast <= 30) aging.b0_30 += unpaid
    else if (daysPast <= 60) aging.b31_60 += unpaid
    else if (daysPast <= 90) aging.b61_90 += unpaid
    else aging.b90Plus += unpaid
  }

  // Average payment days
  let avgPaymentDays = 0
  if (paymentsRaw.length > 0) {
    const totalDays = paymentsRaw.reduce((s, p) => {
      const d = Math.max(
        0,
        Math.round((new Date(p.paidAt).getTime() - new Date(p.issuedAt).getTime()) / 86400000)
      )
      return s + d
    }, 0)
    avgPaymentDays = Number((totalDays / paymentsRaw.length).toFixed(1))
  }

  // Custody balances + movements reconciliation
  const custodyBalances = custId
    ? (sqlite
        .prepare(
          `SELECT sb.id, i.sku, i.name AS itemName, i.unit, sl.code AS locationCode,
                  sl.name_ar AS locationName, sb.qty_int AS qtyInt, sb.updated_at AS updatedAt,
                  CAST(julianday('now') - julianday(sb.updated_at) AS INTEGER) AS daysHeld
           FROM stock_balances sb
           JOIN items i ON i.id = sb.item_id
           JOIN stock_locations sl ON sl.id = sb.location_id
           WHERE sb.owner_type = 'customer' AND sb.owner_customer_id = ? AND sb.qty_int > 0`
        )
        .all(custId) as Array<{
        id: number
        sku: string
        itemName: string
        unit: string
        locationCode: string
        locationName: string
        qtyInt: number
        updatedAt: string
        daysHeld: number
      }>)
    : []

  const custodyMovements = custId
    ? (sqlite
        .prepare(
          `SELECT movement_type AS movementType, COALESCE(SUM(qty_int), 0) AS qtyInt
           FROM stock_movements
           WHERE owner_type = 'customer' AND owner_customer_id = ?
           GROUP BY movement_type`
        )
        .all(custId) as Array<{ movementType: string; qtyInt: number }>)
    : []

  const movMap = new Map(custodyMovements.map((m) => [m.movementType, m.qtyInt]))
  const custodyReconciliation = {
    receivedInt: movMap.get('customer_receipt') ?? 0,
    usedInt: movMap.get('issue_to_order') ?? 0,
    returnedInt: movMap.get('customer_return') ?? 0,
    wasteInt: movMap.get('waste') ?? 0,
    remainingInt: custodyBalances.reduce((s, b) => s + b.qtyInt, 0)
  }

  // Designs used across DTF & LC
  const designs = custId
    ? [
        ...(sqlite
          .prepare(
            `SELECT d.design_name AS designName, d.image_path AS imagePath, 'dtf' AS department,
                    po.order_number AS orderNumber
             FROM dtf_order_designs d
             JOIN production_orders po ON po.id = d.production_order_id
             WHERE po.customer_id = ?`
          )
          .all(custId) as Array<Record<string, unknown>>),
        ...(sqlite
          .prepare(
            `SELECT l.design_name AS designName, l.preview_image_path AS imagePath, 'lc' AS department,
                    po.order_number AS orderNumber
             FROM lc_order_lines l
             JOIN production_orders po ON po.id = l.production_order_id
             WHERE po.customer_id = ?`
          )
          .all(custId) as Array<Record<string, unknown>>)
      ]
    : []

  const contacts = sqlite
    .prepare(
      `SELECT id, name, role, phone, whatsapp, email, is_primary AS isPrimary, notes
       FROM party_contacts WHERE party_id = ?`
    )
    .all(partyId)
  const addresses = sqlite
    .prepare(
      `SELECT id, address_type AS addressType, governorate, city, address_line AS addressLine, is_primary AS isPrimary
       FROM party_addresses WHERE party_id = ?`
    )
    .all(partyId)
  const specs = listPartySpecs(sqlite, partyId)
  const priceOverrides = showFinancial
    ? sqlite
        .prepare(
          `SELECT id, department, service_or_item_code AS serviceOrItemCode, override_mode AS overrideMode,
                  value_int AS valueInt, valid_from AS validFrom, valid_to AS validTo, notes
           FROM party_price_overrides WHERE party_id = ?`
        )
        .all(partyId)
    : []

  const activities = sqlite
    .prepare(
      `SELECT id, activity_type AS activityType, summary, follow_up_date AS followUpDate,
              status, created_at AS createdAt
       FROM party_activity_logs WHERE party_id = ? ORDER BY id DESC`
    )
    .all(partyId)
  const documents = sqlite
    .prepare(
      `SELECT id, title, file_path AS filePath, created_at AS createdAt
       FROM party_documents WHERE party_id = ? ORDER BY id DESC`
    )
    .all(partyId)

  const creditUsedPct =
    party.creditLimitInt > 0
      ? Number(((running / party.creditLimitInt) * 100).toFixed(1))
      : 0

  return {
    party: {
      ...party,
      tags: JSON.parse(party.tagsJson || '[]') as string[],
      creditLimitInt: showFinancial ? party.creditLimitInt : null,
      balanceInt: showFinancial ? running : null
    },
    overview: {
      balanceInt: showFinancial ? running : null,
      overdueInt: showFinancial ? overdueInt : null,
      creditLimitInt: showFinancial ? party.creditLimitInt : null,
      creditUsedPct: showFinancial ? creditUsedPct : null,
      lastOrderDate: orders[0]?.startDate ?? null,
      lifetimeSalesInt: showFinancial ? lifetimeSalesInt : null,
      avgPaymentDays
    },
    orders,
    financial: {
      statement: showFinancial ? ledgerEvents : [],
      statementClosingBalanceInt: showFinancial ? running : null,
      invoices: showFinancial ? invoicesRaw : [],
      payments: showFinancial ? paymentsRaw : [],
      aging: showFinancial ? aging : null
    },
    custody: {
      balances: custodyBalances,
      reconciliation: custodyReconciliation
    },
    designs,
    specs,
    priceOverrides,
    contacts,
    addresses,
    activities,
    documents
  }
}

export function addPartyActivityLog(
  sqlite: Database.Database,
  actorUserId: number,
  input: {
    partyId: number
    activityType: 'call' | 'visit' | 'complaint' | 'note'
    summary: string
    followUpDate?: string
    status?: 'open' | 'done'
  }
) {
  const res = sqlite
    .prepare(
      `INSERT INTO party_activity_logs (party_id, activity_type, summary, follow_up_date, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.partyId,
      input.activityType,
      input.summary,
      input.followUpDate ?? '',
      input.status ?? 'open',
      actorUserId,
      new Date().toISOString()
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'PARTY_ACTIVITY_ADD',
    tableName: 'party_activity_logs',
    recordId: String(res.lastInsertRowid),
    newValue: input
  })
  return { id: Number(res.lastInsertRowid) }
}

export function addPartyDocument(
  sqlite: Database.Database,
  actorUserId: number,
  input: { partyId: number; title: string; filePath: string }
) {
  const res = sqlite
    .prepare(
      `INSERT INTO party_documents (party_id, title, file_path, created_by, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(input.partyId, input.title, input.filePath, actorUserId, new Date().toISOString())
  return { id: Number(res.lastInsertRowid) }
}

export function getCustomerReminders(sqlite: Database.Database) {
  const today = new Date().toISOString().slice(0, 10)
  const custodyDays = getSettingNum(sqlite, 'cus_custody_alert_days', 30)

  const followUps = sqlite
    .prepare(
      `SELECT l.id, p.name AS partyName, l.summary, l.follow_up_date AS followUpDate
       FROM party_activity_logs l
       JOIN parties p ON p.id = l.party_id
       WHERE l.status = 'open' AND l.follow_up_date != '' AND l.follow_up_date <= ?`
    )
    .all(today) as Array<{ id: number; partyName: string; summary: string; followUpDate: string }>

  const overCredit = sqlite
    .prepare(
      `SELECT id, name, balance_int AS balanceInt, credit_limit_int AS creditLimitInt
       FROM parties WHERE deleted_at IS NULL AND credit_limit_int > 0 AND balance_int > credit_limit_int`
    )
    .all() as Array<{ id: number; name: string; balanceInt: number; creditLimitInt: number }>

  const overdueInvoices = sqlite
    .prepare(
      `SELECT i.id, i.invoice_number AS invoiceNumber, c.name AS customerName, i.due_date AS dueDate
       FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       WHERE i.status != 'reversed' AND i.due_date < ? AND i.total_amount_int > i.paid_amount_int`
    )
    .all(today) as Array<{ id: number; invoiceNumber: string; customerName: string; dueDate: string }>

  const oldCustody = sqlite
    .prepare(
      `SELECT sb.id, c.name AS customerName, i.name AS itemName,
              CAST(julianday('now') - julianday(sb.updated_at) AS INTEGER) AS daysHeld
       FROM stock_balances sb
       JOIN customers c ON c.id = sb.owner_customer_id
       JOIN items i ON i.id = sb.item_id
       WHERE sb.owner_type = 'customer' AND sb.qty_int > 0
         AND julianday('now') - julianday(sb.updated_at) >= ?`
    )
    .all(custodyDays) as Array<{
    id: number
    customerName: string
    itemName: string
    daysHeld: number
  }>

  return {
    followUps,
    overCredit,
    overdueInvoices,
    oldCustody,
    totalAlerts:
      followUps.length + overCredit.length + overdueInvoices.length + oldCustody.length
  }
}
