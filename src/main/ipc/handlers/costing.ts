import { z } from 'zod'
import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import {
  ComputeCostSchema,
  CostSnapshotRefSchema,
  CreateApprovedOrderSchema,
  SaveCostMaterialSchema,
  SaveCostRecipeSchema,
  QuoteConversionStatsSchema,
  PriceHistoryFilterSchema
} from '@shared/contracts'
import { createApprovedOrder } from '@main/modules/costing/approval'
import { buildPriceMatrix } from '@main/modules/costing/priceMatrix'
import { getQuoteConversionStats, listQuotesForFollowUp } from '@main/modules/costing/quoteValidity'
import { listPriceHistory } from '@main/modules/costing/priceHistory'
import {
  deleteUnitConversion,
  listMissingConversions,
  listUnitConversions,
  saveUnitConversion
} from '@main/modules/costing/units'
import { repriceLcQuotation } from '@main/modules/lc/pricing'
import {
  assignPartyLevel,
  deletePriceLevel,
  listPartyLevels,
  listPriceLevels,
  savePriceLevel
} from '@main/modules/costing/priceLevels'
import {
  deleteRecipeOperation,
  listRecipeOperations,
  saveRecipeOperation
} from '@main/modules/costing/recipeOperations'
import {
  computeCost,
  deleteCostMaterial,
  deleteCostRecipe,
  getCostSnapshot,
  listCostMaterials,
  listCostRecipes,
  saveCostMaterial,
  saveCostRecipe
} from '@main/modules/costing/service'

const DepartmentFilterSchema = z.object({
  department: z.enum(['silk_screen', 'dtf', 'lc', 'sewing']).optional()
})

const IdSchema = z.object({ id: z.number().int().positive() })

/** عمليات الوصفة (الحل 2): القراءة بالكمية عشان توزيع زمن الأمر يبان صح. */
const RecipeOperationsQuerySchema = z.object({
  recipeId: z.number().int().positive(),
  qty: z.number().int().positive().max(1_000_000).optional()
})

/** مصفوفة السعر (الحل 5): كميات × ألوان بهامش، مبنية على تكلفة الوصفة. */
const PriceMatrixSchema = z.object({
  recipeId: z.number().int().positive(),
  marginPct: z.number().finite().min(0).max(99.99),
  priceLevelId: z.number().int().positive().nullable().optional(),
  urgency: z.enum(['normal', 'fast', 'urgent']).optional(),
  quantities: z.array(z.number().int().positive().max(1_000_000)).min(1).max(20),
  colorCounts: z.array(z.number().int().min(0).max(20)).min(1).max(12),
  setupPerColorEgp: z.number().finite().min(0).max(10_000_000),
  minMarginPct: z.number().finite().min(0).max(100).optional()
})

/** مستويات التسعير (حل 8): كل مستوى بهامشه، والافتراضي واحد بس. */
/** وحدات القياس والتحويل (حل 17): المعامل بين وحدة الشراء ووحدة الاستهلاك. */
const SaveUnitConversionSchema = z.object({
  materialUnit: z.enum(['kg', 'g', 'l', 'ml', 'm', 'm2', 'piece', 'sheet', 'hour']),
  recipeUnit: z.enum(['g', 'kg', 'ml', 'l', 'cm', 'm', 'cm2', 'm2', 'piece', 'sheet', 'hour']),
  factor: z.number().finite().positive().max(1_000_000),
  note: z.string().max(200).optional()
})

const SavePriceLevelSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().trim().min(1).max(30),
  nameAr: z.string().trim().min(1).max(120),
  marginPct: z.number().finite().min(0).max(99.99),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional()
})

const AssignPartyLevelSchema = z.object({
  partyId: z.number().int().positive(),
  priceLevelId: z.number().int().positive().nullable()
})

const SaveRecipeOperationSchema = z.object({
  id: z.number().int().positive().optional(),
  recipeId: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  workCenterId: z.number().int().positive().nullable().optional(),
  minutesPerPiece: z.number().finite().min(0).max(100_000),
  minutesPerOrder: z.number().finite().min(0).max(1_000_000),
  seq: z.number().int().min(0).optional()
})

