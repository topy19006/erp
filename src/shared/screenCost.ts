/**
 * تكلفة استخدام الشبلونة (حل 15).
 *
 * الشبلونة بتتكلف مرة واحدة (البرواز + الشد)، وعمرها المتوقع عدد طبقات،
 * فحصة الطبقة الواحدة = (برواز + شد) ÷ العمر. المستهلكات اللي بتتصرف كل طبقة
 * (إيمولشن + فيلم + كيماويات) بتتحسب كاملة على الطبقة.
 *
 * مهم: الحساب بالطبقات مش بالقطع. أمر بلونين على 100 قطعة = 200 طبقة،
 * وبعمر 50 طبقة الشغل ده بياكل 4 شبلونات من ناحية البرواز والشد — وده بيظهر
 * تلقائيًا في حصة الطبقة (4 × سعر البرواز والشد ÷ 200 = نفس الناتج).
 *
 * كل المبالغ بأعداد صحيحة مضروبة في 10000 زي باقي البرنامج (money int).
 */

export const SCREEN_MONEY_SCALE = 10000

export interface ScreenCostInput {
  frameCostInt: number
  meshCostInt: number
  emulsionCostInt: number
  filmCostInt: number
  chemicalCostInt: number
  /** عدد الاستخدامات المتوقعة قبل ما الشبلونة تتشال. */
  maxUses: number
}

export interface ScreenCostBreakdown {
  /** حصة الاستخدام الواحد من البرواز والشد. */
  durablePerUseInt: number
  /** المستهلكات المصروفة على كل استخدام. */
  consumablesPerUseInt: number
  /** الإجمالي لكل استخدام. */
  perUseInt: number
}

/** تكلفة الشبلونة لكل استخدام — العمر لازم يكون أكبر من صفر. */
export function screenCostPerUse(input: ScreenCostInput): ScreenCostBreakdown {
  const maxUses = Math.max(1, Math.round(input.maxUses || 0))
  const durable = Math.max(0, input.frameCostInt) + Math.max(0, input.meshCostInt)
  const durablePerUseInt = Math.round(durable / maxUses)
  const consumablesPerUseInt =
    Math.max(0, input.emulsionCostInt) +
    Math.max(0, input.filmCostInt) +
    Math.max(0, input.chemicalCostInt)
  return {
    durablePerUseInt,
    consumablesPerUseInt,
    perUseInt: durablePerUseInt + consumablesPerUseInt
  }
}

export interface OrderScreenCostResult {
  screens: number
  /** عدد الطبقات = عدد القطع × عدد الألوان (لكل شبلونة طبقة على كل قطعة). */
  impressions: number
  totalInt: number
  /** حصة القطعة الواحدة من تكلفة الشبلونات. */
  perPieceInt: number
}

/**
 * تكلفة الشبلونات على أمر: كل شبلونة بتتصرف مرة لكل قطعة،
 * فالإجمالي = مجموع (حصة الاستخدام × عدد القطع) لكل شبلونة.
 */
export function orderScreenCost(
  screens: ScreenCostInput[],
  qty: number
): OrderScreenCostResult {
  const pieces = Math.max(0, Math.round(qty || 0))
  const totalInt = screens.reduce(
    (sum, screen) => sum + screenCostPerUse(screen).perUseInt * pieces,
    0
  )
  return {
    screens: screens.length,
    impressions: pieces * screens.length,
    totalInt,
    perPieceInt: pieces > 0 ? Math.round(totalInt / pieces) : 0
  }
}
