import { useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from './cn'
import { Field, inputStyles } from './field'

export type PasswordFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> & {
  label: string
  hint?: ReactNode
  error?: ReactNode
  id?: string
  fieldClassName?: string
  /** Shown under the field, e.g. the strength meter */
  below?: ReactNode
}

export function PasswordField({
  label,
  hint,
  error,
  id,
  fieldClassName,
  below,
  className,
  ...input
}: PasswordFieldProps) {
  const [shown, setShown] = useState(false)
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      id={id}
      className={fieldClassName}
      labelAside={
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-pressed={shown}
          className="min-h-8 rounded-sm px-1 text-[0.9375rem] font-semibold text-mint hover:text-mint-hover"
        >
          {shown ? 'Hide' : 'Show'}
        </button>
      }
    >
      {(p) => (
        <>
          <input
            id={p.id}
            type={shown ? 'text' : 'password'}
            aria-describedby={p.describedBy}
            aria-invalid={p.invalid || undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={cn(inputStyles, 'border-border-strong', className)}
            {...input}
          />
          {below}
        </>
      )}
    </Field>
  )
}
