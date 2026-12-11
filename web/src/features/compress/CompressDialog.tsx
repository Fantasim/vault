import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Film, Laptop, Shrink, Smartphone, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Banner, Button, Checkbox, Help, HoverTip, IconButton, Ring, Segmented, Spinner } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { usePrefs } from '@/lib/state'
import { useIsPhone } from '@/lib/viewport'
import type { AddEntry } from '@/features/upload/pre-add'
import { PhotoCompare, VideoCompare } from './compare'
import {
  DEFAULT_PHOTO_LEVEL,
  DEFAULT_VIDEO_LEVEL,
  PHOTO_LEVELS,
  VIDEO_LEVELS,
  describeSampleRange,
  isHeicName,
  planBatch,
  worthKeeping,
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
 * The window of "Make smaller" (docs/mockup/obsidian D-Compress, M-Adding): floating glass, 960 x 640 on a computer, a
 * bottom sheet on a phone. `narrow` is the small one that shows the work in progress. Closing it cancels the batch.
 */
function Shell({ narrow, onClose, children }: { narrow?: boolean; onClose?: () => void; children: ReactNode }) {
  return (
    <BaseDialog.Root open onOpenChange={(o) => (!o ? onClose?.() : undefined)} disablePointerDismissal>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="v-scrim fixed inset-0 z-[var(--z-overlay)]" />
        <BaseDialog.Viewport className="fixed inset-0 z-[var(--z-overlay)] flex items-end justify-center sm:items-center sm:p-4">
          <BaseDialog.Popup
            className={cn(
              'v-dialog v-float max-sm:max-h-[92dvh] sm:gap-5',
              narrow ? 'sm:w-[520px]' : 'sm:h-[min(640px,calc(100dvh-2rem))] sm:w-[960px] sm:max-w-full',
            )}
          >
            <span aria-hidden="true" className="v-grab sm:hidden" />
            {children}
            {onClose ? (
              <BaseDialog.Close render={<IconButton variant="quiet" aria-label="Close" className="v-dialog-close size-10" />}>
                <X className="size-5" aria-hidden="true" />
              </BaseDialog.Close>
            ) : null}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export function CompressDialog({ entries, auto, target, onResult }: CompressDialogProps) {
  const phone = useIsPhone()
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
  const savedText = saved > 0 ? `Saves about ${formatBytes(saved)}` : 'Nothing saved with the originals'

  if (phase === 'working') return <WorkingView entries={entries} choice={auto ? AUTO_CHOICE : choice} onStop={() => ctl.current?.abort()} />

  const photosShown = tab === 'photos' && photos.length > 0
  const videosShown = tab === 'videos' && videos.length > 0
  const photoHelp = (
    <Help label="About smaller photos" side="top">
      <p>Smaller photos keep their date. Location and camera details are removed.</p>
      <p>Your originals stay on this device; only the smaller copies are added.</p>
      <p>A photo that would not get at least 20 % smaller is added as it is.</p>
    </Help>
  )
  const videoHelp = (
    <Help label="About smaller videos" side="top">
      <p>Sound and date are kept. Saved as MP4, which plays everywhere.</p>
      <p>Your originals stay on this device; only the smaller copies are added.</p>
    </Help>
  )
  const help = photosShown ? photoHelp : videoHelp
  const showVideoCards = videosShown && encoding !== false
  const DeviceIcon = phone ? Smartphone : Laptop

  const remember = (
    <span className="flex items-center">
      <Checkbox checked={choice.remember} onCheckedChange={(r) => setChoice((c) => ({ ...c, remember: r }))}>
        Remember my choice
      </Checkbox>
      <Help label="About remembering" side="top">
        <p>Next time Vault will not ask. Keeping originals or making smaller then happens at once. You can change it in Settings.</p>
      </Help>
    </span>
  )

  const fact = (
    <div className="v-fact !text-[16px] sm:!text-[17px]">
      <span aria-hidden="true" className="v-chip v-chip--gold">
        <DeviceIcon className="size-6" />
      </span>
      <span className="min-w-0 flex-1">Originals never leave this device</span>
      {phone ? help : null}
    </div>
  )

  return (
    <Shell onClose={() => onResult(null)}>
      <div className="v-dialog-head flex flex-none flex-wrap items-start gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <BaseDialog.Title className="max-sm:!text-[26px]">Make smaller?</BaseDialog.Title>
          <BaseDialog.Description className="max-sm:!text-[14px]">{`${summary}${target ? ` · going to ${target}` : ''}`}</BaseDialog.Description>
        </div>
        {photos.length > 0 && videos.length > 0 ? (
          <Segmented
            aria-label="What to look at"
            value={tab}
            onValueChange={setTab}
            className="max-sm:w-full max-sm:[&>*]:flex-1 sm:mr-10"
            options={[
              { value: 'photos', label: `Photos ${photos.length}` },
              { value: 'videos', label: `Videos ${videos.length}` },
            ]}
          />
        ) : null}
      </div>

      <div className={cn('flex min-h-0 flex-1 flex-col gap-4 sm:flex-row sm:gap-6', phone && 'v-scroll')}>
        <div className="flex min-w-0 flex-col gap-3.5 sm:flex-1">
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
              phone={phone}
            />
          ) : null}
          {videosShown ? (
            <VideosStage videos={videos} encoding={encoding} selected={selVideo} onSelect={setSelVideo} preview={videoPreview} videoLevel={videoLevel} phone={phone} />
          ) : null}
        </div>

        <div className="flex flex-none flex-col gap-3.5 sm:w-[320px]">
          {photosShown ? (
            <LevelCards
              phone={phone}
              heading={photos.length === 1 ? 'Size for this photo' : `Size for all ${photos.length} photos`}
              help={photoHelp}
              aria-label="Photo size"
              value={choice.photo}
              onValueChange={(photo) => setChoice((c) => ({ ...c, photo }))}
              options={(['original', 'high', 'medium', 'small'] as PhotoLevel[]).map((l) => {
                const sum = l === 'original' ? plan.photoBytes : totals?.[l]
                return {
                  value: l,
                  label: l === 'original' ? 'Original' : PHOTO_LEVELS[l].label,
                  recommended: l === 'high',
                  size: sum === undefined ? '…' : formatBytes(sum),
                  share: sum === undefined || plan.photoBytes === 0 ? 0 : (sum / plan.photoBytes) * 100,
                }
              })}
            />
          ) : null}
          {showVideoCards ? (
            <LevelCards
              phone={phone}
              heading="Size for this video"
              help={videoHelp}
              aria-label="Video size"
              value={choice.video}
              onValueChange={(video) => setChoice((c) => ({ ...c, video }))}
              options={(
                [
                  { value: 'original', label: 'Original', recommended: false, size: videos[selVideo] ? formatBytes(videos[selVideo]!.size) : '', share: 100 },
                  { value: '1080', label: '1080p', recommended: true, ...videoCard(videos[selVideo], videoRatio('1080')) },
                  { value: '720', label: '720p', recommended: false, ...videoCard(videos[selVideo], videoRatio('720')) },
                ] as LevelOption<VideoLevel>[]
              )}
            />
          ) : null}
          {phone ? null : remember}
        </div>

        {phone ? (
          <div className="flex flex-none flex-col gap-3">
            {fact}
            {remember}
          </div>
        ) : null}
      </div>

      <div className="flex flex-none flex-col gap-4 sm:flex-row sm:items-center sm:gap-4">
        {phone ? null : fact}
        <span aria-hidden="true" className="hidden sm:block sm:flex-1" />
        <p className="sr-only" aria-live="polite">
          {savedText}
        </p>
        <div className="flex flex-col-reverse gap-1 sm:flex-row sm:items-center sm:gap-4">
          <Button variant="quiet" onClick={keepOriginals} className="max-sm:w-full">
            Keep originals
          </Button>
          <Button
            onClick={makeSmaller}
            tip={phone ? undefined : savedText}
            tipSide="top"
            icon={<Shrink className="size-5" aria-hidden="true" />}
            className="max-sm:h-control-lg max-sm:w-full"
          >
            Make smaller
          </Button>
        </div>
      </div>
    </Shell>
  )
}

function videoCard(file: File | undefined, ratio: number | undefined): { size: string; share: number } {
  return ratio === undefined || !file ? { size: '…', share: 0 } : { size: `≈ ${formatBytes(Math.round(file.size * ratio))}`, share: ratio * 100 }
}

// ——— the choices ———

interface LevelOption<T extends string> {
  value: T
  label: string
  recommended: boolean
  /** The size of the whole batch at this level, as words */
  size: string
  /** 0 to 100: the size on one scale shared by all the cards, where the original is 100 */
  share: number
}

/**
 * The levels as equal cards (a column of them on a computer, a row of small ones on a phone), each with its size for the
 * whole batch and a bar on ONE scale, so the saving reads at a glance. The chosen one wears the gold ring.
 */
function LevelCards<T extends string>({
  phone,
  heading,
  help,
  value,
  onValueChange,
  options,
  'aria-label': ariaLabel,
}: {
  phone: boolean
  heading: string
  help: ReactNode
  value: T
  onValueChange: (v: T) => void
  options: LevelOption<T>[]
  'aria-label': string
}) {
  return (
    <div className="flex min-h-0 flex-col gap-3.5 sm:flex-1">
      {phone ? null : (
        <div className="flex flex-none items-center gap-1">
          <h3 className="t-label">{heading}</h3>
          {help}
        </div>
      )}
      <RadioGroup
        value={value}
        onValueChange={(v) => onValueChange(v as T)}
        aria-label={ariaLabel}
        className={cn(phone ? 'grid gap-2' : 'flex min-h-0 flex-1 flex-col gap-3.5')}
        style={phone ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}
      >
        {options.map((o) =>
          phone ? (
            <Radio.Root
              key={o.value}
              value={o.value}
              className="v-glass flex cursor-pointer flex-col items-center gap-1 rounded-control px-1 pt-3 pb-2.5 text-text data-[checked]:bg-glass-active data-[checked]:outline-2 data-[checked]:outline-offset-2 data-[checked]:outline-gold"
            >
              <span aria-hidden="true" className="flex h-12 items-end">
                <span className="w-7 rounded-lg bg-text" style={{ height: `${Math.min(100, Math.max(o.share, 6)) * 0.48}px` }} />
              </span>
              <span className="t-small">
                {o.label}
                {o.recommended ? <span className="sr-only"> (recommended)</span> : null}
              </span>
              <span className="text-caption text-text-muted tabular-nums">{o.size}</span>
            </Radio.Root>
          ) : (
            <Radio.Root
              key={o.value}
              value={o.value}
              className="v-glass flex min-h-0 flex-1 cursor-pointer flex-col justify-center gap-3 rounded-tile px-4 py-3.5 text-left text-text data-[checked]:bg-glass-active data-[checked]:outline-2 data-[checked]:outline-offset-2 data-[checked]:outline-gold"
            >
              <span className="flex items-center gap-2.5 text-[17px] leading-tight font-medium">
                <span>{o.label}</span>
                {o.recommended ? <span className="rounded-full bg-track px-2.5 py-0.5 text-caption leading-tight">Recommended</span> : null}
                <span className="grow" />
                <span className="t-heading whitespace-nowrap tabular-nums">{o.size}</span>
              </span>
              <span aria-hidden="true" className="v-progress" style={{ '--p': o.share } as CSSProperties}>
                <span />
              </span>
            </Radio.Root>
          ),
        )}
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

/** The files of the batch as a row of small pictures that fades out at the end: pick one to compare it. A name and its sizes show on hover. */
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
  // One file: its name is on the picture above, a strip would only repeat it.
  if (files.length < 2) return null
  return (
    <ul ref={list} aria-label={label} onKeyDown={onKey} className="v-fade-right flex h-14 flex-none items-center gap-2 overflow-x-auto overflow-y-hidden px-0.5 py-0.5 [scrollbar-width:none]">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="shrink-0">
          <HoverTip
            side="top"
            content={
              <span className="flex flex-col gap-0.5">
                <span>{f.name}</span>
                <span className="text-text-muted tabular-nums">{sizeLine(f, i)}</span>
              </span>
            }
          >
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-pressed={i === selected}
              className="v-thumb relative flex size-[52px] items-center justify-center overflow-hidden bg-track text-text-muted aria-pressed:border-2 aria-pressed:border-text aria-pressed:opacity-100"
            >
              {video ? <Film className="size-6" aria-hidden="true" /> : null}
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
              <span className="sr-only">
                {f.name}: {sizeLine(f, i)}
              </span>
            </button>
          </HoverTip>
        </li>
      ))}
    </ul>
  )
}

