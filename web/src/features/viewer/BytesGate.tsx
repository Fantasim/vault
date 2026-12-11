import type { ReactNode } from 'react'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { Opening, ProblemScreen } from './Screens'
import type { BytesState } from './useBytes'

/** Shows "Opening · 2.1 of 4.2 MB" while a file is read, the right problem screen on failure, then the viewer. */
export function BytesGate({
  file,
  state,
  retry,
  onDownload,
  children,
}: {
  file: Pick<LibFile, 'name' | 'size'>
  state: BytesState
  retry: () => void
  onDownload: () => void
  children: (bytes: Uint8Array<ArrayBuffer>) => ReactNode
}) {
  if (state.status === 'loading') {
    return <Opening file={file} label={`Opening · ${formatBytes(state.done)} of ${formatBytes(state.total)}`} />
  }
  if (state.status === 'error') return <ProblemScreen problem={state.problem} file={file} onRetry={retry} onDownload={onDownload} />
  return <>{children(state.bytes)}</>
}
