import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect } from 'react'
import { usePrefs } from '@/lib/state'
import { runPreAdd, type AddEntry } from '@/features/upload/pre-add'

const dialog = vi.hoisted(() => ({ calls: [] as { auto: boolean }[], result: 'smaller' as 'smaller' | 'cancel' | 'same' }))

vi.mock('./CompressDialog', () => ({
  CompressDialog: ({ entries, auto, onResult }: { entries: AddEntry[]; auto: boolean; onResult: (e: AddEntry[] | null) => void }) => {
    useEffect(() => {
      dialog.calls.push({ auto })
      if (dialog.result === 'cancel') onResult(null)
      else if (dialog.result === 'same') onResult(entries)
      else onResult(entries.map((e) => ({ ...e, smaller: true, source: e.file })))
    }, [])
    return <div data-testid="fake-dialog" />
  },
}))
vi.mock('./video', () => ({ cleanupScratch: vi.fn(), videoEncodingAvailable: async () => true, shrinkVideo: vi.fn() }))

import { makeSmallerStep } from './register'

const file = (name: string) => new File([new Uint8Array(4)], name)
const entry = (name: string): AddEntry => ({ file: file(name), path: [] })

beforeEach(() => {
  dialog.calls = []
  dialog.result = 'smaller'
  usePrefs.setState({ smaller: 'ask' })
  vi.useFakeTimers({ toFake: ['setTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
  document.getElementById('vault-compress-root')?.remove()
})

describe('makeSmallerStep', () => {
  it('lets batches without photos or videos straight through, without a dialog', async () => {
    const entries = [entry('doc.pdf'), entry('shot.png')]
    expect(await makeSmallerStep(entries)).toBe(entries)
    expect(dialog.calls).toEqual([])
  })

  it('does nothing when the setting is "always keep originals"', async () => {
    usePrefs.setState({ smaller: 'keep' })
    const entries = [entry('a.jpg')]
    expect(await makeSmallerStep(entries)).toBe(entries)
    expect(dialog.calls).toEqual([])
  })

  it('asks when the setting is "ask each time"', async () => {
    const out = await makeSmallerStep([entry('a.jpg'), entry('b.mov')])
    expect(dialog.calls).toEqual([{ auto: false }])
    expect(out?.every((e) => e.smaller)).toBe(true)
  })

  it('starts at once when the setting is "always make smaller"', async () => {
    usePrefs.setState({ smaller: 'smaller' })
    await makeSmallerStep([entry('a.heic')])
    expect(dialog.calls).toEqual([{ auto: true }])
  })

  it('returns null when the member closed the question (the batch is cancelled)', async () => {
    dialog.result = 'cancel'
    expect(await makeSmallerStep([entry('a.jpg')])).toBeNull()
  })

  it('takes its own small React root away afterwards', async () => {
    await makeSmallerStep([entry('a.jpg')])
    expect(document.getElementById('vault-compress-root')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(300)
    expect(document.getElementById('vault-compress-root')).toBeNull()
  })

  it('handles two batches one after the other', async () => {
    const order: string[] = []
    const a = makeSmallerStep([entry('a.jpg')]).then(() => order.push('a'))
    const b = makeSmallerStep([entry('b.jpg')]).then(() => order.push('b'))
    await Promise.all([a, b])
    expect(order).toEqual(['a', 'b'])
  })

  it('is registered as a pre-add step when the module is imported', async () => {
    const out = await runPreAdd([entry('a.jpg')])
    expect(out?.[0]?.smaller).toBe(true)
  })
})
