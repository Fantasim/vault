import { useRender } from '@base-ui/react/use-render'
import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { cn } from './cn'
import { Spinner } from './spinner'
import { Tip } from './tooltip'

/**
 * Variants: primary (white on dark, ink on light: ONE per view), glass (the quiet panel button, the old "secondary"),
 * quiet (no box, the old "ghost"), danger, warn, link (underlined words). `secondary` and `ghost` are the old names
 * and still work. Sizes: md 52 px, sm 44 px, lg 56 px (the main action of a panel), inline (words in a sentence).
 */
export const buttonStyles = cva('v-btn', {
  variants: {
    variant: {
      primary: 'v-btn--primary',
      glass: 'v-btn--glass',
      quiet: 'v-btn--quiet',
      danger: 'v-btn--danger',
      warn: 'v-btn--warn',
      link: 'v-btn--link',
      secondary: 'v-btn--glass',
      ghost: 'v-btn--quiet',
    },
    size: { md: '', sm: 'v-btn--sm', lg: 'v-btn--lg', inline: 'v-btn--inline' },
    block: { true: 'v-btn--block', false: '' },
  },
  defaultVariants: { variant: 'primary', size: 'md', block: false },
})

type Side = 'top' | 'bottom' | 'left' | 'right'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonStyles> & {
    /** Shows a ring instead of the icon and blocks clicks while something is working */
    loading?: boolean
    icon?: ReactNode
    /** A floating tooltip on hover and focus */
    tip?: string
    tipSide?: Side
    /** Draw another element with the button's look and props, e.g. render={<Link to="/settings" />} */
    render?: ReactElement
  }

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, block, loading, icon, className, children, disabled, type = 'button', tip, tipSide, render, ...rest },
  ref,
) {
  const off = Boolean(disabled || loading)
  const button = useRender({
    defaultTagName: 'button',
    render,
    ref,
    props: {
      ...rest,
      type: render ? undefined : type,
      disabled: render ? undefined : off,
      'aria-disabled': render && off ? true : undefined,
      'aria-busy': loading || undefined,
      className: cn(buttonStyles({ variant, size, block }), className),
      children: (
        <>
          {loading ? <Spinner /> : icon}
          {children}
        </>
      ),
    },
  })
  return tip ? (
    <Tip label={tip} side={tipSide}>
      {button}
    </Tip>
  ) : (
    button
  )
})

const ICON_VARIANT = {
  glass: '',
  quiet: 'v-iconbtn--quiet',
  active: 'v-iconbtn--active',
  gold: 'v-iconbtn--gold',
  danger: 'v-iconbtn--danger',
  primary: 'v-iconbtn--primary',
} as const

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  'aria-label': string
  /** glass: the resting glass square; quiet: no box; active: pressed look; gold: the Sealed colour; danger; primary: the one main round action */
  variant?: keyof typeof ICON_VARIANT
  /** md is 52 px (computer), phone is 48 px (the smallest a finger must hit), auto is 48 px on a phone and 52 px from the tablet width up */
  size?: 'md' | 'phone' | 'auto'
  /** The old tone prop: plain is a quiet button, mint is primary. */
  tone?: 'plain' | 'mint'
  children?: ReactNode
  /** The tooltip text: the aria-label by default, a shorter word when the label is long, or false for none. */
  tip?: string | false
  tipSide?: Side
  render?: ReactElement
}

/**
 * Square icon-only button: the accessible name is required, and its name shows as a tooltip on hover and focus.
 * Put a 24 px lucide icon inside (22 px in the phone size).
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant, size = 'md', tone, className, type = 'button', children, tip, tipSide, render, ...rest },
  ref,
) {
  const look = variant ?? (tone === 'mint' ? 'primary' : tone === 'plain' ? 'quiet' : 'glass')
  const button = useRender({
    defaultTagName: 'button',
    render,
    ref,
    props: {
      ...rest,
      type: render ? undefined : type,
      className: cn('v-iconbtn', size !== 'md' && 'v-iconbtn--sm', size === 'auto' && 'md:size-control md:rounded-control', ICON_VARIANT[look], className),
      children,
    },
  })
  if (tip === false) return button
  return (
    <Tip label={tip ?? rest['aria-label']} side={tipSide}>
      {button}
    </Tip>
  )
})
