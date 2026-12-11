import { create } from 'zustand'

// The viewers serve two people: the member (their own files: Download, Share, Move, Delete, Details, the filmstrip)
// and the visitor of a shared link (features/share-visit), who may only look and save. The visitor page sets this once.
export const useViewerMode = create<{ visitor: boolean }>(() => ({ visitor: false }))

export function setVisitorViewer(visitor: boolean): void {
  useViewerMode.setState({ visitor })
}

/** True on the page of a shared link: read-only viewers, and "Save" for "Download". */
export const useVisitor = (): boolean => useViewerMode((s) => s.visitor)

/** The word of the one save action: "Save" for a visitor (no account, plain words), "Download" for the member. */
export const useSaveWord = (): 'Save' | 'Download' => (useVisitor() ? 'Save' : 'Download')
