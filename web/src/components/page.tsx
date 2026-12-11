import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { useIsPhone } from '@/lib/viewport'
import { IconButton, Sealed } from './ui'
import { cn } from './ui/cn'

/**
 * The frame of a screen: the page margin (32 px on a computer, 16 px on a phone), 16 px between its parts, and room
 * under the header (the header leaves 16 px more on a computer, so 32 px in all, as on the boards). Screens start from this. `fill` makes it exactly as tall as the content area, for a screen whose
 * panels share the height (dashboards): the parts then scroll inside themselves instead of the page scrolling.
 */
export function Page({ children, className, fill }: { children: ReactNode; className?: string; fill?: boolean }) {
  return (
    <div
      data-page-fill={fill || undefined}
      className={cn('mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 pt-3 pb-6 md:px-8 md:pt-7', fill && 'h-full min-h-0 pb-4 md:pb-7', className)}
    >
      {children}
    </div>
  )
}

/** The back button of a header: a glass square with a chevron. Give it `onClick`, or `render={<Link to="/" />}`. */
export function BackButton({ label, onClick, render }: { label: string; onClick?: () => void; render?: ReactElement }) {
  return (
    <IconButton aria-label={label} size="auto" onClick={onClick} render={render}>
      <ChevronLeft size={24} aria-hidden="true" />
    </IconButton>
  )
}

/** The Sealed badge (computer) or icon (phone) of a screen header: it opens "How it works". */
export function SealedLink() {
  return <Sealed variant={useIsPhone() ? 'icon' : 'badge'} render={<Link to="/how-it-works" />} />
}

/**
 * The header of a screen (docs/mockup/obsidian Main): an optional back button, the title (46 px on a computer, 26 px
 * on a phone, one line), something next to it (`aside`: a Segmented, a count), then the actions on the right: search,
 * Sealed, and the one primary button last. Phone actions are icon buttons (size="auto" IconButton, Sealed variant
 * icon). `description` is one quiet line under the header.
 */
export function PageHeader({
  title,
  description,
  back,
  aside,
  actions,
}: {
  title: string
  description?: ReactNode
  /** <BackButton /> */
  back?: ReactNode
  aside?: ReactNode
  actions?: ReactNode
}) {
  return (
    <>
      <header className={cn('flex min-h-12 items-center gap-3 md:min-h-[52px] md:gap-3.5', !description && 'md:mb-4')}>
        {back}
        <h1 className="v-page-title">{title}</h1>
        {aside}
        <span className="flex-1" />
        {actions ? <div className="flex shrink-0 items-center gap-2 md:gap-3.5">{actions}</div> : null}
      </header>
      {description ? <p className="flex max-w-prose items-center gap-1 text-text-muted md:mb-4">{description}</p> : null}
    </>
  )
}

/** A titled glass panel: the building block of Settings and Admin pages that are not dashboards. */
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
    <section className={cn('v-glass v-panel flex flex-col gap-4', className)}>
      <div className="flex flex-col gap-1">
        <h2 className="t-heading">{title}</h2>
        {description ? <p className="text-text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}
