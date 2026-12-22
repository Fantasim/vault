import { Feather } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { worthLight } from './rules'
import { useLessData } from './play'

/** "Use less data", and what it means for this song or video. */
export function lessDataTip(file: LibFile, on: boolean): string {
  if (file.light) return `${on ? 'Less data: on' : 'Use less data'} · ${formatBytes(file.light.size)}, not ${formatBytes(file.size)}`
  if (!on) return 'Use less data'
  return worthLight(file) ? 'Less data: on · no light copy of this one yet' : 'Less data: on · this one is already small'
}

/** The feather in the players: plays light copies. An icon with a tooltip, or (`phone`) an icon over a word. */
export function LessDataButton({ file, phone, small, className }: { file: LibFile; phone?: boolean; small?: boolean; className?: string }) {
  const [on, set] = useLessData()
  if (phone) {
    return (
      <button type="button" aria-label="Use less data" aria-pressed={on} onClick={() => set(!on)} className={cn('v-act', on && 'v-iconbtn--active', className)}>
        <Feather size={22} aria-hidden="true" />
        Less data
      </button>
    )
  }
  return (
    <IconButton variant={on ? 'active' : 'quiet'} size={small ? 'phone' : 'md'} aria-label="Use less data" aria-pressed={on} tip={lessDataTip(file, on)} tipSide="top" onClick={() => set(!on)} className={className}>
      <Feather size={24} strokeWidth={1.75} aria-hidden="true" />
    </IconButton>
  )
}
