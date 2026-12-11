import { cn } from './cn'
import { KindIcon } from './kind-icon'
import type { Kind } from './kinds'

/**
 * The stand-in for a file without a picture: its kind's icon. `sm` is a 36 px chip (list rows), `md` a 64 px tile,
 * `fill` fills its parent (a file card, a filmstrip cell) with the 44 px icon. The icon tells the kind, not the extension.
 */
export function FileTile({
  kind,
  size = 'md',
  className,
}: {
  kind: Kind
  size?: 'sm' | 'md' | 'fill'
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center bg-track text-text',
        size === 'sm' && 'size-9 rounded-chip',
        size === 'md' && 'size-16 rounded-tile',
        size === 'fill' && 'size-full',
        className,
      )}
    >
      <KindIcon kind={kind} size={size === 'fill' ? 44 : size === 'md' ? 32 : 20} />
    </span>
  )
}
