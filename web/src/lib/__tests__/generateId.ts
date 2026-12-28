import { afterEach, expect, it, vi } from 'vitest'

import generateId from '../generateId'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('should use every value of each part', async () => {
  const parts = new Set<string>()
  let next = 0

  vi.stubGlobal('crypto', {
    getRandomValues: (array: Uint16Array) => array.map(() => next++),
  })

  while (next < 46_656) {
    const id = generateId()

    for (let i = 0; i < id.length; i += 3) {
      parts.add(id.slice(i, i + 3))
    }
  }

  expect(parts.size).toBe(46_656)
})
