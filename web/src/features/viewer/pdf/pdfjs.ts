// PDF.js is large: it is only imported when a PDF (or a PDF thumbnail) is needed, and its worker is a separate file.
type Pdfjs = typeof import('pdfjs-dist')

let loading: Promise<Pdfjs> | undefined

export function loadPdfjs(): Promise<Pdfjs> {
  loading ??= (async () => {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    return pdfjs
  })()
  return loading
}
