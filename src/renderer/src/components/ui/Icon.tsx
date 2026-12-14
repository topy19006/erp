import type { LucideIcon, LucideProps } from 'lucide-react'

interface IconProps extends Omit<LucideProps, 'ref'> {
  icon: LucideIcon
  mirrorInRtl?: boolean
}

export function Icon({
  icon: LucideComponent,
  size = 16,
  strokeWidth = 1.75,
  mirrorInRtl = false,
  className = '',
  ...props
}: IconProps) {
  return (
    <LucideComponent
      size={size}
      strokeWidth={strokeWidth}
      aria-hidden="true"
      className={`${mirrorInRtl ? 'rtl-mirror' : ''} ${className}`.trim()}
      {...props}
    />
  )
}
