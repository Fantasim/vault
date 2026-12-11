import { Button, Dialog, SpaceMeter } from '@/components/ui'
import { formatBytes } from '@/components/format'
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

function AskDialog({ ask, done }: { ask: Ask; done: (resolve: () => void) => void }) {
  if (ask.kind === 'clash') {
    const first = ask.names[0] ?? ''
    const many = ask.names.length > 1
    return (
      <Dialog
        open
        persistent
        onOpenChange={(o) => !o && done(() => ask.resolve(false))}
        title={many ? `${ask.names.length} files have names that are already taken here.` : `There is already a ${first} here.`}
        description="Vault never replaces a file. “Keep both” saves the new one with a number added."
        actions={
          <>
            <Button variant="secondary" onClick={() => done(() => ask.resolve(false))}>
              Cancel
            </Button>
            <Button onClick={() => done(() => ask.resolve(true))}>Keep both</Button>
          </>
        }
      >
        <p className="text-small text-muted">In {ask.folder}</p>
      </Dialog>
    )
  }
  if (ask.kind === 'no-space') {
    return (
      <Dialog
        open
        persistent
        onOpenChange={(o) => !o && done(() => ask.resolve('cancel'))}
        title="Not enough space"
        description={`These files need ${formatBytes(ask.needed)} and you have ${formatBytes(ask.left)} left. Ask Louis for more, or add fewer files.`}
        actions={
          <>
            <Button variant="secondary" onClick={() => done(() => ask.resolve('cancel'))}>
              Cancel
            </Button>
            <Button onClick={() => done(() => ask.resolve('fit'))}>Add what fits</Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <SpaceMeter used={ask.used} total={ask.quota} label="Your space" />
          <p className="text-small">
            <strong>{formatBytes(ask.used)}</strong> <span className="text-muted">of {formatBytes(ask.quota)} used</span>
          </p>
        </div>
      </Dialog>
    )
  }
  const many = ask.tops > 1
  const has = [
    ask.folders > 0 ? `${ask.folders} ${ask.folders === 1 ? 'folder' : 'folders'}` : '',
    `${ask.files} ${ask.files === 1 ? 'file' : 'files'}`,
  ]
    .filter(Boolean)
    .join(' and ')
  return (
    <Dialog
      open
      persistent
      onOpenChange={(o) => !o && done(() => ask.resolve(false))}
      title={many ? `Add ${ask.name} to ${ask.into}?` : `Add the folder “${ask.name}” to ${ask.into}?`}
      description={`${many ? 'They have' : 'It has'} ${has} (${formatBytes(ask.bytes)}).`}
      actions={
        <>
          <Button variant="secondary" onClick={() => done(() => ask.resolve(false))}>
            Cancel
          </Button>
          <Button onClick={() => done(() => ask.resolve(true))}>{many ? 'Add folders' : 'Add folder'}</Button>
        </>
      }
    />
  )
}
