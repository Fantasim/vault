// Lock screen and headphone controls (Media Session API, built into browsers).

export interface SessionTrack {
  title: string
  artist?: string
  album?: string
  cover?: string
}

export interface SessionActions {
  play(): void
  pause(): void
  next(): void
  prev(): void
  seek(seconds: number): void
}

function has(): boolean {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator
}

export function setMediaSession(track: SessionTrack, actions: SessionActions): void {
  if (!has()) return
  const ms = navigator.mediaSession
  try {
    ms.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist ?? '',
      album: track.album ?? '',
      artwork: track.cover ? [{ src: track.cover, sizes: '512x512' }] : [],
    })
    ms.setActionHandler('play', () => actions.play())
    ms.setActionHandler('pause', () => actions.pause())
    ms.setActionHandler('nexttrack', () => actions.next())
    ms.setActionHandler('previoustrack', () => actions.prev())
    ms.setActionHandler('seekto', (d) => d.seekTime !== undefined && actions.seek(d.seekTime))
    ms.setActionHandler('seekbackward', (d) => actions.seek(-(d.seekOffset ?? 10)))
    ms.setActionHandler('seekforward', (d) => actions.seek(d.seekOffset ?? 10))
  } catch {
    /* an older browser: no lock screen controls, the page's own controls still work */
  }
}

/** Tells the lock screen whether music is playing, so its play/pause button and clock stay right. */
export function setPlaybackState(playing: boolean): void {
  if (!has()) return
  try {
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  } catch {
    /* ignore */
  }
}

export function clearMediaSession(): void {
  if (!has()) return
  try {
    navigator.mediaSession.metadata = null
    navigator.mediaSession.playbackState = 'none'
    for (const a of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto', 'seekbackward', 'seekforward'] as const) {
      navigator.mediaSession.setActionHandler(a, null)
    }
  } catch {
    /* ignore */
  }
}
