import { lazy, Suspense, useEffect } from 'react'
import { useShareDialog } from './store'
import { startShareSync } from './sync'

const ShareDialog = lazy(() => import('./ShareDialog'))

/**
 * Mounted once with the files dialogs: the Share dialog (loaded when something is shared) and the keeping up to date
 * of the member's shared folders, which runs while the member's app is open.
 */
export function ShareHost() {
  const target = useShareDialog((s) => s.target)
  const close = useShareDialog((s) => s.close)
  useEffect(() => startShareSync(), [])
  if (!target) return null
  return (
    <Suspense fallback={null}>
      <ShareDialog key={`${target.kind}:${target.id}`} target={target} onClose={close} />
    </Suspense>
  )
}
