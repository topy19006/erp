import type Database from 'better-sqlite3'
import { computePriceMatrix, type PriceMatrixResult } from '@shared/priceMatrix'
import { computeCost } from './service'
import { listRecipeOperations } from './recipeOperations'

/**
 * مصفوفة السعر (الحل 5) مربوطة بالوصفة الحقيقية.
 *
 * الأرقام اللي بتدخل المصفوفة مش مكتوبة في الشاشة: تكلفة القطعة المتغيرة
 * وثابت الأمر بيتجمعوا من محرك التكلفة (خامات + عمالة + هالك + أعباء) ومن
 * عمليات الوصفة (اللي بتتحسب من سعر ساعة المركز). الشاشة بتعرض المكوّنات جنب
 * المصفوفة عشان أي خلية تتحسب بالإيد من اللي مكتوب.
 *
 * لو الوصفة فيها عمليات على مراكز عمل ودقائق عمالة مكتوبة بالإيد، الحساب
 * بيقف: نفس التكلفة كانت هتتحسب مرتين.
 */

export interface PriceMatrixQueryInput {
  recipeId: number
  marginPct: number
  quantities: number[]
  colorCounts: number[]
  setupPerColorEgp: number
  minMarginPct?: number
}

export interface PriceMatrixViewDto extends PriceMatrixResult {
  recipeId: number
  recipeName: string
  perPieceCostEgp: number
  fixedPerOrderEgp: number
  setupPerColorEgp: number
  operationsPerPieceEgp: number
  operationsPerOrderEgp: number
  /** تفصيل تكلفة القطعة المتغيرة — مجموعها لازم يساوي perPieceCostEgp. */
  perPieceBreakdown: {
    materialsEgp: number
    laborEgp: number
    wasteEgp: number
    overheadEgp: number
    operationsEgp: number
  }
  /** تفصيل ثابت الأمر — مجموعه لازم يساوي fixedPerOrderEgp. */
  perOrderBreakdown: {
    materialsEgp: number
    wasteEgp: number
    overheadEgp: number
    operationsEgp: number
  }
  warnings: string[]
}

export function buildPriceMatrix(
  sqlite: Database.Database,
  input: PriceMatrixQueryInput
): PriceMatrixViewDto {
  const recipe = sqlite
    .prepare(
      `SELECT name_ar AS nameAr, labor_minutes_per_piece_x1000 AS laborMinutesX1000
       FROM cost_recipes WHERE id = ?`
    )
    .get(input.recipeId) as { nameAr: string; laborMinutesX1000: number } | undefined
  if (!recipe) throw new Error('الوصفة غير موجودة')

  const quantities = input.quantities.filter((q) => Number.isInteger(q) && q > 0)
  if (quantities.length === 0) throw new Error('لازم كمية واحدة على الأقل')
  const qty = Math.max(...quantities)

  const cost = computeCost(sqlite, { recipeId: input.recipeId, qty })
  const ops = listRecipeOperations(sqlite, input.recipeId, 1)

  if (ops.lines.length > 0 && recipe.laborMinutesX1000 > 0) {
    throw new Error(
      'العمالة محسوبة مرتين: الوصفة فيها عمليات على مراكز عمل سعر ساعتها داخل فيه الأجر، وفي نفس الوقت دقائق عمالة مكتوبة على الوصفة — صفّر دقائق العمالة أو شيل العمليات'
    )
  }

  const perPieceCostEgp = Number((cost.variableCostPerPieceEgp + ops.perPieceEgp).toFixed(4))
  const fixedPerOrderEgp = Number(
    (
      cost.materialPerOrderEgp +
      cost.wastePerOrderEgp +
      cost.overheadPerOrderEgp +
      ops.perOrderEgp
    ).toFixed(4)
  )

  const warnings: string[] = []
  const maxColors = input.colorCounts.reduce((max, c) => (Number.isInteger(c) && c > max ? c : max), 0)
  if (maxColors > 0 && !(input.setupPerColorEgp > 0)) {
    warnings.push('تجهيز اللون متسجل صفر — الألوان مش محمّلة بأي تكلفة في المصفوفة دي')
  }

  const matrix = computePriceMatrix({
    perPieceCostEgp,
    fixedPerOrderEgp,
    setupPerColorEgp: input.setupPerColorEgp,
    quantities,
    colorCounts: input.colorCounts,
    marginPct: input.marginPct,
    minMarginPct: input.minMarginPct
  })

  return {
    ...matrix,
    recipeId: input.recipeId,
    recipeName: recipe.nameAr,
    perPieceCostEgp,
    fixedPerOrderEgp,
    setupPerColorEgp: input.setupPerColorEgp,
    operationsPerPieceEgp: ops.perPieceEgp,
    operationsPerOrderEgp: ops.perOrderEgp,
    perPieceBreakdown: {
      materialsEgp: cost.materialPerPieceEgp,
      laborEgp: cost.laborPerPieceEgp,
      wasteEgp: cost.wastePerPieceEgp,
      overheadEgp: cost.overheadPerPieceEgp,
      operationsEgp: ops.perPieceEgp
    },
    perOrderBreakdown: {
      materialsEgp: cost.materialPerOrderEgp,
      wasteEgp: cost.wastePerOrderEgp,
      overheadEgp: cost.overheadPerOrderEgp,
      operationsEgp: ops.perOrderEgp
    },
    warnings
  }
}
