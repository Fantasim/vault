// Renders Vault's app icons (the Obsidian mark: a gold gradient square with a dark padlock, docs/mockup/obsidian) to PNG files.
// Node built-ins only: signed-distance shapes, 3x3 supersampling, hand-written PNG (zlib). Run: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Tokens gold-fill-a, gold-fill-b (top to bottom of the mark, 160 degrees) and on-gold (the lock), dark theme.
const GOLD_A = [0xf3, 0xe2, 0xbf]
const GOLD_B = [0xb9, 0x9a, 0x66]
const INK = [0x14, 0x11, 0x0a]
const ANGLE = (160 * Math.PI) / 180

const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// Padlock in the 24-unit space of the logo (lucide "lock"): body rect 5..19 x 11..20 (radius 2), shackle arc, stroke 2.
function sdRoundRectOutline(px, py, x0, y0, x1, y1, r, half) {
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const hx = (x1 - x0) / 2 - r
  const hy = (y1 - y0) / 2 - r
  const dx = Math.abs(px - cx) - hx
  const dy = Math.abs(py - cy) - hy
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  const inside = Math.min(Math.max(dx, dy), 0)
  return Math.abs(outside + inside - r) - half
}
function distSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)))
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}
function lockInk(ux, uy) {
  const half = 1 // stroke 2
  if (sdRoundRectOutline(ux, uy, 5, 11, 19, 20, 2, half) <= 0) return true
  const left = distSeg(ux, uy, 8, 11, 8, 8) <= half
  const right = distSeg(ux, uy, 16, 11, 16, 8) <= half
  let arc
  if (uy <= 8) arc = Math.abs(Math.hypot(ux - 12, uy - 8) - 4) <= half
  else arc = Math.min(Math.hypot(ux - 8, uy - 8), Math.hypot(ux - 16, uy - 8)) <= half
  return left || right || arc
}

function render(size, { rounded, glyph }) {
  const buf = Buffer.alloc(size * size * 4)
  const g = (size * glyph) / 24 // pixels per unit
  const ox = size / 2 - 12 * g
  const oy = size / 2 - 12.5 * g
  const radius = size * 0.22
  const S = 3
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cover = 0
      let ink = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const px = x + (sx + 0.5) / S
          const py = y + (sy + 0.5) / S
          let inside = true
          if (rounded) {
            const dx = Math.abs(px - size / 2) - (size / 2 - radius)
            const dy = Math.abs(py - size / 2) - (size / 2 - radius)
            inside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) <= radius
          }
          if (inside) {
            cover++
            if (lockInk((px - ox) / g, (py - oy) / g)) ink++
          }
        }
      }
      const i = (y * size + x) * 4
      if (cover === 0) continue
      const t = ink / cover
      const along = 0.5 + ((x + 0.5 - size / 2) * Math.sin(ANGLE) - (y + 0.5 - size / 2) * Math.cos(ANGLE)) / (size * (Math.abs(Math.sin(ANGLE)) + Math.abs(Math.cos(ANGLE))))
      const gold = GOLD_A.map((a, k) => a * (1 - along) + GOLD_B[k] * along)
      buf[i] = Math.round(gold[0] * (1 - t) + INK[0] * t)
      buf[i + 1] = Math.round(gold[1] * (1 - t) + INK[1] * t)
      buf[i + 2] = Math.round(gold[2] * (1 - t) + INK[2] * t)
      buf[i + 3] = Math.round((255 * cover) / (S * S))
    }
  }
  return png(size, size, buf)
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons')
mkdirSync(out, { recursive: true })
const files = {
  'icon-192.png': render(192, { rounded: true, glyph: 0.55 }),
  'icon-512.png': render(512, { rounded: true, glyph: 0.55 }),
  // Maskable: full bleed, glyph inside the central safe zone (80 %): the platform applies its own shape.
  'icon-maskable-512.png': render(512, { rounded: false, glyph: 0.42 }),
  // iOS rounds the corners itself and turns transparency black, so full bleed too.
  'apple-touch-icon.png': render(180, { rounded: false, glyph: 0.5 }),
}
for (const [name, data] of Object.entries(files)) writeFileSync(join(out, name), data)
console.log('wrote', Object.keys(files).join(', '))
