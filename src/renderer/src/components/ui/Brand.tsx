import horizontal from '@renderer/assets/brand/allam-logo-horizontal.svg'
import horizontalWhite from '@renderer/assets/brand/allam-logo-horizontal-white.svg'
import horizontalBlack from '@renderer/assets/brand/allam-logo-horizontal-black.svg'
import vertical from '@renderer/assets/brand/allam-logo-vertical.svg'
import verticalWhite from '@renderer/assets/brand/allam-logo-vertical-white.svg'
import verticalBlack from '@renderer/assets/brand/allam-logo-vertical-black.svg'
import mark from '@renderer/assets/brand/allam-mark.svg'
import markWhite from '@renderer/assets/brand/allam-mark-white.svg'
import markBlack from '@renderer/assets/brand/allam-mark-black.svg'

/**
 * العلامة الرسمية «علام ALLAM» — مصدر واحد لكل مكان في البرنامج.
 * القواعد (من دليل العلامة): اللوكاب الأفقي هو الأساس، والنسخة البيضاء على أي
 * خلفية داكنة، والنسخة الأحادية السوداء في الفواتير والمستندات.
 * أقل عرض للوكاب الأفقي 96px، وتحته تُستخدم العلامة وحدها.
 */
type BrandTone = 'color' | 'white' | 'black'

const LOCKUP = {
  color: { horizontal, vertical },
  white: { horizontal: horizontalWhite, vertical: verticalWhite },
  black: { horizontal: horizontalBlack, vertical: verticalBlack }
}

export function BrandLockup({
  tone = 'color',
  height = 32,
  orientation = 'horizontal',
  className = ''
}: {
  tone?: BrandTone
  height?: number
  orientation?: 'horizontal' | 'vertical'
  className?: string
}) {
  const src = LOCKUP[tone][orientation]
  return (
    <img
      src={src}
      alt="علام — ALLAM"
      style={{ height, width: 'auto' }}
      className={`select-none ${className}`}
      draggable={false}
    />
  )
}

export function BrandMark({
  tone = 'color',
  size = 32,
  className = ''
}: {
  tone?: BrandTone
  size?: number
  className?: string
}) {
  const src = tone === 'white' ? markWhite : tone === 'black' ? markBlack : mark
  return (
    <img
      src={src}
      alt="علام"
      style={{ width: size, height: 'auto' }}
      className={`select-none ${className}`}
      draggable={false}
    />
  )
}
