import { cn } from './cn'

export type StrengthLevel = 0 | 1 | 2 | 3 | 4

/** Structural shape of the crypto module's `evaluatePassword` result (only what the meter needs). */
export interface StrengthResult {
  level: StrengthLevel
  length: number
}

export const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong'] as const

/** Weak (levels 0 and 1) is red, fair (2 and 3) amber, very strong (4) gold: the gold is the Vault's "sealed and yours". */
const TONE = ['weak', 'weak', 'fair', 'fair', 'full'] as const
const LABEL_TONE = ['text-danger', 'text-danger', 'text-warn', 'text-warn', 'text-gold'] as const

/** Five-segment meter. Only "Very strong" (level 4) lets a password through. */
export function StrengthMeter({ result, className }: { result: StrengthResult | null; className?: string }) {
  const level = result ? result.level : -1
  const tone = TONE[Math.max(0, level)]
  return (
    <div className={cn('flex flex-col gap-2', className)} data-testid="strength-meter">
      <div
        className={cn('v-strength', `v-strength--${tone}`)}
        role="img"
        aria-label={result ? `Password strength: ${STRENGTH_LABELS[result.level]}` : 'Password strength'}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={i <= level ? 'on' : undefined} />
        ))}
      </div>
      <p className="t-small flex min-h-6 items-baseline justify-between" role="status" aria-live="polite">
        <strong className={cn('font-medium', result ? LABEL_TONE[result.level] : '')}>{result ? STRENGTH_LABELS[result.level] : ''}</strong>
        <span className="v-hint">{result ? `${result.length} characters` : ''}</span>
      </p>
    </div>
  )
}
