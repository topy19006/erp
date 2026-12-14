import * as RadixTabs from '@radix-ui/react-tabs'
import type { ReactNode } from 'react'

export interface TabItem {
  value: string
  label: string
  icon?: ReactNode
  badge?: string | number
}

export function Tabs({
  value,
  onValueChange,
  items,
  children
}: {
  value: string
  onValueChange: (value: string) => void
  items: TabItem[]
  children?: ReactNode
}) {
  return (
    <RadixTabs.Root value={value} onValueChange={onValueChange} dir="rtl" className="flex flex-col gap-space-md">
      <RadixTabs.List className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-surface-muted/75 border border-border self-start">
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className="inline-flex items-center gap-1.5 px-space-md h-8 rounded-xl text-xs font-semibold text-text-muted transition-all duration-fast ease-spring data-[state=active]:bg-surface data-[state=active]:text-text data-[state=active]:shadow-sm hover:text-text outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span className="px-1.5 py-0.5 rounded-full bg-surface-subtle text-xs tabular-nums">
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
