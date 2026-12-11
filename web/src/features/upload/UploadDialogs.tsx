import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Copy, TriangleAlert } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Button, HoverTip, KindIcon, SpaceMeter } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { extOf, kindForExt } from '@/components/ui/kinds'
import { formatBytes } from '@/components/format'
import { uniqueName } from '@/features/library/derive'
import { useUploads, type Ask } from './store'

/** The questions the engine waits on: same name, not enough space, and "add this folder?". One at a time. */
export function UploadDialogs() {
  const ask = useUploads((s) => s.asks[0])
  const pop = useUploads((s) => s.popAsk)
  if (!ask) return null
  const done = (resolve: () => void) => {
    pop(ask.id)
    resolve()
  }
  return <AskDialog key={ask.id} ask={ask} done={done} />
}

/**
 * The three questions share one size and keep their buttons in the same place (docs/mockup/obsidian D-UploadStates):
 * an optional icon chip, the title, the body (it scrolls if long), then Cancel and the one main button. They have no
 * close button: leaving by Escape is the same as Cancel.
 */
function AskShell({
  title,
  icon,
  onCancel,
  actions,
  children,
}: {
  title: string
  icon?: ReactNode
  onCancel: () => void
  actions: ReactNode
  children: ReactNode
}) {
  const buttons = useRef<HTMLDivElement>(null)
  return (
    <BaseDialog.Root open onOpenChange={(o) => !o && onCancel()} disablePointerDismissal>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="v-scrim fixed inset-0 z-50" />
        <BaseDialog.Viewport className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <BaseDialog.Popup className="v-dialog v-dialog--fixed v-float" initialFocus={() => buttons.current?.querySelector('button') ?? true}>
            <span aria-hidden="true" className="v-grab sm:hidden" />
            {icon ? (
              <span aria-hidden="true" className="v-chip">
                {icon}
              </span>
            ) : null}
            <div className="v-dialog-head">
              <BaseDialog.Title>{title}</BaseDialog.Title>
            </div>
            <div className="v-dialog-body v-scroll">{children}</div>
            <div ref={buttons} className="v-actions">
              {actions}
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

function Line({ icon, tone, children }: { icon: ReactNode; tone?: 'warn'; children: ReactNode }) {
  return (
    <div className="v-fact !text-[16px]">
      <span aria-hidden="true" className={cn('v-chip', tone === 'warn' && 'text-warn')}>
        {icon}
      </span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function AskDialog({ ask, done }: { ask: Ask; done: (resolve: () => void) => void }) {
  if (ask.kind === 'clash') {
    const first = ask.names[0] ?? ''
    const many = ask.names.length > 1
    const next = uniqueName(first, new Set([first.toLowerCase()]))
    return (
      <AskShell
        title="Same name"
        icon={many ? <Copy className="size-6" /> : <KindIcon kind={kindForExt(extOf(first))} size={24} />}
        onCancel={() => done(() => ask.resolve(false))}
        actions={
          <>
            <Button variant="quiet" onClick={() => done(() => ask.resolve(false))}>
              Cancel
            </Button>
            <Button onClick={() => done(() => ask.resolve(true))}>Keep both</Button>
          </>
        }
      >
        <p>{many ? `${ask.names.length} files have names that are already taken here.` : `There is already a ${first} here.`}</p>
        <Line icon={<Copy className="size-6" />}>{many ? `The new ones get a number added, like ${next}` : `New one: ${next}`}</Line>
        <p className="t-small">In {ask.folder}</p>
      </AskShell>
    )
  }
  if (ask.kind === 'no-space') {
    return (
      <AskShell
        title="Not enough space"
        icon={<TriangleAlert className="size-6 text-warn" />}
        onCancel={() => done(() => ask.resolve('cancel'))}
        actions={
          <>
            <Button variant="quiet" onClick={() => done(() => ask.resolve('cancel'))}>
              Cancel
            </Button>
            <Button onClick={() => done(() => ask.resolve('fit'))}>Add what fits</Button>
          </>
        }
      >
        <p>{`These files need ${formatBytes(ask.needed)} and you have ${formatBytes(ask.left)} left. Ask Louis for more, or add fewer files.`}</p>
        <HoverTip content={`${formatBytes(ask.used)} of ${formatBytes(ask.quota)} used`}>
          <div tabIndex={0} className="mt-10 rounded-full">
            <SpaceMeter used={ask.used} total={ask.quota} label={`Your space: ${formatBytes(ask.used)} of ${formatBytes(ask.quota)} used`} />
          </div>
        </HoverTip>
      </AskShell>
    )
  }
  const many = ask.tops > 1
  const counts = [
    ask.folders > 0 ? `${ask.folders} ${ask.folders === 1 ? 'folder' : 'folders'}` : '',
    `${ask.files} ${ask.files === 1 ? 'file' : 'files'}`,
    formatBytes(ask.bytes),
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <AskShell
      title={many ? `Add ${ask.name}?` : `Add the folder ${ask.name}?`}
      onCancel={() => done(() => ask.resolve(false))}
      actions={
        <>
          <Button variant="quiet" onClick={() => done(() => ask.resolve(false))}>
            Cancel
          </Button>
          <Button onClick={() => done(() => ask.resolve(true))}>{many ? 'Add folders' : 'Add folder'}</Button>
        </>
      }
    >
      <div aria-hidden="true" className="pointer-events-none w-[180px]">
        <div className="v-folder v-glass">
          <span className="v-folder-top">
            <KindIcon kind="folder" size={34} />
            <span className="v-folder-count">{ask.files}</span>
          </span>
          <span className="v-folder-name">{ask.name}</span>
        </div>
      </div>
      <p>{`${counts} will be added inside ${ask.into}, with ${many ? 'their' : 'its'} folders as they are.`}</p>
    </AskShell>
  )
}
