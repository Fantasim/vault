import { useRender } from '@base-ui/react/use-render'
import { type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { cn } from './cn'
import { ScrollArea } from './scroll-area'

export type GlassProps = HTMLAttributes<HTMLElement> & {
  /** resting: panels, tiles, the rail, inputs. float: anything that sits over content (docks, menus, dialogs). Never stack more than one glass on glass. */
  level?: 'resting' | 'float'
  /** The element to draw, with the glass look and these props: render={<a href="/x" />} */
  render?: ReactElement
}

/** The one material: translucent fill, 1 px hairline, lit top edge with a deep soft shadow, 30 px backdrop blur. */
export function Glass({ level = 'resting', className, render, ...rest }: GlassProps) {
  return useRender({
    defaultTagName: 'div',
    render,
    props: { ...rest, className: cn(level === 'float' ? 'v-float' : 'v-glass', className) },
  })
}

/**
 * A dashboard panel (radius 26, padding 24): <CardHead> on top, <CardBody> that fills and scrolls, optional
 * <CardFoot> pinned. Cells of a grid are the same size whatever they hold (give the grid equal tracks, e.g. a-dash).
 */
export function Card({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={cn('v-card v-glass', className)} {...rest} />
}

/** The header of a card: an icon, the title (22 px, one line), something on the right (a count, a button). */
export function CardHead({ icon, title, aside }: { icon?: ReactNode; title: string; aside?: ReactNode }) {
  return (
    <div className="v-card-head">
      {icon ? <span className="flex text-text-muted">{icon}</span> : null}
      <h2 className="t-heading">{title}</h2>
      {aside ? <span className="t-small shrink-0 text-text-muted">{aside}</span> : null}
    </div>
  )
}

/** The body of a card: it takes the room left, and scrolls inside (fading at its edges) when `scroll` is set. */
export function CardBody({ scroll, className, children }: { scroll?: boolean; className?: string; children: ReactNode }) {
  return scroll ? (
    <ScrollArea className={cn('v-card-body', className)}>{children}</ScrollArea>
  ) : (
    <div className={cn('v-card-body', className)}>{children}</div>
  )
}

/** Buttons pinned at the bottom of a card. */
export function CardFoot({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('v-card-foot', className)} {...rest} />
}