/** أوامر محرك التكلفة: الخامات والأسعار، الوصفات، الحساب، والنسخ المجمّدة. */
export function costingHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'costing:materials',
      input: DepartmentFilterSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listCostMaterials(ctx.sqlite, input.department)
    }),
    command({
      channel: 'costing:save-material',
      input: SaveCostMaterialSchema,
      handler: ({ ctx, session, input }) => saveCostMaterial(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'costing:delete-material',
      input: IdSchema,
      handler: ({ ctx, session, input }) => {
        deleteCostMaterial(ctx.sqlite, session.userId, input.id)
        return { ok: true }
      }
    }),
    command({
      channel: 'costing:recipes',
      input: DepartmentFilterSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listCostRecipes(ctx.sqlite, input.department)
    }),
    command({
      channel: 'costing:save-recipe',
      input: SaveCostRecipeSchema,
      handler: ({ ctx, session, input }) => saveCostRecipe(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'costing:delete-recipe',
      input: IdSchema,
      handler: ({ ctx, session, input }) => {
        deleteCostRecipe(ctx.sqlite, session.userId, input.id)
        return { ok: true }
      }
    }),
    command({
      channel: 'costing:compute',
      input: ComputeCostSchema,
      handler: ({ ctx, input }) => computeCost(ctx.sqlite, input)
    }),
    command({
      channel: 'pricing:unit-conversions',
      input: z.object({}),
      emptyInputIsValid: true,
      handler: ({ ctx }) => listUnitConversions(ctx.sqlite)
    }),
    command({
      channel: 'pricing:missing-conversions',
      input: z.object({}),
      emptyInputIsValid: true,
      handler: ({ ctx }) => listMissingConversions(ctx.sqlite)
    }),
    command({
      channel: 'pricing:save-unit-conversion',
      input: SaveUnitConversionSchema,
      handler: ({ ctx, session, input }) => saveUnitConversion(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'pricing:delete-unit-conversion',
      input: IdSchema,
      handler: ({ ctx, session, input }) => deleteUnitConversion(ctx.sqlite, session.userId, input.id)
    }),
    command({
      channel: 'pricing:price-levels',
      input: z.object({}),
      emptyInputIsValid: true,
      handler: ({ ctx }) => listPriceLevels(ctx.sqlite)
    }),
    command({
      channel: 'pricing:save-price-level',
      input: SavePriceLevelSchema,
      handler: ({ ctx, session, input }) => savePriceLevel(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'pricing:delete-price-level',
      input: IdSchema,
      handler: ({ ctx, session, input }) => deletePriceLevel(ctx.sqlite, session.userId, input.id)
    }),
    command({
      channel: 'pricing:party-levels',
      input: z.object({}),
      emptyInputIsValid: true,
      handler: ({ ctx }) => listPartyLevels(ctx.sqlite)
    }),
    command({
      channel: 'pricing:assign-party-level',
      input: AssignPartyLevelSchema,
      handler: ({ ctx, session, input }) => assignPartyLevel(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'pricing:quotes-followup',
      input: z.object({ today: z.string().max(20).optional() }),
      emptyInputIsValid: true,
      handler: ({ ctx, input }) =>
        listQuotesForFollowUp(ctx.sqlite, input.today ?? new Date().toISOString())
    }),
    command({
      channel: 'pricing:quote-conversion-stats',
      input: QuoteConversionStatsSchema,
      handler: ({ ctx, input }) => getQuoteConversionStats(ctx.sqlite, input)
    }),
    command({
      channel: 'pricing:reprice-lc-quotation',
      input: z.object({ quotationId: z.number().int().positive(), today: z.string().max(20).optional() }),
      handler: ({ ctx, session, input }) =>
        repriceLcQuotation(
          ctx.sqlite,
          session.userId,
          session.role,
          input.quotationId,
          input.today ?? new Date().toISOString().slice(0, 10)
        )
    }),
    command({
      channel: 'costing:price-matrix',
      input: PriceMatrixSchema,
      handler: ({ ctx, input }) => buildPriceMatrix(ctx.sqlite, input)
    }),
    command({
      channel: 'costing:recipe-operations',
      input: RecipeOperationsQuerySchema,
      handler: ({ ctx, input }) => listRecipeOperations(ctx.sqlite, input.recipeId, input.qty ?? 1)
    }),
    command({
      channel: 'costing:save-recipe-operation',
      input: SaveRecipeOperationSchema,
      handler: ({ ctx, session, input }) => saveRecipeOperation(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'costing:delete-recipe-operation',
      input: IdSchema,
      handler: ({ ctx, session, input }) => deleteRecipeOperation(ctx.sqlite, session.userId, input.id)
    }),
    command({
      channel: 'costing:snapshot',
      input: CostSnapshotRefSchema,
      handler: ({ ctx, input }) => getCostSnapshot(ctx.sqlite, input.refType, input.refId)
    }),
    command({
      channel: 'costing:create-approved-order',
      input: CreateApprovedOrderSchema,
      handler: ({ ctx, session, input }) =>
        createApprovedOrder(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'costing:price-history',
      input: PriceHistoryFilterSchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => listPriceHistory(ctx.sqlite, input)
    })
  ]
}
