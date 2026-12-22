interface CacheEntry<Value> {
  readonly expiresAtMilliseconds: number
  readonly value: Value
}

export class ReadThroughCache<Key, Value> {
  private readonly entries = new Map<Key, CacheEntry<Value>>()
  private readonly pending = new Map<Key, Promise<Value>>()

  constructor(private readonly maximumEntries: number, private readonly timeToLiveMilliseconds: number) {
    if (!Number.isInteger(maximumEntries) || maximumEntries <= 0) {
      throw new RangeError('缓存容量必须为正整数')
    }
    if (!Number.isFinite(timeToLiveMilliseconds) || timeToLiveMilliseconds <= 0) {
      throw new RangeError('缓存有效期必须大于 0')
    }
  }

  get(key: Key, nowMilliseconds = Date.now()): Value | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    if (entry.expiresAtMilliseconds <= nowMilliseconds) {
      this.entries.delete(key)
      return undefined
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key: Key, value: Value, nowMilliseconds = Date.now()): void {
    this.entries.delete(key)
    this.entries.set(key, {
      value,
      expiresAtMilliseconds: nowMilliseconds + this.timeToLiveMilliseconds,
    })
    while (this.entries.size > this.maximumEntries) {
      const oldestKey = this.entries.keys().next().value as Key | undefined
      if (oldestKey === undefined) break
      this.entries.delete(oldestKey)
    }
  }

  getOrLoad(key: Key, load: () => Promise<Value>, nowMilliseconds = Date.now()): Promise<Value> {
    const cached = this.get(key, nowMilliseconds)
    if (cached !== undefined) return Promise.resolve(cached)
    const existing = this.pending.get(key)
    if (existing !== undefined) return existing
    const promise = Promise.resolve()
      .then(load)
      .then((value) => {
        this.set(key, value)
        return value
      })
      .finally(() => {
        if (this.pending.get(key) === promise) this.pending.delete(key)
      })
    this.pending.set(key, promise)
    return promise
  }

  clear(): void {
    this.entries.clear()
    this.pending.clear()
  }
}
