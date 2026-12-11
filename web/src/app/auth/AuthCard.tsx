import type { ReactNode } from 'react'
import { LogoMark } from '@/components/logo'
import { ScrollArea } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useIsPhone } from '@/features/files/shared'

/**
 * Every "getting in" screen (docs/mockup/obsidian D-GettingIn, M-GettingIn). On a computer it is one glass card of a
 * fixed size in the middle of the page: the content on top (it scrolls inside the card and fades at its edges when
 * it is long) and the one main button pinned at the bottom. On a phone there is no card: the content sits on the
 * ground and the button follows it.
 */
function Frame({ children, label, busy, fill }: { children: ReactNode; label: string; busy?: boolean; fill?: boolean }) {
  const phone = useIsPhone()
  return (
    <main className="flex h-full items-start justify-center overflow-y-auto px-5 pt-[calc(env(safe-area-inset-top)+4.5rem)] pb-8 md:items-center md:p-4" aria-label={label} aria-busy={busy || undefined}>
      <div
        className={cn(
          'flex w-full flex-col',
          phone ? cn('max-w-md gap-4', fill && 'h-full') : 'v-card v-glass h-[min(592px,100%)] max-w-[392px] gap-3 p-5',
        )}
      >
        {children}
      </div>
    </main>
  )
}

/** Sign in, sign up: the mark and the title, the fields, then the main button. `aside` is a quiet link under the form. */
export function AuthCard({
  title,
  intro,
  badge,
  children,
  actions,
  aside,
}: {
  title: string
  /** One or two sentences under the title (the title row stays one line) */
  intro?: ReactNode
  /** A few words at the end of the title row ("100 GB of space") */
  badge?: ReactNode
  children?: ReactNode
  /** The main button: pinned at the bottom of the card on a computer, right under the fields on a phone */
  actions?: ReactNode
  aside?: ReactNode
}) {
  const phone = useIsPhone()
  const head = (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3.5">
        <LogoMark />
        <h1 className="t-title min-w-0">{title}</h1>
        {badge ? <span className="v-hint ml-auto shrink-0">{badge}</span> : null}
      </div>
      {intro ? <p className="v-hint">{intro}</p> : null}
    </div>
  )
  if (phone) {
    return (
      <Frame label={title}>
        {head}
        {children}
        {actions}
        {aside}
      </Frame>
    )
  }
  return (
    <Frame label={title}>
      <ScrollArea className="v-card-body -mt-3 -mx-3 flex flex-col gap-3 px-3 pt-3">
        {head}
        {children}
        {aside}
      </ScrollArea>
      {actions ? <div className="flex-none">{actions}</div> : null}
    </Frame>
  )
}

/** A state of the door: a big icon, a title, one sentence and at most one action (invite expired, signed out, no support). */
export function AuthMessage({
  icon,
  tone = 'neutral',
  title,
  children,
  action,
}: {
  icon: ReactNode
  tone?: 'neutral' | 'warn'
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  const phone = useIsPhone()
  return (
    <Frame label={title} fill>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 text-center">
        <span aria-hidden="true" className={cn('d-msg-icon', tone === 'warn' && 'd-msg-icon--warn')}>
          {icon}
        </span>
        <h1 className="t-title text-balance">{title}</h1>
        <p className="t-body-lg text-pretty text-text-muted">{children}</p>
      </div>
      {action ? <div className="flex-none">{action}</div> : phone ? null : <div aria-hidden="true" className="h-14 flex-none" />}
    </Frame>
  )
}

/** Checking the password, opening the files: the gold mark with what is going on under it. */
export function AuthWait({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Frame label={label} busy fill>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6">
        <LogoMark size={56} />
        <div role="status" aria-label={label} className="flex w-full flex-col gap-[22px]">
          {children}
        </div>
      </div>
      <div aria-hidden="true" className="hidden h-14 flex-none md:block" />
    </Frame>
  )
}
