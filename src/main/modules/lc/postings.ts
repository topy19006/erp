import type Database from 'better-sqlite3'
import { postBalancedJournalEntry } from '@main/modules/accounting/service'

export function postLcMaterialIssueToWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  ownerType: 'own' | 'customer' | 'remnant'
): void {
  if (ownerType === 'customer' || amountInt <= 0) return

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-LC-ISS-${orderId}-${Date.now()}`,
    description: `صرف خامات قسم القص والنقش إلى التشغيل - ${orderNumber}`,
    referenceType: 'lc_order_issue',
    referenceId: String(orderId),
    lines: [
      { accountCode: '1310', debitInt: amountInt, creditInt: 0 },
      { accountCode: '1300', debitInt: 0, creditInt: amountInt }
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
    { accountCode: '1310', debitInt: total, creditInt: 0 }
  ]
  if (laborInt > 0) lines.push({ accountCode: '2200', debitInt: 0, creditInt: laborInt })
  if (overheadInt > 0) lines.push({ accountCode: '5260', debitInt: 0, creditInt: overheadInt })

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-LC-LOH-${refId}-${Date.now()}`,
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

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-LC-WST-${refId}-${Date.now()}`,
    description: `هالك تشغيل قسم القص والنقش - ${refLabel}`,
    referenceType: 'lc_waste',
    referenceId: String(refId),
    lines: [
      { accountCode: '5150', debitInt: wasteInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: wasteInt }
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

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-LC-REM-${refId}-${Date.now()}`,
    description: `إرجاع بواقي خامات صالحة للمخزن - ${refLabel}`,
    referenceType: 'lc_remnant_return',
    referenceId: String(refId),
    lines: [
      { accountCode: '1300', debitInt: remnantValueInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: remnantValueInt }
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
    postBalancedJournalEntry(sqlite, {
      entryNumber: `JE-LC-INT-${orderId}-${Date.now()}`,
      description: `تحويل خدمة قص ونقش داخلية - ${orderNumber}`,
      referenceType: 'lc_internal_transfer',
      referenceId: String(orderId),
      lines: [
        { accountCode: '5100', debitInt: amountInt, creditInt: 0 },
        { accountCode: '4900', debitInt: 0, creditInt: amountInt }
      ]
    })
    return
  }

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-LC-FG-${orderId}-${Date.now()}`,
    description: `إتمام إنتاج تام قسم القص والنقش - ${orderNumber}`,
    referenceType: 'lc_finished_goods',
    referenceId: String(orderId),
    lines: [
      { accountCode: '1320', debitInt: amountInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: amountInt }
    ]
  })
}
