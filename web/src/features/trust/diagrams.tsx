import { ChevronRight, Image, Laptop, Lock, Server, X, KeyRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

/** A round node of the diagrams (a device, the lock, the server): 56 px on a phone, `big` 112 px or `mid` 80 px from the tablet width up. */
export function Node({ icon, size = 'big', gold, className }: { icon: ReactNode; size?: 'big' | 'mid'; gold?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'v-node',
        gold && 'v-node--key',
        size === 'big' ? 'size-14 md:size-28' : 'size-12 md:size-20',
        '[&>svg]:size-6 md:[&>svg]:size-11',
        size === 'mid' && 'md:[&>svg]:size-8',
        className,
      )}
    >
      {icon}
    </span>
  )
}

export const DeviceNode = ({ size }: { size?: 'big' | 'mid' }) => <Node size={size} icon={<Laptop strokeWidth={1.5} />} />
export const LockNode = ({ size }: { size?: 'big' | 'mid' }) => <Node size={size} gold icon={<Lock strokeWidth={1.75} />} />
export const ServerNode = ({ size }: { size?: 'big' | 'mid' }) => <Node size={size} icon={<Server strokeWidth={1.5} />} />
export const KeyNode = ({ size }: { size?: 'big' | 'mid' }) => <Node size={size} gold icon={<KeyRound strokeWidth={1.75} />} />

/** The dashed link between two nodes, ending in an arrow; `top` is the margin that puts it at the middle of the nodes. */
export function Dashes({ top, arrow = true }: { top: string; arrow?: boolean }) {
  return (
    <span aria-hidden="true" className={cn('flex min-w-3 flex-1 items-center md:min-w-10', top)}>
      <span className="v-dash min-w-0" />
      {arrow ? <ChevronRight size={22} className="-ml-2.5 hidden shrink-0 text-text-muted md:block" /> : null}
    </span>
  )
}

/** A node with the words under it: a 16 px label and a quiet line that a phone leaves out. */
export function Labelled({
  node,
  label,
  sub,
  subOnPhone,
  className,
}: {
  node: ReactNode
  label: string
  sub?: string
  /** Keep the quiet line on a phone too */
  subOnPhone?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center gap-2 md:gap-3.5', className)}>
      {node}
      <span className="flex flex-col items-center gap-0.5 text-center">
        <span className="t-label">{label}</span>
        {sub ? <span className={cn('t-small text-center text-text-muted', !subOnPhone && 'max-md:sr-only')}>{sub}</span> : null}
      </span>
    </div>
  )
}

/** Your photo, as a plain tile with a picture icon: the real picture of a member never appears on this page. */
export function PhotoTile() {
  return (
    <span aria-hidden="true" className="v-tile v-tile--file size-16 shrink-0 md:size-28">
      <Image strokeWidth={1.25} className="size-7 md:size-11" />
    </span>
  )
}

export function SealedBox({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('v-tile v-tile--file', className)}>
      <Lock strokeWidth={1.25} className="size-6 md:size-8" />
    </span>
  )
}

export const CrossChip = ({ className }: { className?: string }) => (
  <span aria-hidden="true" className={cn('v-chip !rounded-full', className)}>
    <X size={22} />
  </span>
)