/** The room for the picture or the sample: it fills the column on a computer and is a fixed height on a phone. */
function Stage({ phone, auto, children }: { phone: boolean; auto?: boolean; children: ReactNode }) {
  return <div className={cn('flex flex-col', auto ? 'flex-none sm:min-h-0 sm:flex-1' : phone ? 'h-[200px] flex-none' : 'min-h-0 flex-1')}>{children}</div>
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <div className="v-glass t-small flex flex-1 items-center justify-center gap-3 rounded-tile text-text-muted" role="status">
      <Spinner /> {children}
    </div>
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
  phone,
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
  phone: boolean
}) {
  const sel = photos[selected]
  // From the list for the first photos, from the picture itself for the rest.
  const after = rows[selected]?.after ?? (preview.state === 'ready' ? preview.value.afterBytes : undefined)
  const noGain = level !== 'original' && sel !== undefined && after !== undefined && (rows[selected]?.noGain ?? !worthKeeping(sel.size, after))
  return (
    <>
      {sel && level !== 'original' && isHeicName(sel.name) ? <Banner className="flex-none">iPhone photos become JPEG when made smaller</Banner> : null}
      <Stage phone={phone} auto={noGain && preview.state === 'ready'}>
        {preview.state === 'loading' ? (
          <Waiting>Preparing the comparison…</Waiting>
        ) : preview.state === 'error' ? (
          <div className="flex flex-1 items-center justify-center">
            <Banner tone="warn">This photo can&apos;t be previewed here. It can still be made smaller.</Banner>
          </div>
        ) : noGain && sel && after !== undefined ? (
          <NoGain name={sel.name} before={sel.size} after={after} />
        ) : (
          <PhotoCompare
            beforeUrl={preview.value.beforeUrl}
            afterUrl={preview.value.afterUrl}
            origW={preview.value.origW}
            origH={preview.value.origH}
            zoom={zoom}
            onZoom={onZoom}
            name={sel?.name}
            portrait={phone}
            labelBefore={`Original · ${formatBytes(sel?.size ?? 0)}`}
            labelAfter={`${PHOTO_LEVELS[previewLevel].label} · ${formatBytes(preview.value.afterBytes)}`}
          />
        )}
      </Stage>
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
                <span className="text-warn">
                  {' · '}No real gain<span className="sr-only">, keeping the original</span>
                </span>
              ) : null}
            </>
          )
        }}
      />
    </>
  )
}

