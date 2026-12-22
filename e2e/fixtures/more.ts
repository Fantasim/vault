// More fixtures for the viewer, gallery, music and compression specs. Generated in code (ffmpeg, Ghostscript and zip
// when they are installed) and cached in fixtures/.cache, so a run does not redo the slow ones.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import type { Fixture } from './make'

const CACHE = join(import.meta.dirname, '.cache')
mkdirSync(CACHE, { recursive: true })

function have(cmd: string): boolean {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    try {
      execFileSync(cmd, ['--version'], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
}
export const hasFfmpeg = have('ffmpeg')
export const hasGs = have('gs')
export const hasZip = (() => {
  try {
    execFileSync('zip', ['-v'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

/** Made under another name, then moved in place: a second worker must never read a file that is still being written. */
export function cachedPath(file: string, make: (out: string) => void): string {
  const out = join(CACHE, file)
  if (!existsSync(out)) {
    const tmp = join(CACHE, `tmp${process.pid}-${file}`)
    make(tmp)
    // another worker may have made it meanwhile, and be adding it right now: a file that changes under it is refused
    if (existsSync(out)) rmSync(tmp)
    else renameSync(tmp, out)
  }
  return out
}

function cached(file: string, make: (out: string) => void): Buffer {
  return readFileSync(cachedPath(file, make))
}

// ------------------------------------------------------------------------------------------------ EXIF

/** Inserts an EXIF APP1 segment (DateTimeOriginal, optionally a GPS position) right after the JPEG's SOI. */
export function withExif(jpeg: Buffer, taken: string, gps?: { lat: number; lon: number }): Buffer {
  const be16 = (n: number) => Buffer.from([(n >> 8) & 255, n & 255])
  const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
  const entry = (tag: number, type: number, count: number, value: Buffer) => Buffer.concat([be16(tag), be16(type), be32(count), value.length === 4 ? value : Buffer.concat([value, Buffer.alloc(4 - value.length)])])
  const dt = Buffer.from(taken + '\0', 'ascii') // "2026:07:14 18:42:00" + NUL = 20 bytes
  const parts: Buffer[] = []
  const hasGps = !!gps
  const ifd0Len = 2 + (hasGps ? 2 : 1) * 12 + 4
  const exifIfdAt = 8 + ifd0Len
  const exifIfdLen = 2 + 12 + 4
  const dtAt = exifIfdAt + exifIfdLen
  const gpsAt = dtAt + 20
  const ifd0 = Buffer.concat([
    be16(hasGps ? 2 : 1),
    entry(0x8769, 4, 1, be32(exifIfdAt)),
    ...(hasGps ? [entry(0x8825, 4, 1, be32(gpsAt))] : []),
    be32(0),
  ])
  const exifIfd = Buffer.concat([be16(1), entry(0x9003, 2, 20, be32(dtAt)), be32(0)])
  parts.push(Buffer.from('MM\0*', 'latin1'), be32(8), ifd0, exifIfd, dt)
  if (gps) {
    const rat = (deg: number) => {
      const d = Math.floor(Math.abs(deg))
      const m = Math.floor((Math.abs(deg) - d) * 60)
      return Buffer.concat([be32(d), be32(1), be32(m), be32(1), be32(0), be32(1)])
    }
    const latAt = gpsAt + 2 + 4 * 12 + 4
    const lonAt = latAt + 24
    parts.push(
      be16(4),
      entry(1, 2, 2, Buffer.from(gps.lat >= 0 ? 'N\0' : 'S\0')),
      entry(2, 5, 3, be32(latAt)),
      entry(3, 2, 2, Buffer.from(gps.lon >= 0 ? 'E\0' : 'W\0')),
      entry(4, 5, 3, be32(lonAt)),
      be32(0),
      rat(gps.lat),
      rat(gps.lon),
    )
  }
  const tiff = Buffer.concat(parts)
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const seg = Buffer.concat([Buffer.from([0xff, 0xe1]), be16(body.length + 2), body])
  return Buffer.concat([jpeg.subarray(0, 2), seg, jpeg.subarray(2)])
}

// ------------------------------------------------------------------------------------------------ images

/** A real JPEG of any size, with texture so it does not compress to nothing. `noise` 0 (smooth) .. 100 (grain). */
export function ffJpeg(name: string, w: number, h: number, opts: { noise?: number; q?: number; seed?: number; taken?: string; gps?: { lat: number; lon: number } } = {}): Fixture {
  if (!hasFfmpeg) throw new Error('ffmpeg is needed for this fixture')
  const { noise = 0, q = 3, seed = 1, taken, gps } = opts
  const file = `img-${w}x${h}-n${noise}-q${q}-s${seed}.jpg`
  let buf = cached(file, (out) => {
    const vf = noise ? `noise=alls=${noise}:allf=t+u:all_seed=${seed}` : 'null'
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=1:duration=1`, '-vf', vf, '-frames:v', '1', '-q:v', String(q), out], { stdio: 'ignore' })
  })
  if (taken) buf = withExif(buf, taken, gps)
  return { name, mimeType: 'image/jpeg', buffer: buf }
}

export function heic(name = 'IMG_0001.heic'): Fixture {
  return { name, mimeType: 'image/heic', buffer: readFileSync(join(import.meta.dirname, 'files', 'sample.heic')) }
}

export const svgWithScript = (name = 'logo.svg'): Fixture => ({
  name,
  mimeType: 'image/svg+xml',
  buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120" onload="window.__pwned=1"><script>window.__pwned=1</script><rect width="200" height="120" fill="#7FE0B2"/><circle cx="100" cy="60" r="40" fill="#06140D"/></svg>',
  ),
})
export const htmlFile = (name = 'page.html'): Fixture => ({
  name,
  mimeType: 'text/html',
  buffer: Buffer.from('<!doctype html><html><body><h1>Hello</h1><script>window.__pwned=1</script><img src=x onerror="window.__pwned=1"></body></html>\n'),
})
export const hostileMarkdown = (name = 'trip.md'): Fixture => ({
  name,
  mimeType: 'text/markdown',
  buffer: Buffer.from(
    [
      '# Trip notes',
      '',
      '- [ ] Passport',
      '- [x] Charger',
      '',
      '<script>window.__pwned=1</script>',
      '<img src=x onerror="window.__pwned=1">',
      '[click me](javascript:window.__pwned=1)',
      '![remote](https://example.invalid/tracker.png)',
      '',
      '```go',
      'fmt.Println("ok")',
      '```',
      '',
    ].join('\n'),
  ),
})

// ------------------------------------------------------------------------------------------------ audio, video

/** A tiny MP3 with ID3v2.3 tags (title, artist, album) so the player can show them. */
export function mp3Tagged(name: string, title: string, artist: string, album: string): Fixture {
  if (hasFfmpeg) {
    // a real, decodable MP3 (30 s of a sine wave: long enough not to end while a test clicks around) with ID3v2.3 tags written by ffmpeg
    const buf = cached(`song30-${Buffer.from(title).toString('hex')}.mp3`, (out) => {
      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', '-c:a', 'libmp3lame', '-b:a', '64k', '-id3v2_version', '3', '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album=${album}`, out],
        { stdio: 'ignore' },
      )
    })
    return { name, mimeType: 'audio/mpeg', buffer: buf }
  }
  const frame = (id: string, text: string) => {
    const data = Buffer.concat([Buffer.from([0]), Buffer.from(text, 'latin1')])
    const hdr = Buffer.alloc(10)
    hdr.write(id, 0, 'latin1')
    hdr.writeUInt32BE(data.length, 4)
    return Buffer.concat([hdr, data])
  }
  const frames = Buffer.concat([frame('TIT2', title), frame('TPE1', artist), frame('TALB', album)])
  const size = frames.length
  const syncsafe = Buffer.from([(size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127])
  const tag = Buffer.concat([Buffer.from('ID3\x03\x00\x00', 'latin1'), syncsafe, frames])
  const mpeg = Buffer.alloc(417)
  mpeg.set([0xff, 0xfb, 0x90, 0x04])
  // ~3 seconds of silent frames so "next track" has time to be observed
  return { name, mimeType: 'audio/mpeg', buffer: Buffer.concat([tag, ...Array.from({ length: 115 }, () => mpeg)]) }
}

/** A WebM (VP8 + Vorbis) that plays in the browsers Playwright ships (no H.264 there). `seconds` x ~0.5 MB. */
export function webm(name = 'trip.webm', seconds = 30): Fixture {
  if (!hasFfmpeg) throw new Error('ffmpeg is needed for this fixture')
  const buf = cached(`video-${seconds}s.webm`, (out) => {
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-vf', 'noise=alls=35:allf=t', '-c:v', 'libvpx', '-b:v', '3M', '-deadline', 'realtime', '-cpu-used', '8', '-g', '48', '-c:a', 'libvorbis', '-shortest', out],
      { stdio: 'ignore' },
    )
  })
  return { name, mimeType: 'video/webm', buffer: buf }
}

/** An H.264 MP4 with a different pixel format and very large frame, used for the "make smaller" video path. */
export function mp4Large(name = 'boat.mp4', seconds = 8): Fixture {
  if (!hasFfmpeg) throw new Error('ffmpeg is needed for this fixture')
  const buf = cached(`mp4-${seconds}s.mp4`, (out) => {
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=24:duration=${seconds}`, '-vf', 'noise=alls=25:allf=t', '-c:v', 'libx264', '-b:v', '12M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
      { stdio: 'ignore' },
    )
  })
  return { name, mimeType: 'video/mp4', buffer: buf }
}

// ------------------------------------------------------------------------------------------------ documents

/** A PDF with `pages` pages, each with a big line "Page N of M" (hand-built, no tools needed). */
export function pdfPages(pages = 3, name = 'report.pdf'): Fixture {
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', '']
  const kids: number[] = []
  const first = 4
  for (let i = 0; i < pages; i++) kids.push(first + i * 2)
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages} >>`
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') // obj 3
  for (let i = 0; i < pages; i++) {
    const stream = `BT /F1 28 Tf 40 120 Td (Page ${i + 1} of ${pages}) Tj ET`
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 240] /Contents ${first + i * 2 + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`)
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  }
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(body, 'latin1') }
}

/** A PDF with its own password (needs Ghostscript to encrypt). */
export function pdfWithPassword(password = 'open-sesame-7', name = 'locked.pdf'): Fixture | null {
  if (!hasGs) return null
  const buf = cached('locked.pdf', (out) => {
    const plain = join(CACHE, 'locked-src.pdf')
    writeFileSync(plain, pdfPages(1).buffer)
    execFileSync('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', `-sUserPassword=${password}`, `-sOwnerPassword=${password}-owner`, '-dEncryptionR=3', '-dKeyLength=128', `-sOutputFile=${out}`, plain], { stdio: 'ignore' })
  })
  return { name, mimeType: 'application/pdf', buffer: buf }
}

/** A real compressed ZIP made by Info-ZIP (folders, deflate), or null without the `zip` command. */
export function zipDeflated(name = 'photos-export.zip', password?: string): Fixture | null {
  if (!hasZip) return null
  const buf = cached(password ? 'secret.zip' : 'export.zip', (out) => {
    const dir = join(CACHE, 'zipsrc')
    mkdirSync(join(dir, '2019', 'summer'), { recursive: true })
    writeFileSync(join(dir, 'readme.txt'), 'Hello from inside the archive.\n'.repeat(20))
    writeFileSync(join(dir, '2019', 'notes.md'), '# Inside\n\nsome notes\n')
    writeFileSync(join(dir, '2019', 'summer', 'data.csv'), 'a,b\n1,2\n3,4\n')
    writeFileSync(join(dir, 'blob.bin'), randomBytes(30_000))
    try {
      execFileSync('rm', ['-f', out])
    } catch {
      /* ignore */
    }
    const args = ['-q', '-r', ...(password ? ['-P', password] : []), out, '.']
    execFileSync('zip', args, { cwd: dir, stdio: 'ignore' })
  })
  return { name, mimeType: 'application/zip', buffer: buf }
}

/** A 51 MB text file written to disk (too large for a buffer payload). Returns its path. */
export function bigTextPath(mb = 51, name = 'server-2026.log'): string {
  const dir = join(CACHE, `big-${mb}`)
  mkdirSync(dir, { recursive: true })
  const out = join(dir, name)
  if (!existsSync(out)) {
    const line = '2026-07-14T18:42:01Z GET /api/orders 200 12ms ' + 'x'.repeat(40) + '\n'
    const n = Math.ceil((mb * 1024 * 1024) / line.length)
    writeFileSync(out, line.repeat(n))
  }
  return out
}

export function csvBig(rows = 100_000, name = 'orders.csv'): Fixture {
  const head = 'id,customer,amount\n'
  const body = Array.from({ length: rows }, (_, i) => `${i + 1},cust-${i + 1},${(i * 13) % 997}.25`).join('\n')
  return { name, mimeType: 'text/csv', buffer: Buffer.from(head + body + '\n') }
}

export function crc(b: Buffer): number {
  return crc32(b)
}
