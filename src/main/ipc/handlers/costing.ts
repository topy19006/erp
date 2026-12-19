import { z } from 'zod'
import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import {
  ComputeCostSchema,
  CostSnapshotRefSchema,
  CreateApprovedOrderSchema,
  SaveCostMaterialSchema,
  SaveCostRecipeSchema
} from '@shared/contracts'
import { createApprovedOrder } from '@main/modules/costing/approval'
import { buildPriceMatrix } from '@main/modules/costing/priceMatrix'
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
  quantities: z.array(z.number().int().positive().max(1_000_000)).min(1).max(20),
  colorCounts: z.array(z.number().int().min(0).max(20)).min(1).max(12),
  setupPerColorEgp: z.number().finite().min(0).max(10_000_000),
  minMarginPct: z.number().finite().min(0).max(100).optional()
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
    })
  ]
}
