import { expect, test } from 'vitest'

test('webcrypto is available', () => {
  expect(globalThis.crypto.subtle).toBeDefined()
})
