import type { ReactNode } from 'react'
import { LogoMark } from '@/components/logo'
import { Message, ScrollArea } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useIsPhone } from '@/lib/viewport'

/**
 * Every "getting in" screen (docs/mockup/obsidian D-GettingIn, M-GettingIn). On a computer it is one glass card of a
 * fixed size in the middle of the page: the content on top (it scrolls inside the card and fades at its edges when
 * it is long) and the one main button right under the last field; only quiet links sit at the bottom of the card. On
 * a phone there is no card: the content sits on the ground and the button follows it. `grows` lets the card be taller
 * than 592 px when a long form needs it (up to the window).
 */
function Frame({ children, label, busy, fill, grows }: { children: ReactNode; label: string; busy?: boolean; fill?: boolean; grows?: boolean }) {
  const phone = useIsPhone()
  return (
    <main className="flex h-full items-start justify-center overflow-y-auto px-5 pt-[calc(env(safe-area-inset-top)+4.5rem)] pb-8 md:items-center md:p-4" aria-label={label} aria-busy={busy || undefined}>
      <div
        className={cn(
          'flex w-full flex-col',
          phone ? cn('max-w-md gap-4', fill && 'h-full') : cn('v-card v-glass max-w-[392px] gap-3 p-5', grows ? 'max-h-full min-h-[min(592px,100%)]' : 'h-[min(592px,100%)]'),
        )}
      >
        {children}
      </div>
    </main>
  )
}

/** Sign in, sign up: the mark and the title, the fields, then the main button. `aside` is a quiet link at the bottom of the card. */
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
  /** The main button: right under the last field */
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
    <Frame label={title} grows>
      <ScrollArea className="v-card-body -mt-3 -mx-3 flex flex-auto flex-col gap-3 px-3 pt-3">
        {head}
        {children}
        {actions}
      </ScrollArea>
      {aside ? <div className="mt-auto flex-none">{aside}</div> : null}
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
      <Message size="large" icon={icon} tone={tone} title={title}>
        {children}
      </Message>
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
