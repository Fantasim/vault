import { Share, SquarePlus } from 'lucide-react'
import { Button, Sheet } from '@/components/ui'

/** "Add Vault to your Home Screen": Safari cannot install by itself, so Vault shows the three steps (docs/mockup M-Install). */
export function IosInstallSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add Vault to your Home Screen"
      description="It opens full screen, like an app."
      actions={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Not now
        </Button>
      }
    >
      <ol className="flex flex-col gap-3">
        <Step n={1}>
          Tap the Share button{' '}
          <Share className="inline size-5 align-text-bottom text-info" aria-label="Share" role="img" /> at the bottom of Safari.
        </Step>
        <Step n={2}>
          Choose{' '}
          <span className="inline-flex items-center gap-1.5 font-semibold text-text">
            <SquarePlus className="size-5" aria-hidden="true" />
            Add to Home Screen
          </span>
          .
        </Step>
        <Step n={3}>
          Tap <strong className="text-text">Add</strong>.
        </Step>
      </ol>
    </Sheet>
  )
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 rounded-control border border-border bg-surface px-4 py-3 text-text-2">
      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-mint-deep font-bold text-mint">
        {n}
      </span>
      <span className="min-w-0 pt-0.5">{children}</span>
    </li>
  )
}
