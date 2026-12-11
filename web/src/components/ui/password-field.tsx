import { Eye, EyeOff, KeyRound } from 'lucide-react'
import { useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { IconButton } from './button'
import { Field, Input } from './field'

export type PasswordFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> & {
  label: string
  hint?: ReactNode
  error?: ReactNode
  id?: string
  fieldClassName?: string
  /** Shown under the field, e.g. the strength meter */
  below?: ReactNode
}

/** A password box with a key at the start and an eye at the end that shows or hides what is typed. */
export function PasswordField({ label, hint, error, id, fieldClassName, below, className, ...input }: PasswordFieldProps) {
  const [shown, setShown] = useState(false)
  return (
    <Field label={label} hint={hint} error={error} id={id} className={fieldClassName}>
      {(p) => (
        <>
          <Input
            id={p.id}
            type={shown ? 'text' : 'password'}
            icon={<KeyRound className="size-5" aria-hidden="true" />}
            trailing={
              <IconButton
                variant="quiet"
                aria-label={shown ? 'Hide password' : 'Show password'}
                tip={false}
                className="-mr-2 size-10"
                onClick={() => setShown((s) => !s)}
              >
                {shown ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
              </IconButton>
            }
            aria-describedby={p.describedBy}
            aria-invalid={p.invalid || undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={className}
            {...input}
          />
          {below}
        </>
      )}
    </Field>
  )
}
