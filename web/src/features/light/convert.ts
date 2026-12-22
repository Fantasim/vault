// Makes the light copy of one song or video with Mediabunny (WebCodecs). Loaded only when one is made. Where the browser
// has no AAC encoder of its own (Firefox, Chrome on Linux) Mediabunny's official one is loaded.
import type { AttachedImage, Input, MetadataTags } from 'mediabunny'
import { fitVideo } from '@/features/compress/levels'
import { newScratch } from '@/features/compress/video'
import { MAX_SHARE, MUSIC_BITRATE, VIDEO_BITRATE, VIDEO_MAX_FPS, VIDEO_SHORT_SIDE, VIDEO_SOUND_BITRATE } from './rules'

type Mediabunny = typeof import('mediabunny')

/** This browser cannot make a light copy of this file (or it would not be smaller): do not try again here. */
export class CannotMakeLight extends Error {
  constructor(why: string) {
    super(why)
    this.name = 'CannotMakeLight'
  }
}

export interface MadeLight {
  blob: Blob
  /** Frees the disk space it was written to, once it has been sent */
  done(): Promise<void>
}

export interface MakeOptions {
  kind: 'music' | 'video'
  /** Bytes of the original */
  size: number
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
}

/** A video whose light copy may pass this many bytes is written to disk, not kept in memory. */
const DISK_OVER = 64 * 1024 * 1024
const COVER_SIDE = 320

let aac: Promise<void> | null = null
function ensureAac(mb: Mediabunny): Promise<void> {
  aac ??= (async () => {
    if (await mb.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48_000, quality: new mb.Quality({ bitrate: MUSIC_BITRATE }) })) return
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
    registerAacEncoder()
  })()
  aac.catch(() => (aac = null))
  return aac
}

/** The cover at most 320 px wide: a full-size one can weigh more than the song. */
async function smallCover(images: AttachedImage[] | undefined): Promise<AttachedImage[] | undefined> {
  const front = images?.find((i) => i.kind === 'coverFront') ?? images?.[0]
  if (!front) return undefined
  try {
    const bmp = await createImageBitmap(new Blob([front.data as Uint8Array<ArrayBuffer>], { type: front.mimeType }))
    const f = Math.min(1, COVER_SIDE / Math.max(bmp.width, bmp.height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * f)), Math.max(1, Math.round(bmp.height * f)))
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
    return [{ data: new Uint8Array(await jpg.arrayBuffer()), mimeType: 'image/jpeg', kind: 'coverFront' }]
  } catch {
    return undefined
  }
}

const songTags = async (t: MetadataTags): Promise<MetadataTags> => ({
  title: t.title,
  artist: t.artist,
  album: t.album,
  albumArtist: t.albumArtist,
  trackNumber: t.trackNumber,
  date: t.date,
  images: await smallCover(t.images),
  creationTime: null,
})

/** `source`: the file itself while it is being added, or the address of an opened file (features/library openStream). */
export async function makeLight(source: Blob | string, o: MakeOptions): Promise<MadeLight> {
  o.signal?.throwIfAborted()
  const mb: Mediabunny = await import('mediabunny')
  await ensureAac(mb)
  const input: Input = new mb.Input({ formats: mb.ALL_FORMATS, source: typeof source === 'string' ? new mb.UrlSource(source) : new mb.BlobSource(source) })
  let disk: Awaited<ReturnType<typeof newScratch>> = null
  let conversion: Awaited<ReturnType<Mediabunny['Conversion']['init']>> | undefined
  const onAbort = () => void conversion?.cancel()
  o.signal?.addEventListener('abort', onAbort)
  try {
    if (!(await input.canRead())) throw new CannotMakeLight('not a song or video this browser knows')
    const sound = await input.getPrimaryAudioTrack()
    const picture = o.kind === 'video' ? await input.getPrimaryVideoTrack() : null
    if (o.kind === 'music' && !sound) throw new CannotMakeLight('no sound in it')
    if (o.kind === 'video' && !picture) throw new CannotMakeLight('no picture in it')
    const [channels, rate] = sound ? await Promise.all([sound.getNumberOfChannels(), sound.getSampleRate()]) : [0, 0]
    const audio = {
      codec: 'aac' as const,
      quality: new mb.Quality({ bitrate: o.kind === 'music' ? MUSIC_BITRATE : VIDEO_SOUND_BITRATE }),
      ...(channels > 2 ? { numberOfChannels: 2 } : {}),
      ...(rate > 48_000 ? { sampleRate: 48_000 } : {}),
    }
    let video: import('mediabunny').ConversionVideoOptions = { discard: true }
    if (picture) {
      const { w, h } = fitVideo(await picture.getDisplayWidth(), await picture.getDisplayHeight(), VIDEO_SHORT_SIDE)
      const { averagePacketRate } = await picture.computePacketStats(120)
      video = {
        codec: 'avc',
        width: w,
        height: h,
        fit: 'fill',
        quality: new mb.Quality({ bitrate: VIDEO_BITRATE }),
        ...(averagePacketRate > VIDEO_MAX_FPS + 1 ? { frameRate: VIDEO_MAX_FPS } : {}),
      }
    }
    if (o.kind === 'video' && o.size > DISK_OVER) disk = await newScratch()
    const buffer = disk ? null : new mb.BufferTarget()
    const target = buffer ?? new mb.StreamTarget((await disk!.handle.createWritable()) as unknown as WritableStream<import('mediabunny').StreamTargetChunk>, { chunked: true })
    // The table of contents goes first, so playing starts from the first piece.
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: disk ? 'reserve' : 'in-memory' }), target })
    conversion = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      video,
      audio,
      tags: o.kind === 'music' ? songTags : { creationTime: null },
      showWarnings: false,
    })
    // A video without its sound, or sound without its picture, is not a copy.
    if (!conversion.isValid || conversion.utilizedTracks.length !== (sound ? 1 : 0) + (picture ? 1 : 0)) {
      throw new CannotMakeLight('this browser cannot convert it')
    }
    conversion.onProgress = (p) => o.onProgress?.(Math.min(1, Math.max(0, p)))
    o.signal?.throwIfAborted()
    await conversion.execute()
    o.signal?.throwIfAborted()
    const blob: Blob = disk ? await disk.handle.getFile() : new Blob([buffer!.buffer!])
    if (blob.size === 0 || blob.size > o.size * MAX_SHARE) throw new CannotMakeLight('not smaller')
    const kept = disk
    disk = null
    return { blob, done: async () => kept?.remove() }
  } catch (e) {
    o.signal?.throwIfAborted()
    throw e
  } finally {
    await disk?.remove()
    o.signal?.removeEventListener('abort', onAbort)
    input.dispose()
  }
}
