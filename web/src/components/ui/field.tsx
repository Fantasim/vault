import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from './cn'

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  /** A 20 px icon at the start (a key, a magnifier) */
  icon?: ReactNode
  /** Something at the end inside the box: a quiet icon button (show the password), a unit */
  trailing?: ReactNode
  /** The look of the box (width, margin) goes in `className`; classes for the <input> itself go here */
  inputClassName?: string
  /** The glass search box of the page header */
  search?: boolean
}

/**
 * The glass text box (.v-input): an optional icon, the field, an optional trailing control. It turns red by itself
 * when the input has aria-invalid="true" and wears the gold focus ring when the field has the focus.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, inputClassName, icon, trailing, search, ...rest },
  ref,
) {
  return (
    <div className={cn('v-input', search && 'v-input--search', className)}>
      {icon}
      <input ref={ref} className={inputClassName} {...rest} />
      {trailing}
    </div>
  )
})

type FieldRender = (p: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode

/** Label above a control, with an optional hint and error below it (both wired with aria-describedby). */
export function Field({
  label,
  hint,
  error,
  id,
  children,
  className,
  labelAside,
}: {
  label: string
  hint?: ReactNode
  error?: ReactNode
  id?: string
  className?: string
  labelAside?: ReactNode
  children: FieldRender
}) {
  const auto = useId()
  const fid = id ?? auto
  const hintId = hint ? `${fid}-hint` : undefined
  const errId = error ? `${fid}-err` : undefined
  const describedBy = [errId, hintId].filter(Boolean).join(' ') || undefined
  return (
    <div className={cn('v-field', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={fid} className="v-label">
          {label}
        </label>
        {labelAside}
      </div>
      {children({ id: fid, describedBy, invalid: Boolean(error) })}
      {error ? (
        <p id={errId} role="alert" className="v-hint v-hint--error">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="v-hint">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  label: string
  hint?: ReactNode
  error?: ReactNode
  id?: string
  fieldClassName?: string
  icon?: ReactNode
  trailing?: ReactNode
}

/** Label + glass text box + hint and error in one. */
export function TextField({ label, hint, error, id, fieldClassName, icon, trailing, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} id={id} className={fieldClassName}>
      {(p) => (
        <Input
          id={p.id}
          icon={icon}
          trailing={trailing}
          aria-describedby={p.describedBy}
          aria-invalid={p.invalid || undefined}
          {...input}
        />
      )}
    </Field>
  )
}
