import { Progress as BaseProgress } from '@base-ui/react/progress'
import { cn } from './cn'

export type ProgressTone = 'neutral' | 'gold' | 'warn' | 'danger' | 'done'

const TONE: Record<ProgressTone, string> = {
  neutral: '',
  gold: 'v-progress--gold',
  warn: 'v-progress--warn',
  danger: 'v-progress--danger',
  done: 'v-progress--done',
}

/**
 * A progress bar for one job (8 px pill). `value` 0 to 100, or null for "working, no figure" (a bar that slides).
 * Neutral by default; warn when something needs attention, danger when it failed, done (green) only once finished.
 * `label` is the accessible name ("IMG_4821.jpg: sending").
 */
export function Progress({
  value,
  tone = 'neutral',
  label,
  className,
}: {
  value: number | null
  tone?: ProgressTone
  label: string
  className?: string
}) {
  return (
    <BaseProgress.Root value={value} aria-label={label} className={className}>
      <BaseProgress.Track className={cn('v-progress', TONE[tone], value === null && 'v-progress--busy')}>
        <BaseProgress.Indicator render={<span />} />
      </BaseProgress.Track>
    </BaseProgress.Root>
  )
}
