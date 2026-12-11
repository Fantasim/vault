import { useEffect, useState } from 'react'
import type { LibFile } from '@/features/library/types'
import * as lib from './lib'

/** The decrypted thumbnail address of a file (cached by the library), or undefined while loading or when none. */
export function useThumb(file: Pick<LibFile, 'id' | 'thumb'> | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>()
  const id = file?.id
  const has = file?.thumb
  useEffect(() => {
    setUrl(undefined)
    if (!file || !has) return
    let cancelled = false
    void lib.loadThumbUrl(file as LibFile).then(
      (u) => !cancelled && setUrl(u),
      () => undefined,
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, has])
  return url
}
