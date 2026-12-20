import { Eraser, CheckCircle2, RotateCcw, AlertTriangle } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { formatDraftSavedAt } from '@shared/formDraft'
import type { DraftSaveState } from '@renderer/lib/formDraft'

export interface DraftStatusProps {
  /** وقت المسودة اللي اتسترجعت عند فتح الشاشة. */
  restoredAt: string | null
  /** وقت آخر حفظ تلقائي. */
  savedAt: string | null
  state: DraftSaveState
  onClear: () => void
  onDismissRestored: () => void
}

/**
 * شريط حالة المسودة (حل 2): بيقول للمستخدم إن الشغل اللي كتبه محفوظ،
 * وإن الفورم اتفتح بمسودة قديمة — ويقدر يمسحها بزرار واحد.
 */
export function DraftStatus({
  restoredAt,
  savedAt,
  state,
  onClear,
  onDismissRestored
}: DraftStatusProps) {
  if (!restoredAt && !savedAt && state === 'idle') return null

  return (
    <div className="col-span-full flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2 text-[11.5px] text-text-muted">
      {restoredAt && (
        <span className="flex items-center gap-1 text-amber-600">
          <RotateCcw className="h-3.5 w-3.5" />
          رجّعتلك مسودة محفوظة الساعة {formatDraftSavedAt(restoredAt)}
          <button
            type="button"
            className="mr-1 underline decoration-dotted"
            onClick={onDismissRestored}
          >
            تمام
          </button>
        </span>
      )}

      {savedAt && state !== 'error' && (
        <span className="flex items-center gap-1 text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5" />
          مسودة محفوظة تلقائيًا {formatDraftSavedAt(savedAt)}
        </span>
      )}

      {state === 'saving' && <span>بيحفظ المسودة…</span>}

      {state === 'error' && (
        <span className="flex items-center gap-1 text-red-600">
          <AlertTriangle className="h-3.5 w-3.5" />
          الحفظ التلقائي مش شغال — اكتب الشغل في مكان تاني لحد ما نحلّها
        </span>
      )}

      {(savedAt || restoredAt) && (
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          <Eraser className="ml-1 h-3.5 w-3.5" />
          مسح المسودة
        </Button>
      )}
    </div>
  )
}
