import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { FormDraftScopeSchema, SaveFormDraftSchema } from '@shared/contracts'
import {
  deleteDraft,
  getDraft,
  listDrafts,
  saveDraft
} from '@main/modules/system/drafts'

/**
 * مسودات الفورم (حل 2): أوامر الحفظ التلقائي.
 *
 * الشاشة بتبعت الفورم بعد ما المستخدم يبطّل كتابة لحظة، ووقت ما يفتح الشاشة
 * تاني بتسأل عن المسودة. كل مسودة مربوطة بالمستخدم اللي كتبها.
 */
export function draftsHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'drafts:save',
      input: SaveFormDraftSchema,
      handler: ({ ctx, session, input }) =>
        saveDraft(ctx.sqlite, session.userId, { scope: input.scope, payload: input.payload })
    }),
    command({
      channel: 'drafts:get',
      input: FormDraftScopeSchema,
      handler: ({ ctx, session, input }) => getDraft(ctx.sqlite, session.userId, input.scope)
    }),
    query({
      channel: 'drafts:list',
      handler: ({ ctx, session }) => listDrafts(ctx.sqlite, session.userId)
    }),
    command({
      channel: 'drafts:delete',
      input: FormDraftScopeSchema,
      emptyInputIsValid: false,
      handler: ({ ctx, session, input }) => {
        deleteDraft(ctx.sqlite, session.userId, input.scope)
        return { deleted: true }
      }
    })
  ]
}
