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
