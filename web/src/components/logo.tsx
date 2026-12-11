import { Lock } from 'lucide-react'
import { cn } from './ui/cn'

/** The Vault mark: a gold tile with a lock (44 px; 56 px in an install or welcome screen). The only gold fill in the app. */
export function LogoMark({ size = 44, className }: { size?: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('v-mark', className)} style={size === 44 ? undefined : { width: size, height: size }}>
      <Lock size={Math.round(size / 2)} strokeWidth={2.2} />
    </span>
  )
}

/** The mark and the word "Vault", for the sign-in screens. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <LogoMark />
      <span className="t-heading">Vault</span>
    </span>
  )
}
