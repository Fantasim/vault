// Chrome and Firefox cannot show HEIC (iPhone photos); Safari can. Converted only when needed, for display only: the
// download always gives the original .heic. The decoder is large, so it is imported on demand (the "csp" build works
// without `unsafe-eval`, which the page's security policy does not allow).

export const HEIC_EXT = new Set(['heic', 'heif'])

export async function browserCanDecode(blob: Blob): Promise<boolean> {
  try {
    const bmp = await createImageBitmap(blob)
    bmp.close()
    return true
  } catch {
    return false
  }
}

export async function convertHeic(blob: Blob): Promise<Blob> {
  const { heicTo } = await import('heic-to/csp')
  return heicTo({ blob, type: 'image/jpeg', quality: 0.92 })
}

/** Returns the blob to show, and whether it had to be converted. */
export async function displayable(blob: Blob, ext: string): Promise<{ blob: Blob; converted: boolean }> {
  if (!HEIC_EXT.has(ext) || (await browserCanDecode(blob))) return { blob, converted: false }
  return { blob: await convertHeic(blob), converted: true }
}
