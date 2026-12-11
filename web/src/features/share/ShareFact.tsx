import { Copy, Link2, Share2 } from 'lucide-react'
import { Button, Fact, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { linkOf, type ShareTarget } from './model'
import { useStandingShare } from './queries'
import { openShare } from './store'
import { untilText } from './words'

/**
 * Details of a file or folder: "Shared by link · until 18 Dec" with Copy link and Stop sharing when it has a link that
 * works, else a quiet Share button.
 */
export function ShareFact({ target, className }: { target: ShareTarget; className?: string }) {
  const share = useStandingShare(target.id)
  if (!share) {
    return (
      <Button variant="glass" size="sm" icon={<Share2 className="size-5" aria-hidden="true" />} onClick={() => openShare(target)} className={cn('self-start', className)}>
        Share
      </Button>
    )
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await linkOf(share))
      toast.success('Link copied. Paste it into a message or an email.')
    } catch {
      toast.error("Couldn't copy the link.")
    }
  }
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <Fact icon={<Link2 size={22} />} label="Sharing" plain>
        Shared by link · {untilText(share)}
      </Fact>
      <div className="flex flex-wrap gap-2 pl-[60px] max-md:pl-0">
        <Button variant="glass" size="sm" icon={<Copy className="size-5" aria-hidden="true" />} onClick={() => void copy()}>
          Copy link
        </Button>
        <Button variant="quiet" size="sm" className="text-danger" onClick={() => openShare({ ...target, stop: true })}>
          Stop sharing
        </Button>
      </div>
    </div>
  )
}
