// Small valid files made in code, for the upload, viewer and compression specs. Nothing here is a real person's file.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

const CACHE = join(import.meta.dirname, '.cache')
mkdirSync(CACHE, { recursive: true })

export interface Fixture {
  name: string
  mimeType: string
  buffer: Buffer
}

const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}

/** A solid-colour PNG of any size (real, decodable). */
export function png(w = 64, h = 48, rgb: [number, number, number] = [127, 224, 178], name = 'photo.png'): Fixture {
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from(rgb)))])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii')
    return Buffer.concat([u32(data.length), t, data, u32(crc32(Buffer.concat([t, data])))])
  }
  const ihdr = Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])])
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return { name, mimeType: 'image/png', buffer }
}

/** A real JPEG (1x1, grey). */
export function jpeg(name = 'photo.jpg'): Fixture {
  const b64 =
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') }
}

/** A short silent MP3 (MPEG-1 Layer III, 128 kbit/s, 44.1 kHz): ~1 second of valid frames. */
export function mp3(name = 'song.mp3'): Fixture {
  const frame = Buffer.alloc(417)
  frame.set([0xff, 0xfb, 0x90, 0x04])
  return { name, mimeType: 'audio/mpeg', buffer: Buffer.concat(Array.from({ length: 40 }, () => frame)) }
}

/** A tiny playable MP4 (H.264, 2 s) made with ffmpeg when it is installed; otherwise null (specs skip). */
export function mp4(name = 'clip.mp4'): Fixture | null {
  const out = join(CACHE, 'clip.mp4')
  if (!existsSync(out)) {
    try {
      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', out],
        { stdio: 'ignore' },
      )
    } catch {
      return null
    }
  }
  return { name, mimeType: 'video/mp4', buffer: readFileSync(out) }
}

/** A one-page PDF with the text "Hello Vault". */
export function pdf(name = 'doc.pdf'): Fixture {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '', // stream, filled below
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const stream = 'BT /F1 24 Tf 40 100 Td (Hello Vault) Tj ET'
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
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

/** A ZIP (stored, no compression) with the given entries. */
export function zip(entries: Record<string, string> = { 'a.txt': 'hello', 'dir/b.txt': 'world' }, name = 'archive.zip'): Fixture {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [path, text] of Object.entries(entries)) {
    const data = Buffer.from(text)
    const nm = Buffer.from(path)
    const crc = crc32(data)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(nm.length, 26)
    const local = Buffer.concat([lh, nm, data])
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nm.length, 28)
    ch.writeUInt32LE(offset, 42)
    centrals.push(Buffer.concat([ch, nm]))
    locals.push(local)
    offset += local.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(centrals.length, 8)
  end.writeUInt16LE(centrals.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return { name, mimeType: 'application/zip', buffer: Buffer.concat([...locals, cd, end]) }
}

export const csv = (rows = 200, name = 'budget.csv'): Fixture => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from('date,item,amount\n' + Array.from({ length: rows }, (_, i) => `2026-07-${(i % 28) + 1},item ${i},${(i * 7) % 100}.50`).join('\n') + '\n'),
})
export const json = (name = 'route.json'): Fixture => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ stops: ['Nice', 'Lyon'], km: 464, nested: { a: [1, 2, 3] } }, null, 2)) })
export const markdown = (name = 'packing.md'): Fixture => ({ name, mimeType: 'text/markdown', buffer: Buffer.from('# Packing list\n\n- [ ] Passport\n- [x] Charger\n\n<script>alert(1)</script>\n![x](https://example.com/p.png)\n') })
export const text = (name = 'notes.txt'): Fixture => ({ name, mimeType: 'text/plain', buffer: Buffer.from('plain notes\nsecond line\n') })
export const code = (name = 'main.go'): Fixture => ({ name, mimeType: 'text/plain', buffer: Buffer.from('package main\n\nfunc main() {\n\tprintln("hi")\n}\n') })
export const unknown = (name = 'tax.docx'): Fixture => ({ name, mimeType: 'application/octet-stream', buffer: randomBytes(2048) })

/** Random bytes of any size (12 MiB = three 4 MiB chunks). Deterministic per seed so a run can be repeated. */
export function randomFile(bytes = 12 * 1024 * 1024, name = 'big.bin', seed = 'vault'): Fixture {
  const out = Buffer.alloc(bytes)
  let h = createHash('sha256').update(seed).digest()
  for (let off = 0; off < bytes; off += 32) {
    out.set(h.subarray(0, Math.min(32, bytes - off)), off)
    h = createHash('sha256').update(h).digest()
  }
  return { name, mimeType: 'application/octet-stream', buffer: out }
}

/** Same bytes under two names: the second must be refused as "Already in…". */
export function duplicatePair(): [Fixture, Fixture] {
  const a = png(80, 60, [10, 20, 30], 'original.png')
  return [a, { ...a, name: 'copy of original.png' }]
}

export function writeTo(dir: string, f: Fixture): string {
  mkdirSync(dir, { recursive: true })
  const p = join(dir, f.name)
  writeFileSync(p, f.buffer)
  return p
}
