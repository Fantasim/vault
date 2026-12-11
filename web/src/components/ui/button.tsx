import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from './cn'
import { Spinner } from './spinner'
import { Tip } from './tooltip'

export const buttonStyles = cva(
  'inline-flex items-center justify-center gap-2 font-semibold select-none whitespace-nowrap transition-colors disabled:cursor-not-allowed',
  {
    variants: {
      variant: {
        primary: 'bg-mint text-ink hover:bg-mint-hover disabled:bg-track disabled:text-muted',
        secondary: 'border border-white/10 bg-white/5 text-text hover:bg-white/10 disabled:opacity-50',
        danger: 'border border-danger-line bg-transparent text-danger hover:bg-danger-deep disabled:opacity-50',
        warn: 'border border-amber-line bg-amber-deep text-amber-text hover:brightness-110 disabled:opacity-50',
        link: 'text-mint hover:text-mint-hover hover:underline underline-offset-2 disabled:opacity-50',
        ghost: 'text-text-2 hover:bg-white/5 hover:text-text disabled:opacity-50',
      },
      size: {
        md: 'min-h-12 rounded-control px-5 text-base',
        sm: 'min-h-11 rounded-full px-4 text-[0.9375rem]',
        inline: 'min-h-0 rounded-sm px-0.5 text-[inherit]',
      },
      block: { true: 'w-full', false: '' },
    },
    defaultVariants: { variant: 'primary', size: 'md', block: false },
  },
)

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonStyles> & { loading?: boolean; icon?: ReactNode; tip?: string; tipSide?: 'top' | 'bottom' | 'left' | 'right' }

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, block, loading, icon, className, children, disabled, type = 'button', tip, tipSide, ...rest },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonStyles({ variant, size, block }), className)}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  )
  return tip ? (
    <Tip label={tip} side={tipSide}>
      {button}
    </Tip>
  ) : (
    button
  )
})

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  'aria-label': string
  tone?: 'plain' | 'mint'
  children?: ReactNode
  /** The tooltip text: the aria-label by default, a shorter word when the label is long, or false for none. */
  tip?: string | false
  tipSide?: 'top' | 'bottom' | 'left' | 'right'
}

/** Round icon-only button: the accessible name is required, and its name shows as a tooltip on hover and focus. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { tone = 'plain', className, type = 'button', children, tip, tipSide, ...rest },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-50',
        tone === 'mint' ? 'bg-mint text-ink hover:bg-mint-hover' : 'text-text hover:bg-white/10',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
  if (tip === false) return button
  return (
    <Tip label={tip ?? rest['aria-label']} side={tipSide}>
      {button}
    </Tip>
  )
})
