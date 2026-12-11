import { parseCsv } from './csv'

// Parses a big CSV off the page's thread (see parseCsvAsync).
self.onmessage = (e: MessageEvent<{ text: string; ext: string }>) => {
  self.postMessage(parseCsv(e.data.text, e.data.ext))
}
