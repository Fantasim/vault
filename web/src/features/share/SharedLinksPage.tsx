import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Link2, Unlink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { BackButton, Page, PageHeader, SealedLink } from '@/components/page'
import { Button, Dialog, Glass, HoverTip, KindIcon, Message, Ring, ScrollArea, Sheet, Skeleton, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { ago, TIME } from '@/features/details/lib'
import { useLibraryStore } from '@/features/library/store'
import { api, messageFor, qk, type Share } from '@/lib/api'
import { useIsPhone } from '@/lib/viewport'
import { linkOf, standing, targetName } from './model'
import { useShares } from './queries'
import { opensText, timeLeftPercent, timeLeftText, whatText } from './words'

/** Now, moved on every minute, so "6 days left" and "2 h ago" stay true on a screen left open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** The last 10 opens of one link and the bytes it sent (asked when the tip or sheet opens). */
function OpensDetail({ share }: { share: Share }) {
  const q = useQuery({ queryKey: [...qk.shares, share.id], queryFn: () => api.share(share.id), staleTime: 0 })
  return (
    <span className="flex max-w-[400px] flex-col gap-1.5 text-left">
      <b>
        {opensText(share.opens)} · {formatBytes(share.sent)} sent
      </b>
      {q.data ? (
        q.data.opens_list.length ? (
          q.data.opens_list.map((o, i) => (
            <span key={i} className="font-normal">
              {TIME(o.at)} · {o.device} · <span className="font-mono">{o.ip}</span>
            </span>
          ))
        ) : null
      ) : (
        <span className="font-normal text-text-muted">Opening…</span>
      )}
    </span>
  )
}

function opensLine(s: Share, now: number): string {
  const head = opensText(s.opens)
  return s.last_open ? `${head} · last ${ago(s.last_open.at, now)}, ${s.last_open.device}` : head
}

function Row({ share, now, onStop }: { share: Share; now: number; onStop: (s: Share) => void }) {
  const phone = useIsPhone()
  const files = useLibraryStore((s) => s.files)
  const folders = useLibraryStore((s) => s.folders)
  const [sheet, setSheet] = useState(false)
  const name = targetName({ kind: share.kind, id: share.root }, { files, folders })
  const live = standing(share, now)
  const kind = share.kind === 'folder' ? 'folder' : (files.get(share.root)?.kind ?? 'other')
  const left = timeLeftText(share, now)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await linkOf(share))
      toast.success('Link copied. Paste it into a message or an email.')
    } catch {
      toast.error("Couldn't copy the link.")
    }
  }
  const opens = (
    <span className="v-row-meta v-clip">{opensLine(share, now)}</span>
  )
  return (
    <li className={cn('flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-hairline py-3 last:border-b-0', !live && 'opacity-60')}>
      <span aria-hidden="true" className={cn('v-chip flex-none', share.kind === 'folder' && 'v-chip--gold')}>
        <KindIcon kind={kind} />
      </span>
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <span className="t-label v-clip" title={name}>
          {name ?? 'Deleted'}
        </span>
        <span className="v-row-meta v-clip">{whatText(share)}</span>
        {phone ? (
          <button type="button" className="text-left" onClick={() => setSheet(true)} aria-label={`Opens of this link: ${opensLine(share, now)}`}>
            {opens}
          </button>
        ) : (
          <HoverTip content={<OpensDetail share={share} />} side="bottom">
            <span tabIndex={0} aria-label={`Opens of this link: ${opensLine(share, now)}`} className="min-w-0 rounded-chip">
              {opens}
            </span>
          </HoverTip>
        )}
      </div>
      <div className="flex flex-none items-center gap-x-4 gap-y-2 max-md:w-full max-md:flex-wrap max-md:justify-between">
      <div className="flex flex-none items-center gap-2.5">
        <Ring
          value={timeLeftPercent(share, now)}
          size={40}
          label={live ? `Works: ${left}` : 'Ended'}
          amount={share.expires_at ? `Until ${TIME(share.expires_at, now)}` : left}
          center={<span aria-hidden="true" />}
        />
        <span className="t-small whitespace-nowrap md:w-[6.5rem]">{left}</span>
      </div>
      {live ? (
        <div className="flex flex-none gap-2">
          <Button variant="glass" size="sm" icon={<Copy className="size-5" aria-hidden="true" />} onClick={() => void copy()}>
            Copy link
          </Button>
          <Button variant="quiet" size="sm" className="text-danger" onClick={() => onStop(share)}>
            Stop
          </Button>
        </div>
      ) : null}
      </div>
      {phone && sheet ? (
        <Sheet open onOpenChange={(o) => !o && setSheet(false)} title={name ?? 'Deleted'}>
          <OpensDetail share={share} />
        </Sheet>
      ) : null}
    </li>
  )
}

