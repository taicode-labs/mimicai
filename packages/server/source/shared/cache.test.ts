import { describe, expect, it } from 'vitest'

import { ReadThroughCache } from './cache'

describe('ReadThroughCache', () => {
  it('reuses in-flight loads and caches the resolved value', async () => {
    const cache = new ReadThroughCache<string, number>(8, 1_000)
    let loads = 0
    const load = async () => {
      loads += 1
      return 42
    }

    const [first, second] = await Promise.all([
      cache.getOrLoad('key', load, 100),
      cache.getOrLoad('key', load, 100),
    ])

    expect(first).toBe(42)
    expect(second).toBe(42)
    expect(loads).toBe(1)
    expect(cache.get('key', 1_000)).toBe(42)
  })

  it('evicts expired and least recently used entries', () => {
    const cache = new ReadThroughCache<string, number>(2, 100)
    cache.set('first', 1, 0)
    cache.set('second', 2, 0)
    expect(cache.get('first', 50)).toBe(1)
    cache.set('third', 3, 60)

    expect(cache.get('second', 70)).toBeUndefined()
    expect(cache.get('first', 70)).toBe(1)
    expect(cache.get('third', 70)).toBe(3)
    expect(cache.get('first', 200)).toBeUndefined()
  })
})
