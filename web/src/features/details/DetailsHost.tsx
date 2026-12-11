import { Dialog } from '@/components/ui'
import { useFile } from '@/features/library/hooks'
import { useIsPhone } from '@/features/files/shared'
import { DetailsBody } from './DetailsPanel'
import { useDetails } from './store'

/**
 * Details of a file (kind, size, added, folder, its last 10 downloads: only the owner sees them). On a computer the
 * folder screen shows it in its right column (see FilesPage); here it is a dialog, a bottom sheet on a phone, for
 * everywhere else: over a viewer, over Photos and Music.
 */
export function DetailsHost() {
  const id = useDetails((s) => s.fileId)
  const inline = useDetails((s) => s.inline)
  const close = useDetails((s) => s.close)
  const phone = useIsPhone()
  const file = useFile(id ?? undefined)
  if (!id || !file || (inline && !phone)) return null
  return (
    <Dialog open onOpenChange={(o) => !o && close()} title="Details" size="md" variant={phone ? 'sheet' : 'dialog'}>
      <DetailsBody fileId={id} />
    </Dialog>
  )
}