/**
 * Shared links (/shared): every link of the member that still works, newest first, then the ones that ended in the
 * last 30 days, dimmed. Each says what it opens, how long it still works, how often it was opened and from where.
 */
export function SharedLinksPage() {
  const phone = useIsPhone()
  const q = useShares()
  const qc = useQueryClient()
  const now = useNow()
  const [stopping, setStopping] = useState<Share | null>(null)
  const [busy, setBusy] = useState(false)
  const { live, ended } = useMemo(() => {
    const list = q.data ?? []
    return { live: list.filter((s) => standing(s, now)), ended: list.filter((s) => !standing(s, now)) }
  }, [q.data, now])

  async function stop(s: Share) {
    setBusy(true)
    try {
      await api.stopShare(s.id)
      await qc.invalidateQueries({ queryKey: qk.shares })
      toast('Link stopped. It no longer opens.')
      setStopping(null)
    } catch (e) {
      toast.error(messageFor(e))
    } finally {
      setBusy(false)
    }
  }

  let body
  if (q.isLoading) {
    body = (
      <div role="status" aria-label="Opening your links" className="flex flex-col gap-2">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    )
  } else if (q.isError) {
    body = <Message title={messageFor(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />
  } else if (!live.length && !ended.length) {
    body = <Message icon={<Link2 aria-hidden="true" />} title="Nothing is shared" />
  } else {
    body = (
      <Glass className="flex min-h-0 flex-col rounded-panel px-5 py-1">
        <ScrollArea className="max-h-[calc(100dvh-14rem)] min-h-0">
          <ul aria-label="Shared links" className="flex flex-col">
            {live.map((s) => (
              <Row key={s.id} share={s} now={now} onStop={setStopping} />
            ))}
          </ul>
          {ended.length ? (
            <>
              <h2 className="t-small pt-4 pb-1 text-text-muted">Ended</h2>
              <ul aria-label="Ended links" className="flex flex-col">
                {ended.map((s) => (
                  <Row key={s.id} share={s} now={now} onStop={setStopping} />
                ))}
              </ul>
            </>
          ) : null}
        </ScrollArea>
      </Glass>
    )
  }

  return (
    <Page className="md:max-w-[960px]">
      <PageHeader
        title="Shared links"
        back={phone ? <BackButton label="Back to More" render={<Link to="/more" />} /> : <BackButton label="Back to Settings" render={<Link to="/settings" />} />}
        actions={<SealedLink />}
      />
      {body}
      <Dialog
        open={!!stopping}
        onOpenChange={(o) => !o && setStopping(null)}
        title="Stop this link?"
        icon={<Unlink className="size-6" aria-hidden="true" />}
        actions={
          <>
            <Button variant="quiet" onClick={() => setStopping(null)} autoFocus>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={() => stopping && void stop(stopping)}>
              Stop the link
            </Button>
          </>
        }
      >
        <p>People who have it can no longer open it. What they already saved stays with them.</p>
      </Dialog>
    </Page>
  )
}
