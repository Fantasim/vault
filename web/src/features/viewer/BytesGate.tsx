import type { ReactNode } from 'react'
import { formatBytes } from '@/components/format'
import { ProblemScreen, Opening } from './Screens'
import type { BytesState } from './useBytes'

/** Shows "Opening · 2.1 of 4.2 MB" while a file is read, the right problem screen on failure, then the viewer. */
export function BytesGate({
  state,
  retry,
  onDownload,
  children,
}: {
  state: BytesState
  retry: () => void
  onDownload: () => void
  children: (bytes: Uint8Array<ArrayBuffer>) => ReactNode
}) {
  if (state.status === 'loading') {
    return <Opening label={`Opening · ${formatBytes(state.done)} of ${formatBytes(state.total)}`} />
  }
  if (state.status === 'error') return <ProblemScreen problem={state.problem} onRetry={retry} onDownload={onDownload} />
  return <>{children(state.bytes)}</>
}

/** A thin strip of tools above a viewer's content. */
export function ViewerBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2 text-small text-text-2">
      {children}
    </div>
  )
}
