import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Banner, Button, Help, Skeleton, toast } from '@/components/ui'
import { Page, PageHeader } from '@/components/page'
import {
  messageFor,
  useAdminCache,
  useAdminInvites,
  useAdminMutations,
  useAdminOverview,
  useAdminUsers,
  useMe,
} from '@/lib/api'
import type { AdminUser } from '@/lib/api'
import { CacheCard, CostCard, ExtensionsCard, FullBanner, InvitesCard, KindsCard, MemberStorageCard, StorageCard, Tiles } from './cards'
import { CacheSizeDialog, ClearCacheDialog, InviteDialog, PauseDialog, RaiseDialog, copyText } from './dialogs'
import { Members, type MemberAction } from './Members'
import { boxUse, joinLink } from './model'

type Open =
  | { kind: 'invite' }
  | { kind: 'raise'; user: AdminUser }
  | { kind: 'pause'; user: AdminUser }
  | { kind: 'cache-size' }
  | { kind: 'cache-clear' }
  | null

/** The admin page (docs/mockup D-Admin, M-More admin): usage, costs, members, invites, cache. Only the admin reaches it. */
export default function AdminPage() {
  const overview = useAdminOverview()
  const users = useAdminUsers()
  const invites = useAdminInvites()
  const cache = useAdminCache()
  const me = useMe()
  const { cancelInvite } = useAdminMutations()
  const [open, setOpen] = useState<Open>(null)
  const [busyCode, setBusyCode] = useState<string | null>(null)

  const failed = overview.isError || users.isError
  const o = overview.data
  const list = users.data ?? []
  const meId = me.data?.user.id ?? 0

  const onAction = (a: MemberAction, user: AdminUser) => setOpen(a === 'raise' ? { kind: 'raise', user } : { kind: 'pause', user })

  const copy = (code: string) => void copyText(joinLink(code, window.location.origin))
  const cancel = async (code: string) => {
    setBusyCode(code)
    try {
      await cancelInvite.mutateAsync(code)
      toast.success('Invite cancelled')
    } catch (err) {
      toast.error(messageFor(err))
    } finally {
      setBusyCode(null)
    }
  }

  return (
    <Page>
      <PageHeader
        title="Admin"
        description={
          <span className="inline-flex items-center gap-1">
            Sizes, counts and file types only.
            <Help label="What you can see here">
              <p>Only you see this page. Nobody, you included, can open members&apos; files: you see sizes, counts and file types only.</p>
            </Help>
          </span>
        }
        actions={
          <Button icon={<UserPlus className="size-5" aria-hidden="true" />} onClick={() => setOpen({ kind: 'invite' })}>
            Invite someone
          </Button>
        }
      />

      {failed ? (
        <Banner
          tone="error"
          action={
            <Button
              size="sm"
              variant="secondary"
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

      {o && boxUse(o).full ? <FullBanner o={o} /> : null}

      {o ? (
        <Tiles o={o} />
      ) : failed ? null : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6">
        {o ? <StorageCard o={o} /> : <Skeleton className="h-48" />}
        {cache.data ? (
          <CacheCard c={cache.data} onChangeSize={() => setOpen({ kind: 'cache-size' })} onClear={() => setOpen({ kind: 'cache-clear' })} />
        ) : cache.isError ? (
          <Banner tone="warn">Couldn&apos;t read the cache. It will show here when the server answers.</Banner>
        ) : (
          <Skeleton className="h-48" />
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6">
        {users.data ? <MemberStorageCard users={list} /> : <Skeleton className="h-64" />}
        {invites.data ? (
          <InvitesCard invites={invites.data} onCopy={copy} onCancel={(c) => void cancel(c)} busyCode={busyCode} />
        ) : (
          <Skeleton className="h-64" />
        )}
      </div>

      {o && users.data ? (
        <div className={`grid items-start gap-4 lg:gap-6 ${o.box.price_month > 0 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
          <KindsCard users={list} />
          <ExtensionsCard users={list} />
          {o.box.price_month > 0 ? <CostCard users={list} o={o} /> : null}
        </div>
      ) : null}

      {o && users.data ? (
        <Members users={list} overview={o} meId={meId} onAction={onAction} onInvite={() => setOpen({ kind: 'invite' })} />
      ) : (
        <Skeleton className="h-72" />
      )}

      {open?.kind === 'invite' ? <InviteDialog onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'raise' ? <RaiseDialog user={open.user} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'pause' ? <PauseDialog user={open.user} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'cache-size' && cache.data ? <CacheSizeDialog cache={cache.data} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'cache-clear' && cache.data ? <ClearCacheDialog cache={cache.data} onClose={() => setOpen(null)} /> : null}
    </Page>
  )
}
