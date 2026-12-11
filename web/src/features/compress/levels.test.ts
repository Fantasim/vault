// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { AddEntry } from '@/features/upload/pre-add'
import {
  MIN_GAIN,
  PHOTO_LEVELS,
  VIDEO_LEVELS,
  classifyFile,
  describeDuration,
  describeSampleRange,
  estimateVideoBytes,
  estimateVideoSeconds,
  extrapolate,
  fitVideo,
  fitWithin,
  isHeicName,
  planBatch,
  sampleStart,
  savedShare,
  smallerPhotoName,
  smallerVideoName,
  worthKeeping,
} from './levels'

const MB = 1e6
const file = (name: string, size: number, type = '') => new File([new Uint8Array(size)], name, { type })
const entry = (name: string, size = 10, extra: Partial<AddEntry> = {}): AddEntry => ({ file: file(name, size), path: [], ...extra })

describe('levels', () => {
  it('has the agreed photo and video levels', () => {
    expect(PHOTO_LEVELS.high).toMatchObject({ maxSide: 3840, quality: 0.85 })
    expect(PHOTO_LEVELS.medium).toMatchObject({ maxSide: 2560, quality: 0.8 })
    expect(PHOTO_LEVELS.small).toMatchObject({ maxSide: 1920, quality: 0.75 })
    expect(VIDEO_LEVELS['1080'].shortSide).toBe(1080)
    expect(VIDEO_LEVELS['720'].shortSide).toBe(720)
    expect(MIN_GAIN).toBe(0.2)
  })
})

describe('fitWithin', () => {
  it('scales the long side down to the limit and keeps the shape', () => {
    expect(fitWithin(4032, 3024, 3840)).toEqual({ w: 3840, h: 2880 })
    expect(fitWithin(3024, 4032, 1920)).toEqual({ w: 1440, h: 1920 })
  })
  it('never scales up', () => {
    expect(fitWithin(1000, 800, 1920)).toEqual({ w: 1000, h: 800 })
    expect(fitWithin(3840, 100, 3840)).toEqual({ w: 3840, h: 100 })
  })
  it('keeps at least one pixel', () => {
    expect(fitWithin(100000, 1, 100)).toEqual({ w: 100, h: 1 })
  })
})

describe('fitVideo', () => {
  it('limits the shorter side, for landscape and upright videos alike', () => {
    expect(fitVideo(3840, 2160, 1080)).toEqual({ w: 1920, h: 1080 })
    expect(fitVideo(2160, 3840, 1080)).toEqual({ w: 1080, h: 1920 })
    expect(fitVideo(3840, 2160, 720)).toEqual({ w: 1280, h: 720 })
  })
  it('never scales up and keeps sizes even', () => {
    expect(fitVideo(1280, 720, 1080)).toEqual({ w: 1280, h: 720 })
    const { w, h } = fitVideo(1919, 1081, 1000)
    expect(w % 2).toBe(0)
    expect(h % 2).toBe(0)
  })
})

describe('the 20 % rule', () => {
  it('keeps a copy only when it saves at least a fifth', () => {
    expect(worthKeeping(100, 80)).toBe(true) // exactly 20 %
    expect(worthKeeping(100, 80.01)).toBe(false)
    expect(worthKeeping(100, 50)).toBe(true)
    expect(worthKeeping(2.1 * MB, 2.3 * MB)).toBe(false) // an iPhone HEIC that grows as JPEG
    expect(worthKeeping(0, 0)).toBe(false)
  })
  it('measures how much was saved', () => {
    expect(savedShare(4.2 * MB, 1.6 * MB)).toBeCloseTo(0.619, 2)
    expect(savedShare(100, 150)).toBe(0)
    expect(savedShare(0, 0)).toBe(0)
  })
})

