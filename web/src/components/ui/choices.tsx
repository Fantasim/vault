import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { Check } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { cn } from './cn'
import { Tip } from './tooltip'

/** Checkbox with its label (the whole label is the click target). Checked is the white (or ink) fill with a tick. */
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
    <label htmlFor={cid} className={cn('flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-body leading-snug', className)}>
      <BaseCheckbox.Root
        id={cid}
        checked={checked}
        disabled={disabled}
        required={required}
        onCheckedChange={(c) => onCheckedChange(c)}
        className="v-box mt-px"
      >
        <BaseCheckbox.Indicator className="flex">
          <Check className="size-4" strokeWidth={3} aria-hidden="true" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <span>{children}</span>
    </label>
  )
}

/** On/off switch: off is a glass pill with a grey knob, on is the white (or ink) fill. */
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
      className="v-switch"
    >
      <BaseSwitch.Thumb className="v-switch-thumb" />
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

/** Radio choices drawn as cards (e.g. the "make smaller" levels, the photo setting). The chosen card wears the gold ring. */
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
        <label key={o.value} className="v-choice">
          <Radio.Root value={o.value} className="v-radio">
            <Radio.Indicator className="v-radio-dot" />
          </Radio.Root>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="t-label">{o.label}</span>
            {o.description ? <span className="v-hint">{o.description}</span> : null}
          </span>
          {o.aside ? <span className="t-small shrink-0 tabular-nums text-text-muted">{o.aside}</span> : null}
        </label>
      ))}
    </RadioGroup>
  )
}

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
      className={cn('v-seg', className)}
    >
      {options.map((o) =>
        o.tip ? (
          <Tip key={o.value} label={o.tip}>
            <Radio.Root value={o.value} aria-label={o['aria-label']}>
              {o.label}
            </Radio.Root>
          </Tip>
        ) : (
          <Radio.Root key={o.value} value={o.value} aria-label={o['aria-label']}>
            {o.label}
          </Radio.Root>
        ),
      )}
    </RadioGroup>
  )
}
