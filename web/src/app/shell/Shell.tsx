import { lazy, Suspense, type ReactNode } from 'react'
import { useMe } from '@/lib/api'
import { Button, Spinner } from '@/components/ui'
import { messageFor } from '@/lib/api'
import { cn } from '@/components/ui/cn'
import { FilesHosts } from '@/features/files/hosts'
import { usePlayerActive } from '@/features/music/store'
import { useViewer } from '@/features/viewer/store'
import { Banners } from './Banners'
import { Sidebar } from './Sidebar'
import { TabBar } from './TabBar'

// The viewers and the music player are separate chunks, loaded when a file is opened or a track is played.
const ViewerHost = lazy(() => import('@/features/viewer/ViewerHost'))
const MusicDock = lazy(() => import('@/features/music/MusicDock'))

/**
 * The frame around every signed-in screen: sidebar on computers, bottom tabs on phones, notices on top.
 * Screens render into `children` and own their own scrolling inside the content column.
 */
export function Shell({ children }: { children: ReactNode }) {
  const me = useMe()
  const playerOn = usePlayerActive()
  const viewerOpen = useViewer((s) => s.index >= 0)
  if (me.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-lg">{messageFor(me.error)}</p>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    )
  }
  if (!me.data) {
    return (
      <div className="flex h-full items-center justify-center text-mint" role="status" aria-label="Loading">
        <Spinner className="size-8" />
      </div>
    )
  }
  return (
    <div className="flex h-full bg-bg">
      <Sidebar me={me.data} />
      <div
        id="content"
        className={cn('relative flex min-w-0 flex-1 flex-col overflow-y-auto', playerOn ? 'pb-44 md:pb-24' : 'pb-24 md:pb-0')}
      >
        <Banners me={me.data} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      <TabBar />
      <FilesHosts />
      <Suspense fallback={null}>
        {viewerOpen ? <ViewerHost /> : null}
        {playerOn ? <MusicDock /> : null}
      </Suspense>
    </div>
  )
}
