import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { Icon } from './Icon'

export interface BreadcrumbItem {
  label: string
  to?: string
}

export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  actions
}: {
  title: string
  subtitle?: string
  breadcrumbs?: BreadcrumbItem[]
  actions?: ReactNode
}) {
  return (
    <div className="px-1 pt-1 pb-2 flex flex-wrap items-end justify-between gap-space-md">
      <div className="min-w-0 flex flex-col gap-1">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-text-subtle">
            {breadcrumbs.map((bc, idx) => (
              <span key={`${bc.label}-${idx}`} className="inline-flex items-center gap-1">
                {bc.to ? (
                  <Link to={bc.to} className="hover:text-text transition-colors">
                    {bc.label}
                  </Link>
                ) : (
                  <span className="text-text-muted font-semibold">{bc.label}</span>
                )}
                {idx < breadcrumbs.length - 1 && (
                  <Icon icon={ChevronLeft} size={13} className="text-text-subtle" />
                )}
              </span>
            ))}
          </nav>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-text truncate">{title}</h1>
        {subtitle && <p className="text-xs text-text-subtle">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-space-sm">{actions}</div>}
    </div>
  )
}
