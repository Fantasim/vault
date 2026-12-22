import { Menu } from '@base-ui/react/menu'
import { FullscreenButton, Gesture, Hotkey, MuteButton, PlayButton, StatusAnnouncer, Time, TimeSlider, VolumePopover, VolumeSlider } from '@videojs/react'
import { usePlayer } from '@videojs/react/video'
import { Check, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { createContext, useContext, type ReactElement, type ReactNode } from 'react'
import { useController } from 'yet-another-react-lightbox'
import { PortalContainer, Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'

// The controls of the video window, built from the Video.js components (play, time, slider, volume, speed, full screen)
// and dressed like the boards (.v-scrub .v-time and the quiet icon buttons of the floating bar). The same keyboard
// shortcuts as the packaged skin, bound to the video's own surface.

/** Where the floating bar wants the controls: the video's slide draws them there (a portal), the bar owns the place. */
export const ControlsSlot = createContext<HTMLElement | null>(null)

const SPEEDS = [0.5, 1, 1.5, 2]

const BTN = 'v-iconbtn v-iconbtn--quiet'

function ControlTip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tip label={label} side="top">
      {children}
    </Tip>
  )
}

function Scrub() {
  return (
    <TimeSlider.Root className="vw-scrub" aria-label="Position">
      <TimeSlider.Track className="vw-scrub-track">
        <TimeSlider.Buffer className="vw-scrub-buffer" />
        <TimeSlider.Fill className="vw-scrub-fill" />
      </TimeSlider.Track>
      <TimeSlider.Thumb className="vw-scrub-thumb" />
    </TimeSlider.Root>
  )
}

function Volume({ compact }: { compact: boolean }) {
  return (
    <VolumePopover.Root openOnHover side="top">
      <VolumePopover.Trigger
        render={
          <MuteButton
            className={cn(BTN, compact && 'v-iconbtn--sm')}
            render={(props, state) => (
              <button {...props}>{state.muted || state.volumeLevel === 'off' ? <VolumeX size={24} strokeWidth={1.75} aria-hidden="true" /> : <Volume2 size={24} strokeWidth={1.75} aria-hidden="true" />}</button>
            )}
          />
        }
      />
      <VolumePopover.Popup className="vw-volume v-float">
        <VolumeSlider.Root orientation="vertical" className="vw-vol" aria-label="Volume">
          <VolumeSlider.Track className="vw-vol-track">
            <VolumeSlider.Fill className="vw-vol-fill" />
          </VolumeSlider.Track>
          <VolumeSlider.Thumb className="vw-vol-thumb" />
        </VolumeSlider.Root>
      </VolumePopover.Popup>
    </VolumePopover.Root>
  )
}

