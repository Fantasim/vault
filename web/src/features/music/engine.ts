import * as lib from '@/features/viewer/lib'
import type { LibFile } from '@/features/library/types'
import { lightFailed, lessData, playsLight } from '@/features/light/play'
import { usePrefs } from '@/lib/state'
import { probeProblem } from '@/features/viewer/errors'
import { ensureTrackInfo, trackInfoOf, useTrackInfoStore } from './info'
import { setMediaSession, setPlaybackState, clearMediaSession } from './mediaSession'
import { currentId, step } from './queue'
import { resolver, usePlayer, selectCurrentId } from './store'

/** `light`: its light copy is what plays (features/light) */
type Opened = { id: string; url: string; light: boolean; plain?: boolean; forget(): void }

/** Seconds before the end at which the next track's first piece is fetched: a skipped or stopped list then costs nothing. */
export const WARM_BEFORE_END = 30

/**
 * The one audio element behind the player. It lives outside React so music keeps playing while the user moves
 * between folders; the store says what should happen, this makes it so.
 */
export function startPlayerEngine(getFile: (id: string) => LibFile | undefined): () => void {
  const audio = new Audio()
  audio.preload = 'auto'
  let gen = 0
  let current: Opened | null = null
  let next: Opened | null = null
  let warmed = '' // "current>next" already asked for: once per pair, also when it failed
  let failStreak = 0
  let lastToken = usePlayer.getState().loadToken
  let lastSeek = usePlayer.getState().seekTo.n

  resolver.alive = (id) => {
    const f = getFile(id)
    return !!f && !f.deletedAt
  }

  const set = usePlayer.getState()._set

  async function open(file: LibFile): Promise<Opened> {
    const light = playsLight(file)
    const s = await lib.openStream(file, { light })
    return { id: file.id, url: s.url, light, plain: s.plain, forget: s.forget }
  }

  async function warm(o: Opened) {
    try {
      await fetch(o.url, { headers: { Range: 'bytes=0-1048575' } })
    } catch {
      /* preloading is only a head start */
    }
  }

  async function preloadNext() {
    const st = usePlayer.getState()
    const q = step(st.queue, 1, true, resolver.alive)
    const id = q ? currentId(q) : undefined
    if (!id || id === currentId(st.queue)) return
    const cur = selectCurrentId(st)
    if (next?.id === id || warmed === `${cur}>${id}`) return
    const f = getFile(id)
    if (!f) return
    warmed = `${cur}>${id}`
    next?.forget()
    next = null
    try {
      const o = await open(f)
      if (selectCurrentId(usePlayer.getState()) !== cur) {
        o.forget() // the queue moved on while this was opening
        return
      }
      next = o
      void warm(o)
    } catch {
      /* fine */
    }
  }

  /** `at`: where to go on from, when the same track is opened again (its other copy). */
  async function loadCurrent(at = 0) {
    const st = usePlayer.getState()
    const id = selectCurrentId(st)
    const my = ++gen
    warmed = ''
    if (!id) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      current?.forget()
      current = null
      clearMediaSession()
      set({ loading: false, playing: false, position: 0, duration: 0 })
      return
    }
    const file = getFile(id)
    if (!file || file.deletedAt) {
      usePlayer.getState().next(true)
      return
    }
    let opened: Opened | null = null
    if (next?.id === id) {
      opened = next
      next = null
    } else {
      try {
        opened = await open(file)
      } catch {
        if (my === gen) fail(file)
        return
      }
    }
    if (my !== gen) {
      opened.forget()
      return
    }
    if (current && current.id !== opened.id) current.forget()
    current = opened
    audio.src = opened.url
    if (at > 0) audio.addEventListener('loadedmetadata', () => (audio.currentTime = Math.min(at, audio.duration || at)), { once: true })
    audio.volume = usePlayer.getState().volume
    ensureTrackInfo(file, { url: opened.url, size: opened.light && file.light ? file.light.size : file.size })
    set({ loading: false, failed: false })
    if (usePlayer.getState().playing) {
      try {
        await audio.play()
      } catch {
        if (my === gen) set({ playing: false })
      }
    }
    refreshSession(file)
  }

  function fail(file: LibFile) {
    set({ loading: false, playing: false, failed: true })
    // A broken track should not stop a playlist: after a moment move on, but not round and round forever.
    failStreak++
    const q = usePlayer.getState().queue
    if (failStreak < q.items.length) setTimeout(() => usePlayer.getState().failed && usePlayer.getState().next(true), 1200)
    void file
  }

  function refreshSession(file: LibFile) {
    const info = trackInfoOf(file, useTrackInfoStore.getState().byId[file.id])
    setMediaSession(
      { title: info.title, artist: info.artist, album: info.album, cover: info.cover },
      {
        play: () => set({ playing: true }),
        pause: () => set({ playing: false }),
        next: () => usePlayer.getState().next(),
        prev: () => usePlayer.getState().prev(),
        seek: (t) => usePlayer.getState().seek(t),
      },
    )
  }

  /** The same track from its other copy, from where it is. */
  function reopen() {
    const at = audio.currentTime
    next?.forget()
    next = null
    current?.forget()
    current = null
    void loadCurrent(at)
  }

  const onTime = () => {
    set({ position: audio.currentTime, duration: Number.isFinite(audio.duration) ? audio.duration : 0 })
    if (audio.duration - audio.currentTime < WARM_BEFORE_END) void preloadNext()
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && Number.isFinite(audio.duration) && audio.duration > 0) {
      try {
        navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate })
      } catch {
        /* some browsers refuse odd values */
      }
    }
  }
  const onEnded = () => {
    failStreak = 0
    usePlayer.getState().next(true)
  }
  const onPlaying = () => {
    failStreak = 0
    set({ playing: true, loading: false })
    // The flag may already have been true (set by the click, before the track loaded), so the store subscription saw
    // no change: tell the lock screen when sound really starts.
    setPlaybackState(true)
  }
  const onError = () => {
    const id = selectCurrentId(usePlayer.getState())
    const file = id ? getFile(id) : undefined
    if (!file || !current) return
    if (current.plain) {
      // Not sent ready to play (its folder was locked meanwhile): unlock it here.
      lib.plainFailed(file)
      reopen()
      return
    }
    if (current.light) {
      // A light copy that does not play must not cost the song: the original takes over where it stopped.
      lightFailed(file)
      reopen()
      return
    }
    void probeProblem(current.url).then(() => {
      if (current && selectCurrentId(usePlayer.getState()) === file.id) fail(file)
    })
  }
  audio.addEventListener('timeupdate', onTime)
  audio.addEventListener('loadedmetadata', onTime)
  audio.addEventListener('ended', onEnded)
  audio.addEventListener('playing', onPlaying)
  audio.addEventListener('error', onError)

  const unsub = usePlayer.subscribe((s, prev) => {
    if (s.loadToken !== lastToken) {
      lastToken = s.loadToken
      void loadCurrent()
      return
    }
    if (s.playing !== prev.playing) setPlaybackState(s.playing)
    if (s.playing !== prev.playing && current) {
      if (s.playing) void audio.play().catch(() => set({ playing: false }))
      else audio.pause()
    }
    if (s.volume !== prev.volume) audio.volume = s.volume
    if (s.seekTo.n !== lastSeek) {
      lastSeek = s.seekTo.n
      if (Number.isFinite(audio.duration)) audio.currentTime = Math.min(Math.max(0, s.seekTo.to), audio.duration)
      else audio.currentTime = Math.max(0, s.seekTo.to)
    }
  })

  // "Use less data" switched while something is open: go on from the other copy.
  let less = lessData()
  const unsubPrefs = usePrefs.subscribe(() => {
    if (less === lessData()) return
    less = !less
    const file = current ? getFile(current.id) : undefined
    if (current && file && playsLight(file) !== current.light) reopen()
    else {
      next?.forget()
      next = null
      warmed = ''
    }
  })

  // The player starts when the first track is asked for: pick that request up.
  if (usePlayer.getState().loading) void loadCurrent()

  // When a track's tags arrive, the lock screen shows them too.
  const unsubInfo = useTrackInfoStore.subscribe((s, prev) => {
    const id = selectCurrentId(usePlayer.getState())
    if (id && s.byId[id] !== prev.byId[id]) {
      const f = getFile(id)
      if (f) refreshSession(f)
    }
  })

  return () => {
    unsub()
    unsubPrefs()
    unsubInfo()
    audio.removeEventListener('timeupdate', onTime)
    audio.removeEventListener('loadedmetadata', onTime)
    audio.removeEventListener('ended', onEnded)
    audio.removeEventListener('playing', onPlaying)
    audio.removeEventListener('error', onError)
    audio.pause()
    current?.forget()
    next?.forget()
    clearMediaSession()
  }
}