/** A photo that would not get at least 20 % smaller: both sizes on one scale, and the plain sentence. */
function NoGain({ name, before, after }: { name: string; before: number; after: number }) {
  const top = Math.max(before, after, 1)
  const row = (label: string, bytes: number) => (
    <div className="flex items-center gap-3.5">
      <span className="t-small w-[104px] flex-none text-text-muted">{label}</span>
      <div className="v-progress grow" style={{ '--p': (bytes / top) * 100 } as CSSProperties}>
        <span />
      </div>
      <span className="t-label w-20 flex-none text-right tabular-nums">{formatBytes(bytes)}</span>
    </div>
  )
  return (
    <div className="v-glass v-panel m-auto flex w-full flex-col gap-3 !p-4 sm:gap-[18px] sm:!p-6">
      <div className="flex items-center gap-3.5">
        <span className="v-chip" aria-hidden="true" />
        <span className="t-label min-w-0 truncate">{name}</span>
      </div>
      <div className="flex flex-col gap-3">
        {row('Original', before)}
        {row('Smaller copy', after)}
      </div>
      <Banner>No real gain, keeping the original</Banner>
    </div>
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
  phone,
}: {
  videos: File[]
  encoding: boolean | null
  selected: number
  onSelect: (i: number) => void
  preview: ReturnType<typeof useVideoPreview>
  videoLevel: Exclude<VideoLevel, 'original'>
  phone: boolean
}) {
  const sel = videos[selected]
  if (encoding === false) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Banner tone="warn">This browser can&apos;t make videos smaller. They will be added as they are. Photos still can be.</Banner>
      </div>
    )
  }
  return (
    <>
      {encoding === null || preview.state === 'loading' ? (
        <Stage phone={phone}>
          <Waiting>Preparing a 5-second sample…</Waiting>
        </Stage>
      ) : preview.state === 'error' ? (
        <div className="flex flex-1 items-center justify-center">
          <Banner tone="warn">This video can&apos;t be previewed here. It can still be added, and made smaller if the browser can.</Banner>
        </div>
      ) : (
        <>
          <div className="flex flex-none flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="t-label min-w-0 truncate">{sel?.name}</span>
            <span className="t-small text-text-muted">
              {formatClock(preview.value.probe.duration)} · {preview.value.probe.w}×{preview.value.probe.h} · {formatBytes(sel?.size ?? 0)}
            </span>
            <span className="grow" />
            <HoverTip
              side="top"
              content={`Sample ${describeSampleRange(preview.value.probe.duration)} · ${sentence(preview.value.duration)} on this device`}
            >
              <span tabIndex={0} className="t-small rounded-chip text-text-muted">
                5-second sample from the middle
              </span>
            </HoverTip>
          </div>
          <Stage phone={phone}>
            <VideoCompare
              beforeUrl={preview.value.beforeUrl}
              afterUrl={preview.value.afterUrl}
              labelBefore={`Original · ${formatBytes(sel?.size ?? 0)}`}
              labelAfter={`${VIDEO_LEVELS[videoLevel].label} · ≈ ${formatBytes(preview.value.bytes)}`}
            />
          </Stage>
        </>
      )}
      <Strip label="Videos" files={videos} selected={selected} onSelect={onSelect} sizeLine={(f) => formatBytes(f.size)} video />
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

/** The work in progress (D-CompressStates "Making smaller, in progress"): one ring, the file it is on, and a way to stop. */
function WorkingView({ entries, choice, onStop }: { entries: AddEntry[]; choice: Choice; onStop: () => void }) {
  const items = useMakeSmaller((s) => s.items)
  const plan = planBatch(entries)
  const photos = choice.photo === 'original' ? [] : plan.photos
  const videos = choice.video === 'original' ? [] : plan.videos
  const todo = [...photos, ...videos]
  const stageOf = (e: AddEntry) => items[progressKey(e.file)]?.stage ?? 'waiting'
  const finished = todo.filter((e) => stageOf(e) === 'done' || stageOf(e) === 'kept').length
  const share = todo.reduce((n, e) => {
    const st = stageOf(e)
    return n + (st === 'done' || st === 'kept' ? 100 : st === 'making' ? (items[progressKey(e.file)]?.pct ?? 0) : 0)
  }, 0)
  const overall = todo.length > 0 ? Math.round(share / todo.length) : 0
  const current = todo.find((e) => stageOf(e) === 'making') ?? todo.find((e) => stageOf(e) === 'waiting') ?? todo[todo.length - 1]
  const noun = videos.length === 0 ? 'photos' : photos.length === 0 ? 'videos' : 'files'
  return (
    <Shell narrow>
      <div className="flex items-center gap-6 max-sm:gap-4">
        <Ring
          value={overall}
          size={120}
          label={`Making smaller, ${overall} %`}
          amount={
            <span className="flex flex-col gap-0.5">
              <span>
                {finished} of {todo.length} {noun}
              </span>
              <span className="text-text-muted">Nothing leaves this device yet</span>
            </span>
          }
          className="max-sm:!size-24"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <BaseDialog.Title className="!text-[22px]">Making smaller</BaseDialog.Title>
          {current ? <span className="t-small truncate text-text-muted">{current.file.name}</span> : null}
        </div>
        <IconButton variant="quiet" size="phone" aria-label="Keep originals instead" tipSide="top" onClick={onStop}>
          <X className="size-5" aria-hidden="true" />
        </IconButton>
      </div>
      <p className="sr-only" role="status">
        {finished} of {todo.length} done. Nothing leaves this device yet.
      </p>
    </Shell>
  )
}
