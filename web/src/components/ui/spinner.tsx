import { cn } from './cn'

/** A neutral ring that turns: "working, no figure". It takes the colour of the text around it. */
export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      className={cn('v-spinner inline-block size-5', className)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="12" cy="12" r="9" opacity="0.2" />
      <path d="M12 3a9 9 0 0 1 9 9" />
    </svg>
  )
}