function Speed() {
  const root = useContext(PortalContainer)
  const rate = usePlayer((s) => s.playbackRate)
  const store = usePlayer()
  const shown = Math.round(rate * 100) / 100
  return (
    <Menu.Root>
      <Menu.Trigger className="v-btn v-btn--quiet vw-speed" aria-label="Playback speed">
        {shown}×
      </Menu.Trigger>
      <Menu.Portal container={root}>
        <Menu.Positioner side="top" align="center" sideOffset={12} className="z-[var(--z-overlay)]">
          <Menu.Popup aria-label="Playback speed" className="v-menu v-float min-w-32">
            {SPEEDS.map((r) => (
              <Menu.Item key={r} className="v-menu-item" aria-current={r === shown ? 'true' : undefined} onClick={() => store.setPlaybackRate(r)}>
                {r}×<span className="grow" />
                {r === shown ? <Check size={20} aria-hidden="true" /> : null}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/**
 * Play, time, slider, time, volume, speed, full screen: the video bar of the boards. `compact` (a phone, or full
 * screen) keeps play, the two times, the slider, `extra` (the less data button) and full screen. Music uses it without speed and full screen.
 */
export function VideoControls({ compact = false, speed = true, fullscreen = true, extra }: { compact?: boolean; speed?: boolean; fullscreen?: boolean; extra?: ReactNode }) {
  const size = compact ? 'v-iconbtn--sm' : ''
  return (
    <>
      <ControlTip label="Play or pause">
        <PlayButton
          className={cn(BTN, size)}
          render={(props, state) => (
            <button {...props}>
              {state.paused ? <Play size={24} strokeWidth={1.75} fill="currentColor" aria-hidden="true" /> : <Pause size={24} strokeWidth={1.75} fill="currentColor" aria-hidden="true" />}
            </button>
          )}
        />
      </ControlTip>
      <Time.Value type="current" className="v-time" />
      <Scrub />
      <Time.Value type="duration" className="v-time" />
      {compact ? null : <Volume compact={compact} />}
      {compact || !speed ? null : <Speed />}
      {extra}
      {fullscreen ? (
        <FullscreenButton
          className={cn(BTN, size)}
          render={(props, state) => (
            <button {...props}>{state.fullscreen ? <Minimize size={24} strokeWidth={1.75} aria-hidden="true" /> : <Maximize size={24} strokeWidth={1.75} aria-hidden="true" />}</button>
          )}
        />
      ) : null}
    </>
  )
}

/** The big round play button in the middle of a paused video. */
export function BigPlay() {
  // The button goes away while the video plays: the window keeps the focus (Escape must still close it).
  const { focus } = useController()
  return (
    <PlayButton
      className="vw-bigplay v-playbig v-float"
      render={(props, state) => (
        <button
          {...props}
          hidden={!state.paused}
          onClick={(e) => {
            props.onClick?.(e)
            focus()
          }}
        >
          <Play size={40} strokeWidth={1.75} fill="currentColor" aria-hidden="true" />
        </button>
      )}
    />
  )
}

/** Keys on the music player: the shortcuts of the packaged audio skin. */
export function AudioKeys() {
  return (
    <>
      <Hotkey keys="Space" action="togglePaused" />
      <Hotkey keys="k" action="togglePaused" />
      <Hotkey keys="m" action="toggleMuted" />
      <Hotkey keys="ArrowRight" action="seekStep" />
      <Hotkey keys="ArrowLeft" action="seekStep" />
      <Hotkey keys="l" action="seekStep" />
      <Hotkey keys="j" action="seekStep" />
      <Hotkey keys="ArrowUp" action="volumeStep" />
      <Hotkey keys="ArrowDown" action="volumeStep" />
      <Hotkey keys="0-9" action="seekToPercent" />
      <Hotkey keys="Home" action="seekToPercent" value={0} />
      <Hotkey keys="End" action="seekToPercent" value={100} />
      <StatusAnnouncer className="sr-only" />
    </>
  )
}

/** Keys and taps on the video: the shortcuts of the packaged skin. */
export function VideoKeys() {
  return (
    <>
      <Hotkey keys="Space" action="togglePaused" />
      <Hotkey keys="k" action="togglePaused" />
      <Hotkey keys="m" action="toggleMuted" />
      <Hotkey keys="ArrowRight" action="seekStep" />
      <Hotkey keys="ArrowLeft" action="seekStep" />
      <Hotkey keys="l" action="seekStep" />
      <Hotkey keys="j" action="seekStep" />
      <Hotkey keys="ArrowUp" action="volumeStep" />
      <Hotkey keys="ArrowDown" action="volumeStep" />
      <Hotkey keys="0-9" action="seekToPercent" />
      <Hotkey keys="Home" action="seekToPercent" value={0} />
      <Hotkey keys="End" action="seekToPercent" value={100} />
      <Hotkey keys=">" action="speedUp" />
      <Hotkey keys="<" action="speedDown" />
      <Hotkey keys="f" action="toggleFullscreen" />
      <Hotkey keys="c" action="toggleSubtitles" />
      <Hotkey keys="i" action="togglePictureInPicture" />
      <Gesture type="tap" action="togglePaused" pointer="mouse" region="center" />
      <Gesture type="tap" action="toggleControls" pointer="touch" />
      <Gesture type="doubletap" action="seekStep" region="left" />
      <Gesture type="doubletap" action="toggleFullscreen" region="center" />
      <Gesture type="doubletap" action="seekStep" region="right" />
      <StatusAnnouncer className="sr-only" />
    </>
  )
}

