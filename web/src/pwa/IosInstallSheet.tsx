import { Plus, Share, SquarePlus, type LucideIcon } from 'lucide-react'
import { LogoMark } from '@/components/logo'
import { Button, Sheet } from '@/components/ui'

const STEPS: { icon: LucideIcon; words: string }[] = [
  { icon: Share, words: 'Tap Share' },
  { icon: SquarePlus, words: 'Choose Add to Home Screen' },
  { icon: Plus, words: 'Tap Add' },
]

/** "Add Vault to your Home Screen": Safari cannot install by itself, so Vault shows the three steps (docs/mockup/obsidian M-GettingIn). */
export function IosInstallSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add Vault to your Home Screen"
      mark={<LogoMark size={52} />}
      actions={
        <Button variant="glass" block onClick={() => onOpenChange(false)}>
          Not now
        </Button>
      }
    >
      <ol className="flex flex-col gap-1">
        {STEPS.map(({ icon: Icon, words }, i) => (
          <li key={words} className="flex min-h-16 items-center gap-4">
            <span aria-hidden="true" className="v-chip size-[52px]">
              <Icon size={24} />
            </span>
            <span className="t-label text-[17px]">
              <span className="sr-only">{i + 1}. </span>
              {words}
            </span>
          </li>
        ))}
      </ol>
    </Sheet>
  )
}
