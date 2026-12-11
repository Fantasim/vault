import { cn } from './cn'

export type StrengthLevel = 0 | 1 | 2 | 3 | 4

/** Structural shape of the crypto module's `evaluatePassword` result (only what the meter needs). */
export interface StrengthResult {
  level: StrengthLevel
  length: number
}

export const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong'] as const

const BAR = ['bg-danger', 'bg-danger', 'bg-amber', 'bg-mint/70', 'bg-mint'] as const

/** Five-segment meter. Only "Very strong" (level 4) lets a password through. */
export function StrengthMeter({ result, className }: { result: StrengthResult | null; className?: string }) {
  const level: number = result ? result.level : -1
  const fill = BAR[Math.max(0, level) as StrengthLevel]
  const tone = level === 4 ? 'text-mint' : level >= 2 ? 'text-amber' : 'text-danger'
  return (
    <div className={cn('flex flex-col gap-1.5', className)} data-testid="strength-meter">
      <div className="flex gap-1.5" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={cn('h-2 flex-1 rounded-full', i <= level ? fill : 'bg-track')} />
        ))}
      </div>
      <p className="flex min-h-6 items-baseline justify-between text-small" role="status" aria-live="polite">
        <strong className={cn('font-semibold', tone)}>{result ? STRENGTH_LABELS[result.level] : ''}</strong>
        <span className="text-muted">{result ? `${result.length} characters` : ''}</span>
      </p>
    </div>
  )
}
