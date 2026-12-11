// @vitest-environment node
import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'
import { toBytes } from './random'

describe('toBytes', () => {
  test('copies a view and a buffer, also from another realm (never an empty array by mistake)', () => {
    expect([...toBytes(new Uint8Array([1, 2, 3]))]).toEqual([1, 2, 3])
    expect([...toBytes(new Uint8Array([4, 5]).buffer)]).toEqual([4, 5])
    const foreign = runInNewContext('new Uint8Array([6, 7, 8]).buffer') as ArrayBuffer
    expect(foreign instanceof ArrayBuffer).toBe(false)
    expect([...toBytes(foreign)]).toEqual([6, 7, 8])
  })
})
