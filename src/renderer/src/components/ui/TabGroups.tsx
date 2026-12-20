import type { ReactNode } from 'react'
import type { TabItem } from './Tabs'

export interface TabGroup {
  /** مفتاح المجموعة، بيتستخدم في اختيار أول تاب جوه المجموعة. */
  value: string
  label: string
  icon?: ReactNode
  items: TabItem[]
}

/**
 * تابات على مستويين: مجموعة فوق (التشغيل، التسعير، الماستر، التقارير)
 * وتابات المجموعة تحتها. الغرض إن الشاشة الواحدة ما تبقاش ٩ أو ١٢ تاب
 * في صف واحد — من غير ما نشيل أي وظيفة موجودة، كل تاب قديم لسه موجود بنفس المفتاح.
 */
export function TabGroups({
  groups,
  value,
  onValueChange,
  className = ''
}: {
  groups: TabGroup[]
  value: string
  onValueChange: (value: string) => void
  className?: string
}): JSX.Element {
  const activeGroup = groups.find((g) => g.items.some((i) => i.value === value)) ?? groups[0]
  const subItems = activeGroup?.items ?? []

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <div
        role="tablist"
        aria-label="أقسام الشاشة"
        className="inline-flex flex-wrap items-center gap-0.5 p-1 rounded-full bg-surface-subtle border border-border self-start"
      >
        {groups.map((group) => {
          const isActive = group.value === activeGroup?.value
          return (
            <button
              key={group.value}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                if (isActive) return
                const first = group.items[0]
                if (first) onValueChange(first.value)
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 h-8 rounded-full text-[13px] font-semibold transition-all duration-fast ease-spring outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                isActive
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-text-muted hover:text-text hover:bg-surface'
              }`}
            >
              {group.icon}
              <span>{group.label}</span>
            </button>
          )
        })}
      </div>

      {subItems.length > 1 && (
        <div
          role="tablist"
          aria-label="تابات القسم"
          className="inline-flex flex-wrap items-center gap-0.5 p-1 rounded-full bg-surface-muted/60 border border-border self-start"
        >
          {subItems.map((item) => {
            const isActive = item.value === value
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onValueChange(item.value)}
                className={`sys-tab-trigger inline-flex items-center gap-1.5 px-3 h-8 rounded-full text-[13px] font-medium transition-all duration-fast ease-spring outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                  isActive
                    ? 'bg-surface text-text shadow-xs border border-border'
                    : 'text-text-muted hover:text-text'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span className="tabular-nums text-[12px] text-text-subtle">{item.badge}</span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
