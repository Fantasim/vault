import { createContext, useContext, useEffect, useId, useLayoutEffect, type ReactNode } from 'react'
import type { Extra } from './facts'

/** An icon button a viewer adds to the floating bar ("Copy all", zoom in a PDF, "Fold all" in JSON). */
export interface BarAction {
  id: string
  label: string
  icon: ReactNode
  onClick: () => void
  pressed?: boolean
  /** For a button that shows or hides something (Details): said to screen readers, drawn the same either way */
  expanded?: boolean
  disabled?: boolean
}

export interface ViewerSlots {
  setExtra: (extra: Extra | null) => void
  /** Each viewer (and a ZIP entry inside one) fills its own list, told apart by `key`; the bar shows them in order */
  setActions: (key: string, actions: BarAction[]) => void
}

/** The frame offers these two slots; a viewer fills them. Outside a frame (tests, a ZIP entry) they do nothing. */
export const ViewerSlotsContext = createContext<ViewerSlots | null>(null)

/** The viewer tells the details panel what it found in the file ("3 pages", "214 lines"). */
export function useReportExtra(extra: Extra | null | undefined): void {
  const slots = useContext(ViewerSlotsContext)
  const icon = extra?.icon
  const text = extra?.text
  useLayoutEffect(() => {
    if (!slots || !icon || !text) return
    slots.setExtra({ icon, text })
    return () => slots.setExtra(null)
  }, [slots, icon, text])
}

/** The viewer puts its own icon buttons in the floating bar, before Move to…, Delete and Details. */
export function useReportActions(actions: BarAction[]): void {
  const slots = useContext(ViewerSlotsContext)
  const key = useId()
  useEffect(() => {
    if (!slots) return
    slots.setActions(key, actions)
    return () => slots.setActions(key, [])
  }, [slots, key, actions])
}
