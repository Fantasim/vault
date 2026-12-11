import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { Check } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { cn } from './cn'
import { Tip } from './tooltip'

/** Checkbox with its label (the whole label is the click target). */
export function Checkbox({
  checked,
  onCheckedChange,
  children,
  className,
  disabled,
  id,
  required,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  children: ReactNode
  className?: string
  disabled?: boolean
  id?: string
  required?: boolean
}) {
  const auto = useId()
  const cid = id ?? auto
  return (
    <label htmlFor={cid} className={cn('flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-[0.9375rem] leading-snug', className)}>
      <BaseCheckbox.Root
        id={cid}
        checked={checked}
        disabled={disabled}
        required={required}
        onCheckedChange={(c) => onCheckedChange(c)}
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border-2 border-border-strong bg-surface data-[checked]:border-mint data-[checked]:bg-mint"
      >
        <BaseCheckbox.Indicator className="text-ink">
          <Check className="size-4" strokeWidth={3} aria-hidden="true" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <span>{children}</span>
    </label>
  )
}

export function Switch({
  checked,
  onCheckedChange,
  'aria-label': ariaLabel,
  disabled,
  id,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  'aria-label': string
  disabled?: boolean
  id?: string
}) {
  return (
    <BaseSwitch.Root
      id={id}
      aria-label={ariaLabel}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(c) => onCheckedChange(c)}
      className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-full bg-track p-0.5 transition-colors data-[checked]:bg-mint disabled:opacity-50"
    >
      <BaseSwitch.Thumb className="block size-6 rounded-full bg-text transition-transform data-[checked]:translate-x-5 data-[checked]:bg-ink" />
    </BaseSwitch.Root>
  )
}

export interface ChoiceOption<T extends string> {
  value: T
  label: string
  description?: ReactNode
  /** Right-aligned text, e.g. an estimated size */
  aside?: ReactNode
}

/** Radio choices drawn as cards (e.g. the "make smaller" levels, the photo setting). */
export function RadioCards<T extends string>({
  value,
  onValueChange,
  options,
  'aria-label': ariaLabel,
  className,
}: {
  value: T
  onValueChange: (value: T) => void
  options: ChoiceOption<T>[]
  'aria-label': string
  className?: string
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onValueChange(v as T)}
      aria-label={ariaLabel}
      className={cn('flex flex-col gap-2.5', className)}
    >
      {options.map((o) => (
        <label
          key={o.value}
          className="flex min-h-14 cursor-pointer items-center gap-3 rounded-control border border-border-strong bg-surface px-4 py-3 has-[[data-checked]]:border-mint-line has-[[data-checked]]:bg-mint-deep"
        >
          <Radio.Root
            value={o.value}
            className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-border-strong data-[checked]:border-mint"
          >
            <Radio.Indicator className="size-3 rounded-full bg-mint" />
          </Radio.Root>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-semibold">{o.label}</span>
            {o.description ? <span className="text-small text-muted">{o.description}</span> : null}
          </span>
          {o.aside ? <span className="shrink-0 text-small tabular-nums text-text-2">{o.aside}</span> : null}
        </label>
      ))}
    </RadioGroup>
  )
}

const SEGMENT =
  'inline-flex min-h-10 min-w-12 cursor-pointer items-center justify-center rounded-[10px] px-3.5 text-[0.9375rem] font-semibold text-muted transition-colors hover:text-text data-[checked]:bg-mint-deep data-[checked]:text-text'

/** Segmented control (Grid | List, MB | GB | TB, Rendered | Source). Arrow keys move between segments. */
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  'aria-label': ariaLabel,
  className,
}: {
  value: T
  onValueChange: (value: T) => void
  options: { value: T; label: ReactNode; 'aria-label'?: string; tip?: string }[]
  'aria-label': string
  className?: string
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onValueChange(v as T)}
      aria-label={ariaLabel}
      className={cn('inline-flex rounded-control border border-border-strong bg-surface p-1', className)}
    >
      {options.map((o) =>
        o.tip ? (
          <Tip key={o.value} label={o.tip}>
            <Radio.Root value={o.value} aria-label={o['aria-label']} className={SEGMENT}>
              {o.label}
            </Radio.Root>
          </Tip>
        ) : (
          <Radio.Root key={o.value} value={o.value} aria-label={o['aria-label']} className={SEGMENT}>
            {o.label}
          </Radio.Root>
        ),
      )}
    </RadioGroup>
  )
}
