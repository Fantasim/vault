import { cn } from './cn'
import { KIND_CLASS, type Kind } from './kinds'

/** Type tile for files without a picture: tinted square with the extension in the kind's colour. */
export function FileTile({
  kind,
  ext,
  size = 'md',
  className,
}: {
  kind: Kind
  ext: string
  size?: 'sm' | 'md' | 'fill'
  className?: string
}) {
  const c = KIND_CLASS[kind]
  const label = ext ? ext.toUpperCase() : kind === 'other' ? 'FILE' : kind.toUpperCase()
  const long = label.length > 5
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-mono font-bold tracking-wide',
        c.tile,
        c.text,
        size === 'sm' && 'size-8 rounded-sm text-[0.8125rem]',
        size === 'md' && 'size-16 rounded-control text-sm',
        size === 'fill' && 'size-full text-xl',
        long && size !== 'fill' && '!text-[0.8125rem] tracking-normal',
        className,
      )}
    >
      {label}
    </span>
  )
}
