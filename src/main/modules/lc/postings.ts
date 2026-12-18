import type Database from 'better-sqlite3'
import { getMappedAccountCode } from '@main/modules/accounting/accountMapping'
import { postSystemJournalEntry } from '@main/modules/accounting/service'

export function postLcMaterialIssueToWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  ownerType: 'own' | 'customer' | 'remnant'
): void {
  if (ownerType === 'customer' || amountInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `صرف خامات قسم القص والنقش إلى التشغيل - ${orderNumber}`,
    referenceType: 'lc_order_issue',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: amountInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: amountInt }
    ]
  })
}

export function postLcLaborAndOverheadToWip(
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
    description: `تحميل عمالة ومصاريف قسم القص والنقش - ${refLabel}`,
    referenceType: 'lc_loh',
    referenceId: String(refId),
    lines
  })
}

export function postLcWasteFromWip(
  sqlite: Database.Database,
  refLabel: string,
  refId: number,
  wasteInt: number,
  ownerType: 'own' | 'customer' | 'remnant'
): void {
  if (ownerType === 'customer' || wasteInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `هالك تشغيل قسم القص والنقش - ${refLabel}`,
    referenceType: 'lc_waste',
    referenceId: String(refId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: wasteInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: wasteInt }
    ]
  })
}

export function postLcRemnantReturnToStock(
  sqlite: Database.Database,
  refLabel: string,
  refId: number,
  remnantValueInt: number,
  ownerType: 'own' | 'customer' | 'remnant'
): void {
  if (ownerType === 'customer' || remnantValueInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `إرجاع بواقي خامات صالحة للمخزن - ${refLabel}`,
    referenceType: 'lc_remnant_return',
    referenceId: String(refId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: remnantValueInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: remnantValueInt }
    ]
  })
}

export function postLcCompletion(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  sourceType: 'internal' | 'external'
): void {
  if (amountInt <= 0) return

  if (sourceType === 'internal') {
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: `تحويل خدمة قص ونقش داخلية - ${orderNumber}`,
      referenceType: 'lc_internal_transfer',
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
    description: `إتمام إنتاج تام قسم القص والنقش - ${orderNumber}`,
    referenceType: 'lc_finished_goods',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'finished_goods'), debitInt: amountInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: amountInt }
    ]
  })
}
