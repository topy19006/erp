import * as RadixTabs from '@radix-ui/react-tabs'
import type { ReactNode } from 'react'

export interface TabItem {
  value: string
  label: string
  icon?: ReactNode
  badge?: string | number
}

/**
 * «النظام» tab pills: one pill container, the active tab is a raised white pill
 * with a hairline border, and every tab can carry a plain numeric counter.
 */
export function Tabs({
  value,
  onValueChange,
  items,
  children,
  className = ''
}: {
  value: string
  onValueChange: (value: string) => void
  items: TabItem[]
  children?: ReactNode
  className?: string
}) {
  return (
    <RadixTabs.Root
      value={value}
      onValueChange={onValueChange}
      dir="rtl"
      className={`flex flex-col gap-space-md ${className}`}
    >
      <RadixTabs.List className="inline-flex flex-wrap items-center gap-0.5 p-1 rounded-full bg-surface-muted/60 border border-border self-start">
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className="sys-tab-trigger inline-flex items-center gap-1.5 px-3 h-8 rounded-full text-[13px] font-medium text-text-muted transition-all duration-fast ease-spring data-[state=active]:shadow-xs hover:text-text outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span className="tabular-nums text-[12px] text-text-subtle data-[state=active]:text-text">
                {item.badge}
              </span>
            )}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {children}
    </RadixTabs.Root>
  )
}

export const TabContent = RadixTabs.Content