describe('names', () => {
  it('swaps the ending for the new format', () => {
    expect(smallerPhotoName('IMG_4822.heic')).toBe('IMG_4822.jpg')
    expect(smallerPhotoName('beach day.final.JPEG')).toBe('beach day.final.jpg')
    expect(smallerPhotoName('noext')).toBe('noext.jpg')
    expect(smallerPhotoName('.hidden')).toBe('.hidden.jpg')
    expect(smallerVideoName('Boat trip.mov')).toBe('Boat trip.mp4')
  })
  it('recognises iPhone photos', () => {
    expect(isHeicName('a.HEIC')).toBe(true)
    expect(isHeicName('a.heif')).toBe(true)
    expect(isHeicName('a.jpg')).toBe(false)
  })
})

describe('classifyFile', () => {
  it('knows what can be made smaller', () => {
    for (const n of ['a.jpg', 'a.JPEG', 'a.heic', 'a.heif', 'a.webp']) expect(classifyFile({ name: n, type: '' })).toBe('photo')
    for (const n of ['a.mov', 'a.mp4', 'a.m4v']) expect(classifyFile({ name: n, type: '' })).toBe('video')
  })
  it('leaves screenshots, drawings and everything else alone', () => {
    for (const n of ['a.png', 'a.gif', 'a.svg', 'a.avif', 'a.webm', 'a.mkv', 'a.pdf', 'a.zip']) expect(classifyFile({ name: n, type: '' })).toBe('other')
  })
  it('falls back to the type when there is no extension', () => {
    expect(classifyFile({ name: 'image', type: 'image/jpeg' })).toBe('photo')
    expect(classifyFile({ name: 'clip', type: 'video/quicktime' })).toBe('video')
    expect(classifyFile({ name: 'x', type: 'image/png' })).toBe('other')
  })
})

describe('planBatch', () => {
  it('splits a batch and adds the sizes', () => {
    const plan = planBatch([entry('a.jpg', 100), entry('b.mov', 1000), entry('c.pdf', 5), entry('d.heic', 50)])
    expect(plan.photos.map((e) => e.file.name)).toEqual(['a.jpg', 'd.heic'])
    expect(plan.videos.map((e) => e.file.name)).toEqual(['b.mov'])
    expect(plan.photoBytes).toBe(150)
    expect(plan.videoBytes).toBe(1000)
  })
  it('skips entries that already carry a smaller copy', () => {
    const orig = file('x.jpg', 100)
    const plan = planBatch([entry('a.jpg', 10, { source: orig, smaller: true }), entry('b.jpg', 10, { smaller: true }), entry('c.jpg', 10)])
    expect(plan.photos.map((e) => e.file.name)).toEqual(['c.jpg'])
  })
})

describe('estimates', () => {
  it('extrapolates a batch from samples and never promises more than the original', () => {
    expect(extrapolate(96 * MB, 12 * MB, 5 * MB)).toBe(Math.round(96 * MB * (5 / 12)))
    expect(extrapolate(100, 10, 20)).toBe(100)
    expect(extrapolate(100, 0, 0)).toBe(100)
  })
  it('estimates a whole video from the 5-second sample', () => {
    expect(estimateVideoBytes(1_000_000, 5, 348)).toBe(69_600_000)
    expect(estimateVideoBytes(1, 0, 10)).toBe(0)
    expect(estimateVideoSeconds(2, 5, 348)).toBeCloseTo(139.2)
  })
  it('says how long in plain words', () => {
    expect(describeDuration(10)).toBe('under a minute')
    expect(describeDuration(44)).toBe('under a minute')
    expect(describeDuration(60)).toBe('about 1 minute')
    expect(describeDuration(180)).toBe('about 3 minutes')
    expect(describeDuration(3600)).toBe('about 1 hour')
    expect(describeDuration(4800)).toBe('about 1 hour 20 minutes')
    expect(describeDuration(Number.NaN)).toBe('under a minute')
  })
  it('takes the sample from the middle', () => {
    expect(sampleStart(348)).toBeCloseTo(171.5)
    expect(sampleStart(3)).toBe(0)
    expect(describeSampleRange(348)).toBe('2:51 – 2:56')
  })
})
