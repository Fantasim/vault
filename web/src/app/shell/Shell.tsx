import { lazy, Suspense, type ReactNode } from 'react'
import { useMe } from '@/lib/api'
import { Button, Spinner } from '@/components/ui'
import { messageFor } from '@/lib/api'
import { cn } from '@/components/ui/cn'
import { AddSheet, useAddPickers } from '@/features/files/AddControls'
import { FilesHosts } from '@/features/files/hosts'
import { usePlayerActive } from '@/features/music/store'
import { useViewer } from '@/features/viewer/store'
import { Banners } from './Banners'
import { useSection } from './nav'
import { Rail } from './Rail'
import { TabBar } from './TabBar'

// The viewers and the music player are separate chunks, loaded when a file is opened or a track is played.
const ViewerHost = lazy(() => import('@/features/viewer/ViewerHost'))
const MusicDock = lazy(() => import('@/features/music/MusicDock'))

/**
 * The phone's Add sheet for every screen except the files screen (which draws its own, for the folder you are in):
 * the dock's Add button then adds to the top level.
 */
function AddHost() {
  const section = useSection()
  const pickers = useAddPickers('')
  if (section === 'files') return null
  return (
    <>
      {pickers.inputs}
      <AddSheet folderId="" title="Add files" openPickers={pickers.open} />
    </>
  )
}

/**
 * The frame around every signed-in screen (docs/mockup/obsidian Main, M-Files): the glass rail on computers, the
 * floating dock on phones, notices on top. The page ground (two soft lights) is on <html>. Screens render into
 * `children` and own their own scrolling inside the content column; on a phone it leaves `var(--dock-clear)` free
 * at the bottom (more while the music mini player is up) and the top safe area free.
 */
export function Shell({ children }: { children: ReactNode }) {
  const me = useMe()
  const playerOn = usePlayerActive()
  const viewerOpen = useViewer((s) => s.index >= 0)
  if (me.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="t-body-lg">{messageFor(me.error)}</p>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    )
  }
  if (!me.data) {
    return (
      <div className="flex h-full items-center justify-center text-text-muted" role="status" aria-label="Loading">
        <Spinner className="size-8" />
      </div>
    )
  }
  return (
    <div className="flex h-full">
      <Rail me={me.data} />
      <div
        id="content"
        className={cn(
          'relative flex min-w-0 flex-1 flex-col overflow-y-auto pt-[env(safe-area-inset-top)]',
          playerOn ? 'pb-[calc(var(--dock-clear)+4.5rem)] md:pb-[var(--player-clear)]' : 'pb-[var(--dock-clear)] md:pb-0',
        )}
      >
        <Banners me={me.data} />
        {/* A screen that fills the area (Page fill) needs this box to have a definite height, so it may shrink (min-h-0) and its
            panels scroll inside. Any other screen makes the box as tall as it is, so #content scrolls and keeps its bottom padding. */}
        <div className="flex min-w-0 flex-1 flex-col has-[[data-page-fill]]:min-h-0">{children}</div>
      </div>
      <TabBar />
      <AddHost />
      <FilesHosts />
      <Suspense fallback={null}>
        {viewerOpen ? <ViewerHost /> : null}
        {playerOn ? <MusicDock /> : null}
      </Suspense>
    </div>
  )
}
