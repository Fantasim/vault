import { Link2 } from 'lucide-react'
import { cn } from '@/components/ui/cn'
import { useStandingShare } from './queries'

/**
 * The small neutral mark of an item that has a link that still works (not gold: gold means "sealed and yours").
 * `over` places it on a picture (top left of a tile), otherwise it sits in the line.
 */
export function SharedMark({ id, over, className }: { id: string; over?: boolean; className?: string }) {
  const share = useStandingShare(id)
  if (!share) return null
  return (
    <span role="img" aria-label="Shared by link" title="Shared by link" className={cn('v-shared', over && 'v-shared--over', className)}>
      <Link2 size={16} strokeWidth={2} aria-hidden="true" />
    </span>
  )
}
