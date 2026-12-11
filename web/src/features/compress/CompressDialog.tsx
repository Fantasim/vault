import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Film, Image as ImageIcon, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Banner, Button, Checkbox, Help, IconButton, ProgressBar, Segmented, Spinner } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { usePrefs } from '@/lib/state'
import type { AddEntry } from '@/features/upload/pre-add'
import { PhotoCompare, VideoCompare } from './compare'
import {
  DEFAULT_PHOTO_LEVEL,
  DEFAULT_VIDEO_LEVEL,
  PHOTO_LEVELS,
  VIDEO_LEVELS,
  describeSampleRange,
  planBatch,
  type Choice,
  type PhotoLevel,
  type VideoLevel,
} from './levels'
import { progressKey, useMakeSmaller } from './progress'
import { applyChoice, announce } from './run'
import { usePhotoPreview, usePhotoRows, usePhotoTotals, useVideoPreview } from './usePreviews'
import { videoEncodingAvailable } from './video'
import { realScale, type Zoom } from './zoom'

export const AUTO_CHOICE: Choice = { photo: DEFAULT_PHOTO_LEVEL, video: DEFAULT_VIDEO_LEVEL, remember: false }

export interface CompressDialogProps {
  entries: AddEntry[]
  /** Skip the question and start at once with High and 1080p (the "Always make smaller" setting) */
  auto?: boolean
  /** Name of the folder the files are going into, for the summary line */
  target?: string
  /** The entries to add (smaller where it worked), or null when the member closed the question */
  onResult: (entries: AddEntry[] | null) => void
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * "Make smaller" is a large window over the page (the whole screen on a phone): the comparison takes most of it, the
 * files above it (only when there are several) and the choices, always visible, below. Closing it cancels the batch.
 */
function Frame({
  title,
  subtitle,
  headerExtra,
  onClose,
  children,
  footer,
}: {
  title: string
  subtitle: ReactNode
  headerExtra?: ReactNode
  /** No close button while working */
  onClose?: () => void
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <BaseDialog.Root open onOpenChange={(o) => (!o ? onClose?.() : undefined)} disablePointerDismissal>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="vault-backdrop fixed inset-0 z-50" />
        <BaseDialog.Viewport className="fixed inset-0 z-50">
          <BaseDialog.Popup
            className={cn(
              'vault-popup absolute inset-0 m-auto flex flex-col overflow-hidden border-border-strong bg-raise shadow-float outline-none',
              'sm:h-[min(60rem,calc(100dvh-2rem))] sm:w-[min(80rem,calc(100vw-2rem))] sm:rounded-dialog sm:border',
            )}
          >
            <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:px-6">
              <div className="flex min-w-0 flex-1 flex-col">
                <BaseDialog.Title className="text-[1.375rem] leading-snug font-bold">{title}</BaseDialog.Title>
                <BaseDialog.Description className="truncate text-small text-text-2">{subtitle}</BaseDialog.Description>
              </div>
              {headerExtra ? <div className="max-sm:order-last max-sm:w-full max-sm:[&>*]:flex max-sm:[&>*]:w-full max-sm:[&_[role=radio]]:flex-1">{headerExtra}</div> : null}
              {onClose ? (
                <BaseDialog.Close render={<IconButton aria-label="Close" className="-mr-2" />}>
                  <X className="size-5" aria-hidden="true" />
                </BaseDialog.Close>
              ) : null}
            </header>
            {children}
            <footer className="shrink-0 border-t border-border bg-raise px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-4 sm:pb-5">{footer}</footer>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export function CompressDialog({ entries, auto, target, onResult }: CompressDialogProps) {
  const plan = useMemo(() => planBatch(entries), [entries])
  const photos = plan.photos.map((e) => e.file)
  const videos = plan.videos.map((e) => e.file)
  const [phase, setPhase] = useState<'choose' | 'working'>(auto ? 'working' : 'choose')
  const [choice, setChoice] = useState<Choice>({ photo: DEFAULT_PHOTO_LEVEL, video: DEFAULT_VIDEO_LEVEL, remember: false })
  const [tab, setTab] = useState<'photos' | 'videos'>(photos.length > 0 ? 'photos' : 'videos')
  const [selPhoto, setSelPhoto] = useState(0)
  const [selVideo, setSelVideo] = useState(0)
  const [zoom, setZoom] = useState<Zoom>(() => realScale())
  const [encoding, setEncoding] = useState<boolean | null>(null)
  const ctl = useRef<AbortController | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (videos.length === 0) return
    void videoEncodingAvailable().then(setEncoding)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videos.length])

  const run = async (c: Choice) => {
    if (started.current) return
    started.current = true
    setPhase('working')
    ctl.current = new AbortController()
    announce(entries, c)
    try {
      onResult(await applyChoice(entries, c, ctl.current.signal))
    } catch {
      // Stopped, or something unexpected: nothing is lost, the originals are added as they are.
      onResult(entries)
    } finally {
      useMakeSmaller.getState().clear()
    }
  }

  useEffect(() => {
    if (auto) void run(AUTO_CHOICE)
    return () => ctl.current?.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const keepOriginals = () => {
    if (choice.remember) usePrefs.getState().setSmaller('keep')
    onResult(entries)
  }
  const makeSmaller = () => {
    if (choice.remember) usePrefs.getState().setSmaller('smaller')
    void run(choice)
  }

  const totals = usePhotoTotals(photos)
  const rows = usePhotoRows(photos.slice(0, 6), choice.photo)
  const previewLevel = choice.photo === 'original' ? 'high' : choice.photo
  const photoPreview = usePhotoPreview(phase === 'choose' && tab === 'photos' ? photos[selPhoto] : undefined, previewLevel)
  const videoLevel = choice.video === 'original' ? '1080' : choice.video
  const videoPreview = useVideoPreview(
    phase === 'choose' && tab === 'videos' ? videos[selVideo] : undefined,
    videoLevel,
    encoding === true,
  )

  const photoAfter = choice.photo === 'original' ? plan.photoBytes : (totals?.[choice.photo] ?? plan.photoBytes)
  // What share of its size a video keeps at `level`, from the sample of the selected video (other levels scaled by bitrate).
  const videoRatio = (level: Exclude<VideoLevel, 'original'>): number | undefined => {
    if (videoPreview.state !== 'ready') return undefined
    const sel = videos[selVideo]
    if (!sel || sel.size === 0) return undefined
    const scale = VIDEO_LEVELS[level].bitrate / VIDEO_LEVELS[videoLevel].bitrate
    return Math.min(1, (videoPreview.value.bytes * scale) / sel.size)
  }
  const videoAfter = choice.video === 'original' ? plan.videoBytes : Math.round(plan.videoBytes * (videoRatio(choice.video) ?? 1))
  const before = plan.photoBytes + plan.videoBytes
  const after = photoAfter + videoAfter
  const saved = Math.max(0, before - after)

  const summary = [
    photos.length ? plural(photos.length, 'photo', 'photos') : '',
    videos.length ? plural(videos.length, 'video', 'videos') : '',
  ]
    .filter(Boolean)
    .join(' · ')

  if (phase === 'working') return <WorkingView entries={entries} choice={auto ? AUTO_CHOICE : choice} onStop={() => ctl.current?.abort()} />

  const photosShown = tab === 'photos' && photos.length > 0

  return (
    <Frame
      title="Make smaller"
      subtitle={`${summary} · ${formatBytes(before)}${target ? ` · going to ${target}` : ''}`}
      onClose={() => onResult(null)}
      headerExtra={
        photos.length > 0 && videos.length > 0 ? (
          <Segmented
            aria-label="What to look at"
            value={tab}
            onValueChange={setTab}
            options={[
              { value: 'photos', label: `Photos ${photos.length}` },
              { value: 'videos', label: `Videos ${videos.length}` },
            ]}
          />
        ) : null
      }
      footer={
        <div className="flex flex-col gap-3">
          {photosShown ? (
            <LevelCards
              heading={`Size for all ${photos.length === 1 ? 'photos' : `${photos.length} photos`}`}
              help={
                <Help label="About smaller photos" side="top">
                  <p>Smaller photos keep their date. Location and camera details are removed.</p>
                  <p>Your originals stay on this device; only the smaller copies are added.</p>
                  <p>A photo that would not get at least 20 % smaller is added as it is.</p>
                </Help>
              }
              aria-label="Photo size"
              value={choice.photo}
              onValueChange={(photo) => setChoice((c) => ({ ...c, photo }))}
              columns="sm:grid-cols-4"
              options={(['original', 'high', 'medium', 'small'] as PhotoLevel[]).map((l) => {
                const sum = l === 'original' ? plan.photoBytes : totals?.[l]
                return {
                  value: l,
                  label: l === 'original' ? 'Original' : l === 'high' ? 'High (recommended)' : PHOTO_LEVELS[l].label,
                  aside: sum === undefined ? '…' : l === 'original' ? formatBytes(sum) : `${formatBytes(plan.photoBytes)} → ${formatBytes(sum)}`,
                }
              })}
            />
          ) : null}
          {tab === 'videos' && videos.length > 0 && encoding !== false ? (
            <LevelCards
              heading="Size for this video"
              help={
                <Help label="About smaller videos" side="top">
                  <p>Sound and date are kept. Saved as MP4, which plays everywhere.</p>
                  <p>Your originals stay on this device; only the smaller copies are added.</p>
                </Help>
              }
              aria-label="Video size"
              value={choice.video}
              onValueChange={(video) => setChoice((c) => ({ ...c, video }))}
              columns="sm:grid-cols-3"
              options={(
                [
                  { value: 'original', label: 'Original', aside: videos[selVideo] ? formatBytes(videos[selVideo]!.size) : '' },
                  { value: '1080', label: '1080p (recommended)', aside: videoEstimate(videos[selVideo], videoRatio('1080')) },
                  { value: '720', label: '720p', aside: videoEstimate(videos[selVideo], videoRatio('720')) },
                ] as { value: VideoLevel; label: string; aside: string }[]
              )}
            />
          ) : null}
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="flex items-center justify-between gap-x-4 sm:justify-start">
              <span className="flex items-center">
                <Checkbox checked={choice.remember} onCheckedChange={(remember) => setChoice((c) => ({ ...c, remember }))}>
                  Remember my choice
                </Checkbox>
                <Help label="About remembering" side="top">
                  <p>Next time Vault will not ask. Keeping originals or making smaller then happens at once. You can change it in Settings.</p>
                </Help>
              </span>
              <p className="text-[0.9375rem] font-semibold tabular-nums" aria-live="polite">
                {saved > 0 ? (
                  <>
                    <span className="sm:hidden">Saves {formatBytes(saved)}</span>
                    <span className="max-sm:hidden">Saves about {formatBytes(saved)}</span>
                  </>
                ) : (
                  'Nothing saved with the originals'
                )}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3 [&>*]:px-3 sm:[&>*]:px-5">
              <Button variant="secondary" onClick={keepOriginals} className="max-sm:text-[0.9375rem]">
                Keep originals
              </Button>
              <Button onClick={makeSmaller} className="max-sm:text-[0.9375rem] max-sm:leading-tight max-sm:whitespace-normal">
                Make smaller and add
              </Button>
            </div>
          </div>
        </div>
      }
    >
      {photosShown ? (
        <PhotosStage
          photos={photos}
          rows={rows}
          level={choice.photo}
          selected={selPhoto}
          onSelect={setSelPhoto}
          zoom={zoom}
          onZoom={setZoom}
          preview={photoPreview}
          previewLevel={previewLevel}
        />
      ) : null}
      {tab === 'videos' && videos.length > 0 ? (
        <VideosStage
          videos={videos}
          encoding={encoding}
          selected={selVideo}
          onSelect={setSelVideo}
          preview={videoPreview}
          videoLevel={videoLevel}
        />
      ) : null}
    </Frame>
  )
}

function videoEstimate(file: File | undefined, ratio: number | undefined): string {
  return ratio === undefined || !file ? '…' : `≈ ${formatBytes(Math.round(file.size * ratio))}`
}

// ——— the choices ———

/** Level choices in one row of compact cards (two rows of two on a phone), each with its size for the whole batch. */
function LevelCards<T extends string>({
  heading,
  help,
  value,
  onValueChange,
  options,
  columns,
  'aria-label': ariaLabel,
}: {
  heading: string
  help: ReactNode
  value: T
  onValueChange: (v: T) => void
  options: { value: T; label: string; aside: string }[]
  columns: string
  'aria-label': string
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <h3 className="text-[0.9375rem] font-semibold">{heading}</h3>
        {help}
      </div>
      <RadioGroup
        value={value}
        onValueChange={(v) => onValueChange(v as T)}
        aria-label={ariaLabel}
        className={cn('grid grid-cols-2 gap-2', columns)}
      >
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-12 min-w-0 cursor-pointer items-center gap-2.5 rounded-control border border-border-strong bg-surface px-3 py-1.5 sm:min-h-14 sm:py-2 has-[[data-checked]]:border-mint-line has-[[data-checked]]:bg-mint-deep"
          >
            <Radio.Root
              value={o.value}
              className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-border-strong data-[checked]:border-mint"
            >
              <Radio.Indicator className="size-3 rounded-full bg-mint" />
            </Radio.Root>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[0.9375rem] leading-tight font-semibold sm:truncate">{o.label}</span>
              <span className="truncate text-small leading-tight tabular-nums text-text-2">{o.aside}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}

// ——— the files strip ———

function useThumbs(files: File[], enabled: boolean): (string | undefined)[] {
  const [urls, setUrls] = useState<(string | undefined)[]>([])
  useEffect(() => {
    if (!enabled) return
    const made = files.slice(0, 60).map((f) => URL.createObjectURL(f))
    setUrls(made)
    return () => made.forEach((u) => URL.revokeObjectURL(u))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files.map((f) => `${f.name}:${f.size}`).join('|'), enabled])
  return urls
}

function Strip({
  label,
  files,
  selected,
  onSelect,
  sizeLine,
  video,
}: {
  label: string
  files: File[]
  selected: number
  onSelect: (i: number) => void
  sizeLine: (f: File, i: number) => ReactNode
  video?: boolean
}) {
  const thumbs = useThumbs(files, !video && files.length > 1)
  const list = useRef<HTMLUListElement>(null)
  // Arrow keys move between the files while the strip has focus.
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const next = Math.min(files.length - 1, Math.max(0, selected + (e.key === 'ArrowRight' ? 1 : -1)))
    e.preventDefault()
    onSelect(next)
    list.current?.querySelectorAll('button')[next]?.focus()
  }
  // One file: its name is in the line above the comparison, a strip would only repeat it.
  if (files.length < 2) return null
  return (
    <ul
      ref={list}
      aria-label={label}
      onKeyDown={onKey}
      className="flex shrink-0 gap-2 overflow-x-auto border-b border-border px-4 py-2 sm:px-6"
    >
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="shrink-0">
          <button
            type="button"
            onClick={() => onSelect(i)}
            aria-pressed={i === selected}
            className={cn(
              'flex min-h-14 w-52 items-center gap-2.5 rounded-control border p-1.5 pr-3 text-left',
              i === selected ? 'border-mint-line bg-mint-deep' : 'border-border bg-surface hover:bg-white/5',
            )}
          >
            <span className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-photo-tint text-photo">
              {video ? <Film className="size-5" aria-hidden="true" /> : <ImageIcon className="size-5" aria-hidden="true" />}
              {!video && thumbs[i] ? (
                <img
                  src={thumbs[i]}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 size-full object-cover"
                  onError={(e) => (e.currentTarget.style.display = 'none')}
                />
              ) : null}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[0.9375rem] leading-tight font-semibold">{f.name}</span>
              <span className="truncate text-small leading-tight tabular-nums text-muted">{sizeLine(f, i)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

// ——— photos ———

function PhotosStage({
  photos,
  rows,
  level,
  selected,
  onSelect,
  zoom,
  onZoom,
  preview,
  previewLevel,
}: {
  photos: File[]
  rows: ReturnType<typeof usePhotoRows>
  level: PhotoLevel
  selected: number
  onSelect: (i: number) => void
  zoom: Zoom
  onZoom: (z: Zoom) => void
  preview: ReturnType<typeof usePhotoPreview>
  previewLevel: Exclude<PhotoLevel, 'original'>
}) {
  const sel = photos[selected]
  return (
    <>
      <Strip
        label="Photos"
        files={photos}
        selected={selected}
        onSelect={onSelect}
        sizeLine={(f, i) => {
          const r = rows[i]
          if (level === 'original' || !r) return formatBytes(f.size)
          return (
            <>
              {formatBytes(f.size)} → {formatBytes(r.after)}
              {r.noGain ? (
                <span className="text-amber">
                  {' · '}No real gain<span className="sr-only">, keeping the original</span>
                </span>
              ) : null}
            </>
          )
        }}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 sm:px-6 sm:py-4">
        {photos.length === 1 && sel ? <p className="shrink-0 truncate text-small font-semibold">{sel.name}</p> : null}
        {preview.state === 'loading' ? (
          <div className="flex flex-1 items-center justify-center gap-3 rounded-control border border-border text-text-2" role="status">
            <Spinner /> Preparing the comparison…
          </div>
        ) : preview.state === 'error' ? (
          <div className="flex flex-1 items-center justify-center">
            <Banner tone="warn">This photo can&apos;t be previewed here. It can still be made smaller.</Banner>
          </div>
        ) : (
          <PhotoCompare
            beforeUrl={preview.value.beforeUrl}
            afterUrl={preview.value.afterUrl}
            origW={preview.value.origW}
            origH={preview.value.origH}
            zoom={zoom}
            onZoom={onZoom}
            labelBefore={`Original ${formatBytes(sel?.size ?? 0)} · ${preview.value.origW}×${preview.value.origH}`}
            labelAfter={`${PHOTO_LEVELS[previewLevel].label} ${formatBytes(preview.value.afterBytes)} · ${preview.value.w}×${preview.value.h}`}
          />
        )}
      </div>
    </>
  )
}

// ——— videos ———

function VideosStage({
  videos,
  encoding,
  selected,
  onSelect,
  preview,
  videoLevel,
}: {
  videos: File[]
  encoding: boolean | null
  selected: number
  onSelect: (i: number) => void
  preview: ReturnType<typeof useVideoPreview>
  videoLevel: Exclude<VideoLevel, 'original'>
}) {
  const sel = videos[selected]
  if (encoding === false) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Banner tone="warn">This browser can&apos;t make videos smaller. They will be added as they are. Photos still can be.</Banner>
      </div>
    )
  }
  return (
    <>
      <Strip label="Videos" files={videos} selected={selected} onSelect={onSelect} sizeLine={(f) => formatBytes(f.size)} video />
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 sm:px-6 sm:py-4">
        {encoding === null || preview.state === 'loading' ? (
          <div className="flex flex-1 items-center justify-center gap-3 rounded-control border border-border text-text-2" role="status">
            <Spinner /> Preparing a 5-second sample…
          </div>
        ) : preview.state === 'error' ? (
          <div className="flex flex-1 items-center justify-center">
            <Banner tone="warn">This video can&apos;t be previewed here. It can still be added, and made smaller if the browser can.</Banner>
          </div>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0 text-small">
              <span className="min-w-0 truncate font-semibold">
                {sel?.name} · {formatClock(preview.value.probe.duration)} · {preview.value.probe.w}×{preview.value.probe.h}
              </span>
              <span className="text-muted">
                Sample {describeSampleRange(preview.value.probe.duration)} · {sentence(preview.value.duration)} on this device
              </span>
            </div>
            <VideoCompare
              beforeUrl={preview.value.beforeUrl}
              afterUrl={preview.value.afterUrl}
              labelBefore={`Original · ${formatBytes(sel?.size ?? 0)}`}
              labelAfter={`${VIDEO_LEVELS[videoLevel].label} · ≈ ${formatBytes(preview.value.bytes)}`}
            />
          </>
        )}
      </div>
    </>
  )
}

/** 'about 3 minutes' → 'About 3 minutes', 'under a minute' → 'Under a minute' */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function formatClock(seconds: number): string {
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

// ——— working ———

function WorkingView({ entries, choice, onStop }: { entries: AddEntry[]; choice: Choice; onStop: () => void }) {
  const items = useMakeSmaller((s) => s.items)
  const plan = planBatch(entries)
  const todo = [...(choice.photo === 'original' ? [] : plan.photos), ...(choice.video === 'original' ? [] : plan.videos)]
  const finished = todo.filter((e) => {
    const st = items[progressKey(e.file)]?.stage
    return st === 'done' || st === 'kept'
  }).length
  return (
    <Frame
      title="Making them smaller"
      subtitle={`${finished} of ${todo.length} done. Nothing leaves this device yet.`}
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onStop} className="max-sm:w-full">
            Keep originals instead
          </Button>
        </div>
      }
    >
      <div className="flex min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <ul className="m-auto flex w-full max-w-2xl flex-col gap-5" aria-label="Progress">
          {todo.map((e) => {
            const it = items[progressKey(e.file)]
            const stage = it?.stage ?? 'waiting'
            return (
              <li key={progressKey(e.file)} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                  <span className="min-w-0 truncate">{e.file.name}</span>
                  <span className={cn('shrink-0 text-small tabular-nums', stage === 'kept' ? 'text-amber' : stage === 'done' ? 'text-mint' : 'text-text-2')}>
                    {stage === 'waiting'
                      ? 'Waiting'
                      : stage === 'making'
                        ? `Making smaller · ${it?.pct ?? 0} %`
                        : stage === 'done'
                          ? `${formatBytes(e.file.size)} → ${formatBytes(it?.to ?? e.file.size)}`
                          : (it?.note ?? 'Keeping the original')}
                  </span>
                </div>
                <ProgressBar
                  label={`${e.file.name}: making smaller`}
                  value={stage === 'waiting' ? 0 : it?.pct ?? 0}
                  tone={stage === 'kept' ? 'amber' : 'mint'}
                />
              </li>
            )
          })}
        </ul>
      </div>
    </Frame>
  )
}
