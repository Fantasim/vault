import { lazy, Suspense, useEffect, useMemo } from 'react'
import type { LibFile } from '@/features/library/types'
import { DocContent } from './DocContent'
import { isGallery } from './limits'
import * as lib from './lib'
import { useViewer } from './store'
import { ViewerFrame } from './ViewerFrame'
import './viewer.css'

// Photos and videos have their own window (the gallery); everything else opens in the frame below.
const Gallery = lazy(() => import('./gallery/Gallery').then((m) => ({ default: m.Gallery })))

/** Which id to show when the open file disappeared (deleted from here or elsewhere): the next, else the previous. */
export function neighbourId(ids: string[], at: number, alive: (id: string) => boolean): string | undefined {
  for (let i = at + 1; i < ids.length; i++) if (alive(ids[i]!)) return ids[i]
  for (let i = at - 1; i >= 0; i--) if (alive(ids[i]!)) return ids[i]
  return undefined
}

/**
 * Mounted once in the app shell. Opens whatever `useViewer.open(ids, index)` points at: the gallery for photos and
 * videos, the frame with the right viewer for everything else.
 */
export default function ViewerHost() {
  const { fileIds, index, open, close } = useViewer()
  const library = lib.useLibrary()
  const currentId = index >= 0 ? fileIds[index] : undefined
  const file = currentId ? library.files.get(currentId) : undefined
  const alive = (id: string) => {
    const f = library.files.get(id)
    return !!f && !f.deletedAt
  }

  // The open file went away: move on to a neighbour, or close.
  const gone = !!currentId && library.status !== 'loading' && !(file && !file.deletedAt)
  useEffect(() => {
    if (!gone) return
    const next = neighbourId(fileIds, index, alive)
    if (next) open(fileIds, fileIds.indexOf(next))
    else close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, currentId])

  const slides = useMemo<LibFile[]>(
    () => fileIds.map((id) => library.files.get(id)).filter((f): f is LibFile => !!f && !f.deletedAt && isGallery(f)),
    [fileIds, library.files],
  )

  if (!file || file.deletedAt) return null

  if (isGallery(file)) {
    const at = Math.max(0, slides.findIndex((f) => f.id === file.id))
    return (
      <Suspense fallback={null}>
        <Gallery
          files={slides}
          index={at}
          onIndex={(i) => {
            const f = slides[i]
            if (f) open(fileIds, fileIds.indexOf(f.id))
          }}
          onClose={close}
        />
      </Suspense>
    )
  }

  const live = fileIds.filter(alive)
  const n = live.indexOf(file.id) + 1
  return (
    // No `key` here: the frame (dialog, key listener, focus) stays; only the content below it restarts per file.
    <ViewerFrame
      file={file}
      position={{ n, of: live.length }}
      onClose={close}
      onStep={(d) => {
        // Read the store at the moment of the key press: two quick presses must not both start from the same file.
        const st = useViewer.getState()
        const cur = st.fileIds[st.index]
        const alive_ = st.fileIds.filter(alive)
        const to = alive_[alive_.indexOf(cur ?? '') + d]
        if (to) open(st.fileIds, st.fileIds.indexOf(to))
      }}
      onDownload={() => void lib.downloadFile(file)}
    >
      <DocContent file={file} onDownload={() => void lib.downloadFile(file)} />
    </ViewerFrame>
  )
}

