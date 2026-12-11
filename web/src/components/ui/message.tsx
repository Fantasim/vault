import type { ReactNode } from 'react'
import { cn } from './cn'

const ICON_TONE = { neutral: '', gold: 'd-msg-icon--gold', warn: 'd-msg-icon--warn', danger: 'd-msg-icon--danger' } as const

/**
 * A state of a place: too large, cannot be shown, damaged, needs a password, empty, paused. A big icon in a rounded
 * chip (gold, warn or danger when it means that), one title, ONE sentence, ONE action.
 * `layout="page"` sits in the flow of the page; `fill` covers its positioned parent (a viewer surface, a panel).
 */
export function Message({
  icon,
  tone = 'neutral',
  title,
  children,
  action,
  layout = 'page',
  className,
}: {
  /** A lucide icon, 44 px at stroke 1.25 by itself */
  icon?: ReactNode
  tone?: keyof typeof ICON_TONE
  title: string
  children?: ReactNode
  action?: ReactNode
  layout?: 'page' | 'fill'
  className?: string
}) {
  return (
    <div className={cn(layout === 'fill' ? 'd-msg' : 'v-message', className)}>
      {icon ? (
        <span aria-hidden="true" className={cn('d-msg-icon', ICON_TONE[tone])}>
          {icon}
        </span>
      ) : null}
      <h2 className="t-heading">{title}</h2>
      {children ? <p>{children}</p> : null}
      {action ? <div className="v-actions">{action}</div> : null}
    </div>
  )
}
