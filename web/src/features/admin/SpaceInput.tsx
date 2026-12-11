import { Field, Input, Segmented } from '@/components/ui'
import { UNITS, type Unit } from './model'

/** An amount of space: a number and a MB | GB | TB switch (docs/mockup D-AdminDialogs). */
export function SpaceInput({
  label,
  value,
  unit,
  onChange,
  hint,
  error,
  units = UNITS,
  id,
}: {
  label: string
  value: string
  unit: Unit
  onChange: (value: string, unit: Unit) => void
  hint?: React.ReactNode
  error?: React.ReactNode
  units?: Unit[]
  id?: string
}) {
  return (
    <Field label={label} hint={hint} error={error} id={id}>
      {(p) => (
        <div className="flex flex-wrap items-center gap-3">
          <Input
            id={p.id}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            aria-describedby={p.describedBy}
            aria-invalid={p.invalid || undefined}
            onChange={(e) => onChange(e.target.value, unit)}
            className="w-32 min-w-0 flex-1 tabular-nums sm:flex-none"
          />
          <Segmented
            aria-label={`${label}: unit`}
            value={unit}
            onValueChange={(u) => onChange(value, u)}
            options={units.map((u) => ({ value: u, label: u }))}
          />
        </div>
      )}
    </Field>
  )
}
