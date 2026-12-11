import type { ReactNode } from 'react'
import { cn } from './ui/cn'

/** Page frame: consistent padding and a heading. Screens start from this. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-5 md:px-8', className)}>{children}</div>
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-[1.875rem] leading-tight font-bold text-balance">{title}</h1>
        {description ? <p className="flex max-w-prose items-center gap-1 text-text-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </header>
  )
}

/** A titled card, the building block of Settings and Admin. */
export function Section({
  title,
  description,
  children,
  className,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('flex flex-col gap-4 rounded-panel border border-border bg-surface p-5 md:p-6', className)}>
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-bold">{title}</h2>
        {description ? <p className="text-text-2">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

/** Stand-in used by screens other forks have not built yet. */
export function Placeholder({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Page>
      <PageHeader title={title} />
      <div className="rounded-panel border border-dashed border-border-strong p-6 text-text-2" data-testid="placeholder">
        {children}
      </div>
    </Page>
  )
}
