import { useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { Banner, Button, Help, Segmented, Skeleton } from '@/components/ui'
import { Page, PageHeader } from '@/components/page'
import { useAdminCache, useAdminInvites, useAdminOverview, useAdminUsers } from '@/lib/api'
import type { AdminInvite, AdminUser } from '@/lib/api'
import { useIsPhone, useMinWidth } from '@/lib/viewport'
import { CostCard, FullBanner, InvitesCard, StoredCard, VaultSpaceCard, VaultSpaceStrip } from './cards'
import { CacheSizeDialog, CancelInviteDialog, ClearCacheDialog, FullDialog, InviteDialog, PauseDialog, RaiseDialog, copyText } from './dialogs'
import { Members, type MemberAction } from './Members'
import { boxUse, joinLink } from './model'
import { CacheCard, FileTypesCard, ServerCard, StorageCard } from './ServerCards'

type View = 'overview' | 'server'

type Open =
  | { kind: 'invite' }
  | { kind: 'raise'; user: AdminUser }
  | { kind: 'pause'; user: AdminUser }
  | { kind: 'cancel-invite'; invite: AdminInvite }
  | { kind: 'cache-size' }
  | { kind: 'cache-clear' }
  | { kind: 'full' }
  | null

/** The grids keep their cells one size: on a wide screen they fill the page; below that the overview's cards share one height and the server's cards each keep their own. */
const OVERVIEW_GRID =
  'flex flex-col gap-3 md:grid md:grid-cols-2 md:gap-4 md:[grid-auto-rows:22rem] xl:min-h-0 xl:flex-1 xl:grid-cols-3 xl:[grid-auto-rows:minmax(372px,1fr)] max-md:[&>section]:h-80 max-md:[&>section]:flex-none'
const SERVER_GRID =
  'grid grid-cols-1 gap-3 md:gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-2 lg:[grid-auto-rows:minmax(300px,1fr)]'

/** The admin page (docs/mockup D-Admin, D-AdminServer, M-Admin): the Vault's space, members, cost and invites, and the server. Only the admin reaches it. `back` is the phone's way up to More (the route supplies it). */
export default function AdminPage({ back }: { back?: ReactNode }) {
  const overview = useAdminOverview()
  const users = useAdminUsers()
  const invites = useAdminInvites()
  const cache = useAdminCache()
  const phone = useIsPhone()
  const [view, setView] = useState<View>('overview')
  // On a wide screen the cards share the page's height and scroll inside; below that the page scrolls
  const fills = useMinWidth(view === 'overview' ? 1280 : 1024)
  const [open, setOpen] = useState<Open>(null)

  const failed = overview.isError || users.isError
  const o = overview.data
  const list = users.data ?? []

  const onAction = (a: MemberAction, user: AdminUser) => setOpen(a === 'raise' ? { kind: 'raise', user } : { kind: 'pause', user })
  const close = () => setOpen(null)

  const switcher = (
    <Segmented<View>
      aria-label="Admin pages"
      value={view}
      onValueChange={setView}
      className={phone ? 'w-full [&>*]:flex-1' : undefined}
      options={[
        { value: 'overview', label: 'Overview' },
        { value: 'server', label: 'Server' },
      ]}
    />
  )

  return (
    <Page fill={fills}>
      <PageHeader
        title="Admin"
        back={back ? <span className="md:hidden">{back}</span> : undefined}
        aside={
          phone ? null : (
            <>
              {switcher}
              <Help label="What you can see here" side="bottom">
                <p>Only you see this page. Nobody, you included, can open members&apos; files: you see sizes, counts and file types only.</p>
              </Help>
            </>
          )
        }
        actions={
          <Button aria-label="Invite someone" icon={<Plus className="size-5" aria-hidden="true" />} onClick={() => setOpen({ kind: 'invite' })}>
            Invite
          </Button>
        }
      />
      {phone ? switcher : null}

      {failed ? (
        <Banner
          tone="danger"
          action={
            <Button
              size="sm"
              variant="glass"
              onClick={() => {
                void overview.refetch()
                void users.refetch()
              }}
            >
              Try again
            </Button>
          }
        >
          Couldn&apos;t load the admin page. Check your connection and try again.
        </Banner>
      ) : null}

      {o && boxUse(o).full ? <FullBanner o={o} onDetails={() => setOpen({ kind: 'full' })} /> : null}

      {view === 'overview' ? (
        <div className={OVERVIEW_GRID}>
          {o ? phone ? <VaultSpaceStrip o={o} /> : <VaultSpaceCard o={o} /> : failed ? null : <Skeleton className="h-full min-h-48 rounded-panel" />}
          {o && users.data ? (
            <Members users={list} overview={o} phone={phone} onAction={onAction} onInvite={() => setOpen({ kind: 'invite' })} />
          ) : failed ? null : (
            <Skeleton className="h-full min-h-48 rounded-panel md:col-span-2" />
          )}
          {users.data ? <StoredCard users={list} /> : failed ? null : <Skeleton className="h-full min-h-48 rounded-panel" />}
          {o && users.data ? <CostCard users={list} o={o} /> : failed ? null : <Skeleton className="h-full min-h-48 rounded-panel" />}
          {invites.data ? (
            <InvitesCard
              invites={invites.data}
              onCopy={(code) => void copyText(joinLink(code, window.location.origin))}
              onCancel={(invite) => setOpen({ kind: 'cancel-invite', invite })}
            />
          ) : (
            <Skeleton className="h-full min-h-48 rounded-panel" />
          )}
        </div>
      ) : (
        <div className={SERVER_GRID}>
          {o ? <StorageCard o={o} /> : failed ? null : <Skeleton className="h-full min-h-48 rounded-panel" />}
          {cache.data ? (
            <CacheCard c={cache.data} phone={phone} onChangeSize={() => setOpen({ kind: 'cache-size' })} onClear={() => setOpen({ kind: 'cache-clear' })} />
          ) : cache.isError ? (
            <Banner tone="warn">Couldn&apos;t read the cache. It will show here when the server answers.</Banner>
          ) : (
            <Skeleton className="h-full min-h-48 rounded-panel" />
          )}
          {o ? <ServerCard o={o} /> : failed ? null : <Skeleton className="h-full min-h-48 rounded-panel" />}
          {users.data ? <FileTypesCard users={list} /> : failed ? null : <Skeleton className="h-full min-h-48 rounded-panel" />}
        </div>
      )}

      {open?.kind === 'invite' ? <InviteDialog onClose={close} vaultLeft={o ? Math.max(0, o.service_cap - o.stored) : undefined} /> : null}
      {open?.kind === 'raise' ? <RaiseDialog user={open.user} onClose={close} /> : null}
      {open?.kind === 'pause' ? <PauseDialog user={open.user} onClose={close} /> : null}
      {open?.kind === 'cancel-invite' ? <CancelInviteDialog invite={open.invite} onClose={close} /> : null}
      {open?.kind === 'cache-size' && cache.data ? <CacheSizeDialog cache={cache.data} onClose={close} /> : null}
      {open?.kind === 'cache-clear' && cache.data ? <ClearCacheDialog cache={cache.data} onClose={close} /> : null}
      {open?.kind === 'full' && o ? <FullDialog overview={o} onClose={close} /> : null}
    </Page>
  )
}
