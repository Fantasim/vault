import { lazy, Suspense } from 'react'

// The dialog and the QR generator load only when someone opens it.
const DeviceLinkDialog = lazy(() => import('./DeviceLinkDialog'))

/**
 * "Sign in on another device": mounted only while open, so closing it unmounts it, which cancels the code on the
 * server and drops everything it held.
 */
export function DeviceLinkHost({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null
  return (
    <Suspense fallback={null}>
      <DeviceLinkDialog onClose={onClose} />
    </Suspense>
  )
}
