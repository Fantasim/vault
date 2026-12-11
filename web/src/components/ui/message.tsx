import type { ReactNode } from 'react'
import { cn } from './cn'

const ICON_TONE = { neutral: '', gold: 'd-msg-icon--gold', warn: 'd-msg-icon--warn', danger: 'd-msg-icon--danger', ok: 'd-msg-icon--ok' } as const

/**
 * A state of a place: too large, cannot be shown, damaged, needs a password, empty, paused. A big icon in a rounded
 * chip (gold, warn or danger when it means that; ok only when something finished), one title, ONE sentence, ONE action.
 * `layout="page"` sits in the flow of the page; `fill` covers its positioned parent (a viewer surface, a panel).
 * `size` "compact" is for a card that holds nothing yet (a 56 px chip, a title, at most one action, centred in the
 * card); "large" is for a whole screen of the door (a 30 px title, the sentence in 18 px).
 */
export function Message({
  icon,
  tone = 'neutral',
  title,
  children,
  action,
  layout = 'page',
  size = 'default',
  className,
}: {
  /** A lucide icon, 44 px at stroke 1.25 by itself (24 px at stroke 1.75 in a compact one) */
  icon?: ReactNode
  tone?: keyof typeof ICON_TONE
  title: string
  children?: ReactNode
  action?: ReactNode
  layout?: 'page' | 'fill'
  size?: 'default' | 'compact' | 'large'
  className?: string
}) {
  if (size === 'compact') {
    return (
      <div className={cn('flex min-h-40 flex-1 flex-col items-center justify-center gap-3 text-center', className)}>
        {icon ? (
          <span aria-hidden="true" className="v-chip size-14 rounded-icon">
            {icon}
          </span>
        ) : null}
        <h3 className="t-heading">{title}</h3>
        {action}
      </div>
    )
  }
  const large = size === 'large'
  return (
    <div className={cn(layout === 'fill' ? 'd-msg' : 'v-message', large && 'min-h-0 flex-1 !gap-4 !p-0 [&>p]:text-[18px] [&>p]:leading-normal [&>p]:text-pretty', className)}>
      {icon ? (
        <span aria-hidden="true" className={cn('d-msg-icon', ICON_TONE[tone])}>
          {icon}
        </span>
      ) : null}
      {large ? <h1 className="t-title text-balance">{title}</h1> : <h2 className="t-heading">{title}</h2>}
      {children ? <p>{children}</p> : null}
      {action ? <div className="v-actions">{action}</div> : null}
    </div>
  )
}
