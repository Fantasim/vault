import { Copy } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconButton, toast } from '@/components/ui'
import { ICON, ViewerTip } from './chrome'
import type { BarAction } from './extras'

/** An icon button on the top line of a document surface (wrap, find, page back...): quiet, 48 px, its name in a tooltip. */
export function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <ViewerTip label={label} side="bottom">
      <IconButton aria-label={label} aria-pressed={pressed} variant="quiet" size="phone" tip={false} disabled={disabled} onClick={onClick}>
        {children}
      </IconButton>
    </ViewerTip>
  )
}

/** "Copy all": the text of the file on the clipboard. */
export function copyAction(text: string): BarAction {
  return {
    id: 'copy',
    label: 'Copy all',
    icon: <Copy {...ICON} aria-hidden="true" />,
    onClick: () => {
      void navigator.clipboard?.writeText(text).then(() => toast('Copied'))
    },
  }
}
