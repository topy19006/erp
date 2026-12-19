import type { ReactNode } from 'react'
import { Button } from '@renderer/components/ui/Button'

export interface ExportAction {
  /** مفتاح ثابت للزرار (pdf / word / excel / print). */
  key: string
  /** النص الظاهر — عربي. */
  label: string
  icon?: ReactNode
  onClick: () => void
  busy?: boolean
  primary?: boolean
}

/**
 * شريط تصدير موحّد (حل 26): كل قسم بيحط أزراره في مكان واحد بنفس الترتيب
 * والشكل — طباعة، PDF، Word، Excel — بدل أزرار متفرقة في كل تبويب.
 */
export function SectionExportBar({ actions }: { actions: ExportAction[] }) {
  if (actions.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.map((action) => (
        <Button
          key={action.key}
          type="button"
          size="sm"
          variant={action.primary ? 'primary' : 'secondary'}
          disabled={action.busy}
          onClick={action.onClick}
        >
          {action.icon}
          {action.label}
        </Button>
      ))}
    </div>
  )
}
