import type Database from 'better-sqlite3'
import { postBalancedJournalEntry } from '@main/modules/accounting/service'

export function postDtfMaterialIssueToWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  ownerType: 'own' | 'customer'
): void {
  if (ownerType === 'customer' || amountInt <= 0) return

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-DTF-ISS-${orderId}-${Date.now()}`,
    description: `صرف خامات DTF إلى التشغيل - ${orderNumber}`,
    referenceType: 'dtf_order_issue',
    referenceId: String(orderId),
    lines: [
      { accountCode: '1310', debitInt: amountInt, creditInt: 0 },
      { accountCode: '1300', debitInt: 0, creditInt: amountInt }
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
    { accountCode: '1310', debitInt: total, creditInt: 0 }
  ]
  if (laborInt > 0) lines.push({ accountCode: '2200', debitInt: 0, creditInt: laborInt })
  if (overheadInt > 0) lines.push({ accountCode: '5260', debitInt: 0, creditInt: overheadInt })

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-DTF-LOH-${refId}-${Date.now()}`,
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

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-DTF-WST-${refId}-${Date.now()}`,
    description: `هالك تشغيل DTF - ${refLabel}`,
    referenceType: 'dtf_waste',
    referenceId: String(refId),
    lines: [
      { accountCode: '5150', debitInt: wasteInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: wasteInt }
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
    postBalancedJournalEntry(sqlite, {
      entryNumber: `JE-DTF-INT-${orderId}-${Date.now()}`,
      description: `تحويل خدمة طباعة DTF داخلية للخياطة - ${orderNumber}`,
      referenceType: 'dtf_internal_transfer',
      referenceId: String(orderId),
      lines: [
        { accountCode: '5100', debitInt: amountInt, creditInt: 0 },
        { accountCode: '4900', debitInt: 0, creditInt: amountInt }
      ]
    })
    return
  }

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-DTF-FG-${orderId}-${Date.now()}`,
    description: `إتمام إنتاج تام DTF - ${orderNumber}`,
    referenceType: 'dtf_finished_goods',
    referenceId: String(orderId),
    lines: [
      { accountCode: '1320', debitInt: amountInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: amountInt }
    ]
  })
}
