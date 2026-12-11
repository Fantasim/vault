import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { createContext, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

type Side = 'top' | 'bottom' | 'left' | 'right'

export function TooltipProvider({ children }: { children: ReactElement | ReactElement[] }) {
  // A short pause the first time, then instant while moving along a row of icons.
  return (
    <BaseTooltip.Provider delay={380} timeout={450}>
      {children}
    </BaseTooltip.Provider>
  )
}

/**
 * Where tooltips and menus are drawn. Unset, they go to the end of <body> and take the page's theme. A window with its
 * own theme (the viewer is dark in both themes) provides its element here, so they take that theme too.
 */
export const PortalContainer = createContext<HTMLElement | null>(null)

function TipPopup({ side, container, children }: { side: Side; container?: HTMLElement | null; children: ReactNode }) {
  const scope = useContext(PortalContainer)
  return (
    <BaseTooltip.Portal container={container ?? scope ?? undefined}>
      <BaseTooltip.Positioner side={side} sideOffset={10} collisionPadding={8} className="z-[var(--z-tip)]">
        <BaseTooltip.Popup aria-hidden="true" className="v-tip v-float v-tip-pop">
          {children}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  )
}

/**
 * The name of an action: a floating glass tooltip (.v-tip .v-float) on hover and on keyboard focus. It is only for
 * sight: the trigger keeps its own aria-label. A phone has no tooltips (it puts a 13 px word under the icon instead).
 * `container` (or the nearest PortalContainer) is the element it is drawn in.
 */
export function Tip({
  label,
  children,
  side = 'bottom',
  disabled,
  container,
}: {
  label: string
  children: ReactElement
  side?: Side
  disabled?: boolean
  container?: HTMLElement | null
}) {
  return (
    <BaseTooltip.Root
      disabled={disabled}
      // A name bubble must never swallow Escape: it closes the bubble and the dialog or menu around it at once.
      onOpenChange={(_open, details) => {
        if (details.reason === 'escape-key') details.allowPropagation()
      }}
    >
      <BaseTooltip.Trigger render={children} />
      <TipPopup side={side} container={container}>
        {label}
      </TipPopup>
    </BaseTooltip.Root>
  )
}

const TOUCH_SHOWN_MS = 2800

/**
 * Details on hover: wrap any element (it must be focusable, give it tabIndex={0} when it is not a button or a link)
 * and `content` floats next to it on hover, on keyboard focus, and on tap with a finger (it hides by itself after a
 * moment or on a tap elsewhere). The wrapped element should say the same thing in its aria-label: the tooltip is
 * only for sight. Use it for the exact amount behind a ring, a long name, a date.
 */
export function HoverTip({
  content,
  children,
  side = 'top',
  disabled,
  container,
}: {
  content: ReactNode
  children: ReactElement
  side?: Side
  disabled?: boolean
  container?: HTMLElement | null
}) {
  const [open, setOpen] = useState(false)
  const touch = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <BaseTooltip.Root
      open={open}
      disabled={disabled}
      onOpenChange={(next, details) => {
        if (details.reason === 'escape-key') details.allowPropagation()
        if (!next) clearTimeout(timer.current)
        setOpen(next)
      }}
    >
      <BaseTooltip.Trigger
        render={children}
        onPointerDown={(e: React.PointerEvent) => {
          touch.current = e.pointerType === 'touch'
        }}
        onClick={() => {
          if (!touch.current) return
          touch.current = false
          setOpen(true)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setOpen(false), TOUCH_SHOWN_MS)
        }}
      />
      <TipPopup side={side} container={container}>
        {content}
      </TipPopup>
    </BaseTooltip.Root>
  )
}
