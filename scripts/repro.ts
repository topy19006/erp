import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts, createAndIssueInvoice } from '@main/modules/accounting/service'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import { generateReport } from '@main/modules/reports/service'

const { sqlite } = openDatabase(':memory:')
ensureSchemaAndIndexes(sqlite)
seedDatabaseIfEmpty(sqlite)
ensureDefaultChartOfAccounts(sqlite)
const ink = sqlite.prepare(`SELECT * FROM silk_ink_types LIMIT 1`).get() as any
const cust = sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as any
const user = sqlite.prepare(`SELECT id, role FROM users LIMIT 1`).get() as any
console.log('ink', ink, 'cust', cust, 'user', user)
const order = createSilkOrderV2(sqlite, user.id, 'admin', {
  sourceType: 'direct', customerId: cust.id, productName: 'تيشيرت', designName: 'شعار',
  positionsText: 'صدر', pressType: 'manual_carousel', fabricType: 'cotton', priority: 'normal',
  startDate: '2026-12-15', dueDate: '2026-12-20', designImagePath: '', designVersion: 'v1',
  customerApproved: true, isRush: false, sellingPricePerPiece: 95, approveImmediately: true,
  matrix: [{ size: 'L', garmentColor: 'أبيض', qty: 120, blanksSource: 'customer', blankItemId: null }],
  colors: [{ colorName: 'أسود', isUnderbase: false, inkTypeId: ink.id, meshCount: 55, areaCm2: 300, coveragePct: 60, screenMode: 'new' }]
} as any)
const po = sqlite.prepare(`SELECT id, qty, estimated_cost_int, selling_price_int, profit_int, profit_margin_pct_int FROM production_orders WHERE id = ?`).get(order.id)
console.log('PO', po)
console.log('DETAIL est/sell', (order as any).estimatedCostInt, (order as any).sellingPriceInt, 'qty', (order as any).qty)
const lines = sqlite.prepare(`SELECT category, description, estimated_int FROM order_cost_lines WHERE production_order_id = ?`).all(order.id)
console.log('LINES', lines)
const inv = createAndIssueInvoice(sqlite, user.id, { customerId: cust.id, productionOrderId: order.id, totalAmount: 11400, vatRate: 14, dueDate: '2026-12-25' })
console.log('INV', inv)
const tax = sqlite.prepare(`SELECT * FROM invoice_tax_details WHERE invoice_id = ?`).get(inv.id)
console.log('TAX', tax)
const jl = sqlite.prepare(`SELECT a.code, jl.debit_int, jl.credit_int FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN journal_entries je ON je.id = jl.journal_entry_id WHERE je.reference_type='invoice' AND je.reference_id = ?`).all(String(inv.id))
console.log('JL', jl)
const rep = generateReport(sqlite, 'admin', { reportType: 'profit_by_order', from: '2020-01-01', to: '2030-12-31' } as any)
console.log('REPORT', JSON.stringify(rep.rows))
