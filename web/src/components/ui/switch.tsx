import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { useId, type ReactNode } from 'react'
import { cn } from './cn'

/** An on/off setting with its words on the left (the whole row is the click target): "Ask for a password". */
export function Switch({
  checked,
  onCheckedChange,
  children,
  className,
  disabled,
  id,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  children: ReactNode
  className?: string
  disabled?: boolean
  id?: string
}) {
  const auto = useId()
  const sid = id ?? auto
  return (
    <label htmlFor={sid} className={cn('flex min-h-12 cursor-pointer items-center justify-between gap-4 text-body', className)}>
      <span>{children}</span>
      <BaseSwitch.Root id={sid} checked={checked} disabled={disabled} onCheckedChange={(c) => onCheckedChange(c)} className="v-switch">
        <BaseSwitch.Thumb className="v-switch-thumb" />
      </BaseSwitch.Root>
    </label>
  )
}
