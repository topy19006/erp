import type Database from 'better-sqlite3'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import { postSystemJournalEntry } from '@main/modules/accounting/service'

export function postDtfMaterialIssueToWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  ownerType: 'own' | 'customer'
): void {
  if (ownerType === 'customer' || amountInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `صرف خامات DTF إلى التشغيل - ${orderNumber}`,
    referenceType: 'dtf_order_issue',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: amountInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: amountInt }
    ]
  })
}

export function postDtfLaborAndOverheadToWip(
  sqlite: Database.Database,
  refLabel: string,
  refId: number,
  laborInt: number,
  overheadInt: number
): void {
  const total = laborInt + overheadInt
  if (total <= 0) return

  const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = [
    { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: total, creditInt: 0 }
  ]
  if (laborInt > 0) lines.push({ accountCode: getMappedAccountCode(sqlite, 'wages_payable'), debitInt: 0, creditInt: laborInt })
  if (overheadInt > 0) lines.push({ accountCode: getMappedAccountCode(sqlite, 'overhead_applied'), debitInt: 0, creditInt: overheadInt })

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `تحميل عمالة ومصاريف DTF - ${refLabel}`,
    referenceType: 'dtf_loh',
    referenceId: String(refId),
    lines
  })
}

export function postDtfWasteFromWip(
  sqlite: Database.Database,
  refLabel: string,
  refId: number,
  wasteInt: number,
  ownerType: 'own' | 'customer'
): void {
  if (ownerType === 'customer' || wasteInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `هالك تشغيل DTF - ${refLabel}`,
    referenceType: 'dtf_waste',
    referenceId: String(refId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: wasteInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: wasteInt }
    ]
  })
}

export function postDtfCompletion(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  sourceType: 'internal_sewing' | 'external'
): void {
  if (amountInt <= 0) return

  if (sourceType === 'internal_sewing') {
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: `تحويل خدمة طباعة DTF داخلية للخياطة - ${orderNumber}`,
      referenceType: 'dtf_internal_transfer',
      referenceId: String(orderId),
      lines: [
        { accountCode: getMappedAccountCode(sqlite, 'cogs'), debitInt: amountInt, creditInt: 0 },
        { accountCode: getMappedAccountCode(sqlite, 'internal_elimination'), debitInt: 0, creditInt: amountInt }
      ]
    })
    return
  }

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `إتمام إنتاج تام DTF - ${orderNumber}`,
    referenceType: 'dtf_finished_goods',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'finished_goods'), debitInt: amountInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: amountInt }
    ]
  })
}
