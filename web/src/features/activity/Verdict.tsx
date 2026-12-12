import { ShieldCheck, TriangleAlert } from 'lucide-react'
import { cn } from '@/components/ui/cn'
import type { Verdict } from './model'

/** The verdict as one line: a shield when all is the member's own, a gold warning when something waits for "It was me". */
export function VerdictLine({ v, big }: { v: Verdict; big?: boolean }) {
  const Icon = v.tone === 'ok' ? ShieldCheck : TriangleAlert
  return (
    <div role="status" className="flex min-w-0 flex-1 items-center gap-3">
      <span aria-hidden="true" className={cn('v-chip flex-none', v.tone === 'alert' ? 'v-chip--gold' : 'text-ok', big && 'size-[52px]')}>
        <Icon size={big ? 26 : 22} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {big ? <h2 className="t-heading v-clip">{v.title}</h2> : <span className="t-label v-clip">{v.title}</span>}
        <span className="v-row-meta v-clip leading-tight">{v.detail}</span>
      </span>
    </div>
  )
}
