import qrcode from 'qrcode-generator'
import { useMemo } from 'react'
import { LogoMark } from '@/components/logo'

/** Modules of quiet (white) border around the code, as the QR standard asks. */
const QUIET = 4
/** The share of the code's width cleared for the gold mark. Level H can lose 30 % of the code; this clears about 5 %. */
const HOLE = 0.22

/**
 * The modules of a QR code for `value` (level H, the highest error correction, so the mark in the middle costs
 * nothing a camera needs), as one SVG path, with a square hole in the centre for the mark. Pure, for tests.
 */
export function buildQr(value: string): { n: number; path: string; hole: { from: number; size: number } } {
  const q = qrcode(0, 'H')
  q.addData(value, 'Byte')
  q.make()
  const n = q.getModuleCount()
  // n is odd (21 + 4k): an odd hole sits exactly in the centre.
  let size = Math.round(n * HOLE)
  if (size % 2 === 0) size += 1
  const from = (n - size) / 2
  const inHole = (i: number) => i >= from && i < from + size
  const cells: string[] = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (inHole(r) && inHole(c)) continue
      if (q.isDark(r, c)) cells.push(`M${c} ${r}h1v1h-1z`)
    }
  }
  return { n, path: cells.join(''), hole: { from, size } }
}

/**
 * The code to scan: black modules on a white tile in both themes (cameras need the contrast), the gold Vault mark in
 * the middle. Lazy-loaded with the "Sign in on another device" dialog, so the generator is not in the main bundle.
 */
export default function DeviceQr({ value, size }: { value: string; size: number }) {
  const qr = useMemo(() => buildQr(value), [value])
  const box = qr.n + 2 * QUIET
  const mark = Math.floor(((qr.hole.size - 2) / box) * size) // one white module around the mark
  return (
    <div
      data-testid="device-qr"
      className="relative flex-none overflow-hidden rounded-tile"
      style={{ width: size, height: size, background: '#fff' }}
    >
      <svg
        role="img"
        aria-label="QR code to sign in on another device"
        viewBox={`${-QUIET} ${-QUIET} ${box} ${box}`}
        width={size}
        height={size}
        shapeRendering="crispEdges"
      >
        <path d={qr.path} fill="#000" />
      </svg>
      <LogoMark size={mark} className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 !shadow-none" />
    </div>
  )
}
