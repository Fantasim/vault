import { usePlayer } from '@/features/music/store'
import { currentId } from '@/features/music/queue'

/** True while the music mini player is showing: the phone's Add button then sits above it. */
export function useMusicBarOffset(): boolean {
  return usePlayer((s) => Boolean(currentId(s.queue)))
}
