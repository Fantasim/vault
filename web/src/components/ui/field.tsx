import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from './cn'

export const inputStyles =
  'min-h-12 w-full rounded-control border bg-surface px-4 text-base text-text placeholder:text-muted disabled:opacity-60 aria-[invalid=true]:border-danger'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(inputStyles, 'border-border-strong', className)} {...rest} />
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
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={fid} className="text-[0.9375rem] font-semibold">
          {label}
        </label>
        {labelAside}
      </div>
      {children({ id: fid, describedBy, invalid: Boolean(error) })}
      {error ? (
        <p id={errId} role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-small text-muted">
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
}

export function TextField({ label, hint, error, id, fieldClassName, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} id={id} className={fieldClassName}>
      {(p) => <Input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid || undefined} {...input} />}
    </Field>
  )
}
