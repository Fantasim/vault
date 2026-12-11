import { Link } from '@tanstack/react-router'
import { ChevronRight, Unlink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { IconButton, KindIcon, ScrollArea } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useLibraryStore } from '@/features/library/store'
import { standing, targetName } from './model'
import { useShares } from './queries'
import { openShare } from './store'
import { opensText, timeLeftText } from './words'

/** Now, moved on every minute, so "6 days left" stays true on a screen left open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** The links that still open, newest first, each with a name the index knows (a deleted item is left out). */
export function useStandingLinks() {
  const q = useShares()
  const files = useLibraryStore((s) => s.files)
  const folders = useLibraryStore((s) => s.folders)
  const now = useNow()
  const rows = useMemo(
    () =>
      (q.data ?? [])
        .filter((s) => standing(s, now))
        .map((share) => ({ share, name: targetName({ kind: share.kind, id: share.root }, { files, folders }) }))
        .filter((r): r is typeof r & { name: string } => !!r.name),
    [q.data, files, folders, now],
  )
  return { rows, now }
}

/**
 * The Shared panel under Downloads in the right column of the folder screen (computer), only when something is shared.
 * A row opens the Share dialog of that item (copy the link, make another one with other settings); the unlink button
 * asks to stop it.
 */
export function SharedPanel({ className }: { className?: string }) {
  const { rows, now } = useStandingLinks()
  const files = useLibraryStore((s) => s.files)
  if (rows.length === 0) return null
  return (
    <section aria-label="Shared" className={cn('v-glass v-panel flex min-h-0 flex-1 flex-col gap-3 !p-5', className)}>
      <h2 className="t-heading flex items-center justify-between gap-2">
        Shared
        <Link to="/shared" aria-label="All shared links" className="v-iconbtn v-iconbtn--quiet size-10 rounded-full">
          <ChevronRight className="size-5" aria-hidden="true" />
        </Link>
      </h2>
      <ScrollArea className="min-h-0 flex-1">
        <ul aria-label="Shared links" className="flex flex-col">
          {rows.map(({ share, name }) => {
            const kind = share.kind === 'folder' ? 'folder' : (files.get(share.root)?.kind ?? 'other')
            const left = timeLeftText(share, now)
            const target = { kind: share.kind, id: share.root }
            return (
              <li key={share.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openShare(target)}
                  aria-label={`${name}, ${left}, ${opensText(share.opens)}. Open its link`}
                  className="flex min-h-16 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-control px-1 py-2 text-left text-text transition-colors duration-150 ease-out hover:bg-glass-hover"
                >
                  <span aria-hidden="true" className={cn('v-chip flex-none', share.kind === 'folder' && 'v-chip--gold')}>
                    <KindIcon kind={kind} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="t-label v-clip">{name}</span>
                    <span className="v-row-meta v-clip">
                      {left} · {opensText(share.opens)}
                    </span>
                  </span>
                </button>
                <IconButton variant="quiet" aria-label={`Stop sharing ${name}`} tip="Stop sharing" tipSide="top" onClick={() => openShare({ ...target, stop: true })}>
                  <Unlink className="size-5" aria-hidden="true" />
                </IconButton>
              </li>
            )
          })}
        </ul>
      </ScrollArea>
    </section>
  )
}
