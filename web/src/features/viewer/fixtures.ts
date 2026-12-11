import type { LibFile } from '@/features/library/types'
import { kindForExt } from '@/components/ui/kinds'

/** A file for tests: sensible defaults, anything overridable. The kind follows the extension. */
export function makeFile(over: Partial<LibFile> = {}): LibFile {
  const name = over.name ?? 'IMG_4821.jpg'
  const ext = over.ext ?? (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')
  return {
    id: over.id ?? 'F'.repeat(22),
    folder: '',
    name,
    ext,
    kind: kindForExt(ext),
    type: 'application/octet-stream',
    size: 1000,
    sizeCt: 1028,
    chunks: 1,
    created: Date.UTC(2026, 6, 16),
    thumb: false,
    keyWrap: '',
    ...over,
  }
}

export const MB = 1e6
