import type { ReactNode } from 'react'
import { cn } from './cn'
import { Message } from './message'

/** The initial of a name in a round glass badge (44 px, or `sm` 36 px). The name is read elsewhere, so it is hidden from screen readers. */
export function Avatar({ name, dim, size = 'md', className }: { name: string; dim?: boolean; size?: 'md' | 'sm'; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('v-avatar', size === 'sm' && 'v-avatar--sm', dim && 'opacity-50', className)}>
      {name.slice(0, 1)}
    </span>
  )
}

/** A placeholder block while something loads. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-[v-pulse_1.4s_ease-in-out_infinite] rounded-control bg-glass', className)} />
}

/** An empty place: an icon in a rounded chip, one title, one sentence, one action. (A <Message> with the default look.) */
export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <Message icon={icon} title={title} action={action} className={className}>
      {children}
    </Message>
  )
}

/**
 * ok: only when something finished. gold: Sealed or the highlighted one. warn / danger report a state. neutral: a
 * plain label ("This device").
 */
export type ChipTone = 'neutral' | 'gold' | 'warn' | 'danger' | 'ok'

const CHIP: Record<ChipTone, string> = {
  neutral: 'border-hairline-strong text-text',
  gold: 'border-gold-line bg-gold-wash text-gold',
  warn: 'border-warn-line bg-warn-wash text-warn',
  danger: 'border-danger-line bg-danger-wash text-danger',
  ok: 'border-hairline-strong text-ok',
}

/** A small pill of words (13 px, the floor): a state or a label. For an icon in a square use `v-chip` or <Fact>. */
export function Chip({ tone = 'neutral', children, className }: { tone?: ChipTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-caption whitespace-nowrap', CHIP[tone], className)}>
      {children}
    </span>
  )
}

