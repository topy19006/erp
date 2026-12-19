import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { Icon } from './Icon'

export interface BreadcrumbItem {
  label: string
  to?: string
}

/**
 * «النظام» page header: meta line (12px muted), 30px title, 13px subtitle,
 * then the action row underneath — primary dark pill first.
 */
export function PageHeader({
  title,
  subtitle,
  meta,
  breadcrumbs,
  actions,
  badge
}: {
  title: string
  subtitle?: string
  meta?: ReactNode
  breadcrumbs?: BreadcrumbItem[]
  actions?: ReactNode
  /** شيب صغير جنب العنوان (رقم أمر، حالة...). */
  badge?: ReactNode
}) {
  const metaNode =
    meta ??
    (breadcrumbs && breadcrumbs.length > 0 ? (
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[12px] text-text-subtle">
        {breadcrumbs.map((bc, idx) => (
          <span key={`${bc.label}-${idx}`} className="inline-flex items-center gap-1">
            {bc.to ? (
              <Link to={bc.to} className="hover:text-text transition-colors">
                {bc.label}
              </Link>
            ) : (
              <span className="text-text-muted font-medium">{bc.label}</span>
            )}
            {idx < breadcrumbs.length - 1 && (
              <Icon icon={ChevronLeft} size={12} className="text-text-subtle" />
            )}
          </span>
        ))}
      </nav>
    ) : null)

  return (
    <div className="flex flex-col gap-2.5 pt-0.5">
      <div className="flex flex-col gap-1 min-w-0">
        {metaNode && (
          <div className="text-[11.5px] font-medium text-text-subtle flex items-center gap-1.5">
            {metaNode}
          </div>
        )}
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-[26px] leading-[1.25] font-bold tracking-[-0.4px] text-text truncate">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && <p className="text-[12.5px] text-text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
