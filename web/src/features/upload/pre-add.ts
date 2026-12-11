// A pre-add step runs after the user picked or dropped files and BEFORE anything is read for locking and sending.
// The "make smaller" feature registers one; the upload engine calls runPreAdd() once per batch.
// A step may replace a file with a smaller one (keeping the original as `source` so the engine sends `src_fp`),
// show UI (a dialog) and wait, or cancel the whole batch by returning null. Long work is handed back as `prepare`, so
// the engine runs it in the panel and the person can go on using the app.
export interface AddEntry {
  file: File // what will be locked and sent
  source?: File // the original, when `file` is a smaller version of it; engine fingerprints it as src_fp
  path: string[] // folder names below the target folder (dropped folders keep their structure)
  taken?: number // date taken (ms), kept in meta when known
  smaller?: boolean
  w?: number
  h?: number
  dur?: number
  /**
   * Made smaller later, in the adding panel, not in front of the screen: the row shows "Making smaller · 40 %" and can
   * be cancelled like any other. Returns the entry to lock and send (the original when it could not be made smaller).
   */
  prepare?: (signal: AbortSignal, onProgress: (fraction: number) => void) => Promise<AddEntry>
  /** What `prepare` works on: videos are made smaller one at a time, photos two at a time */
  prepareKind?: 'photo' | 'video'
}

export type PreAddStep = (entries: AddEntry[]) => Promise<AddEntry[] | null>

const steps: PreAddStep[] = []

export function registerPreAddStep(step: PreAddStep): () => void {
  steps.push(step)
  return () => {
    const i = steps.indexOf(step)
    if (i >= 0) steps.splice(i, 1)
  }
}

/** Returns the entries to add, or null when a step cancelled the batch. */
export async function runPreAdd(entries: AddEntry[]): Promise<AddEntry[] | null> {
  let current: AddEntry[] | null = entries
  for (const step of steps) {
    current = await step(current)
    if (current === null) return null
  }
  return current
}
