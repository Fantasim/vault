import type { ReactNode } from 'react'
import { Logo } from '@/components/logo'

/** The centred card every "getting in" screen sits in (docs/mockup/D-GettingIn, M-GettingIn). */
export function AuthCard({
  title,
  intro,
  children,
  footer,
}: {
  title: string
  intro?: ReactNode
  children?: ReactNode
  footer?: ReactNode
}) {
  return (
    <main className="flex min-h-full items-start justify-center bg-bg px-5 py-10 sm:items-center">
      <div className="flex w-full max-w-md flex-col gap-6">
        <Logo />
        <section className="flex flex-col gap-5 rounded-panel border border-border bg-surface p-6 sm:p-8" aria-labelledby="auth-title">
          <div className="flex flex-col gap-2">
            <h1 id="auth-title" className="text-[1.75rem] leading-tight font-bold text-balance">
              {title}
            </h1>
            {intro ? <p className="text-text-2">{intro}</p> : null}
          </div>
          {children}
        </section>
        {footer ? <p className="text-center text-small text-muted">{footer}</p> : null}
      </div>
    </main>
  )
}
