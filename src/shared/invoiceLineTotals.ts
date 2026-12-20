import { MONEY_SCALE } from './money'

export interface InvoiceLineMoneyInput {
  qtyX1000: number
  unitPriceInt: number
  discountInt: number
  vatRatePctInt: number
}

export interface InvoiceLineGrossTotals {
  /** (كمية × سعر الوحدة) − خصم السطر، بمقياس الفلوس ×10000. */
  baseInt: number
  /** ضريبة السطر على أساسه لوحده، من غير نصيبه من خصم الفاتورة أو الإضافات. */
  vatInt: number
  totalInt: number
}

/**
 * إجمالي السطر في وضع «قبل الخصم والإضافات».
 *
 * المقاييس: الكمية ×1000، الفلوس ×10000، ونسبة الضريبة كمان ×10000
 * (يعني 14% = 140000). عشان كده القسمة على 100 × MONEY_SCALE مرة واحدة بس.
 */
export function grossLineTotals(line: InvoiceLineMoneyInput): InvoiceLineGrossTotals {
  const baseInt = Math.round((line.qtyX1000 / 1000) * line.unitPriceInt - line.discountInt)
  const vatInt = Math.round((baseInt * line.vatRatePctInt) / (100 * MONEY_SCALE))
  return { baseInt, vatInt, totalInt: baseInt + vatInt }
}
