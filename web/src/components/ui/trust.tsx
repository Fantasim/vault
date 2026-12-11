import { useRender } from '@base-ui/react/use-render'
import { Laptop, Lock, Server, ShieldCheck } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'

/**
 * How Vault shows that your files are yours, in gold, with three shapes: the mark (components/logo), Sealed, and the
 * three-node diagram.
 *
 * Sealed: a shield with a tick.
 *  - badge: the shield and the word "Sealed" in a glass pill, the computer header; it opens "How it works".
 *  - icon: the shield alone in a gold 48 px icon button, the phone header.
 *  - line: "Sealed. Only you can open it." in a gold-tinted row, under a file.
 * Make the badge or the icon interactive with `onClick`, `href` or `render` (render={<Link to="/how-it-works" />}).
 */
export function Sealed({
  variant = 'badge',
  href,
  onClick,
  render,
  className,
  children,
  label,
}: {
  variant?: 'badge' | 'icon' | 'line'
  /** Replaces the accessible name (the page of a shared link: it is not "your files" there) */
  label?: string
  href?: string
  onClick?: () => void
  render?: ReactElement
  className?: string
  /** Replaces the words of the line variant */
  children?: ReactNode
}) {
  const interactive = Boolean(href ?? onClick ?? render)
  const name = label ?? (interactive ? 'Sealed: only you can open your files. How it works' : 'Sealed: only you can open your files')
  const tag = href ? 'a' : onClick ? 'button' : 'span'
  const props = { href, onClick, type: onClick && !href ? 'button' : undefined, role: interactive ? undefined : 'img' }
  const badge = useRender({
    defaultTagName: tag,
    render,
    props: {
      ...props,
      'aria-label': name,
      className: cn(
        variant === 'icon' ? 'v-iconbtn v-iconbtn--sm v-iconbtn--gold' : 'v-sealed v-glass',
        !interactive && variant === 'badge' && 'cursor-default',
        className,
      ),
      children:
        variant === 'icon' ? (
          <ShieldCheck size={22} aria-hidden="true" />
        ) : (
          <>
            <ShieldCheck size={22} aria-hidden="true" />
            Sealed
          </>
        ),
    },
  })
  if (variant === 'line') {
    return (
      <div className={cn('v-sealed-line', className)}>
        <ShieldCheck size={22} aria-hidden="true" />
        {children ?? 'Sealed. Only you can open it.'}
      </div>
    )
  }
  return badge
}

/**
 * Device, lock, server joined by dashes: "Locked on your device. Only you hold the key." The lock is the gold node.
 * Pair it with that sentence (t-heading) under it.
 */
export function TrustDiagram({ className }: { className?: string }) {
  return (
    <div role="img" aria-label="Your device, then the lock only you hold, then the server" className={cn('v-trust', className)}>
      <span className="v-node">
        <Laptop size={26} aria-hidden="true" />
      </span>
      <span className="v-dash" />
      <span className="v-node v-node--key">
        <Lock size={26} aria-hidden="true" />
      </span>
      <span className="v-dash" />
      <span className="v-node">
        <Server size={26} aria-hidden="true" />
      </span>
    </div>
  )
}

/**
 * One fact: an icon in a square chip and a value ("PDF document", "310 KB", "2 July 2026"). Words are for the value
 * only; `label` is what it is ("Kind", "Size") and is read out by screen readers ("Size: 310 KB").
 */
export function Fact({
  icon,
  label,
  children,
  plain,
  className,
}: {
  icon: ReactNode
  label: string
  children: ReactNode
  /** The icon is gold (as in Details); `plain` keeps it the colour of the text */
  plain?: boolean
  className?: string
}) {
  return (
    <div className={cn('v-fact', className)}>
      <span aria-hidden="true" className={cn('v-chip', !plain && 'v-chip--gold')}>
        {icon}
      </span>
      <span className="v-clip">
        <span className="sr-only">{label}: </span>
        {children}
      </span>
    </div>
  )
}
