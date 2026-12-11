/** Bytes to text: UTF-8 (BOM removed), or Windows-1252 when the bytes are not valid UTF-8 (old text files). */
export function decodeText(bytes: Uint8Array): string {
  let start = 0
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3
  const body = start ? bytes.subarray(start) : bytes
  if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) return new TextDecoder('utf-16le').decode(body.subarray(2))
  if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) return new TextDecoder('utf-16be').decode(body.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    return new TextDecoder('windows-1252').decode(body)
  }
}

/** Number of lines as an editor counts them (an empty file has one). */
export function lineCount(text: string): number {
  if (text === '') return 1
  let n = 1
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++
  if (text.endsWith('\n')) n--
  return Math.max(1, n)
}
