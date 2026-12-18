import { createHmac } from 'node:crypto'

/**
 * Counts how often something has happened in a window of time, for each key, in memory. Keys are kept as fingerprints,
 * so that it holds no email or IP addresses. It holds at most `maxKeys`, forgetting the oldest first, so that a flood
 * of new keys cannot fill the website's memory.
 */
export default class RateLimit {
  private readonly times = new Map<string, number[]>()

  private lastPruned = 0

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  /** Counts one more for the key, and says whether it is still within the limit */
  take(key: string): boolean {
    const id = createHmac('sha256', this.secret).update(key).digest('hex')
    const since = this.now() - this.windowMs
    const recent = (this.times.get(id) ?? []).filter(time => time > since)
    const allowed = recent.length < this.limit
    if (allowed) {
      recent.push(this.now())
    }
    // Deleted first, so that the map keeps the keys in the order they were last used
    this.times.delete(id)
    this.times.set(id, recent)
    this.makeRoom(since)
    return allowed
  }

  get size(): number {
    return this.times.size
  }

  private makeRoom(since: number): void {
    if (this.times.size <= this.maxKeys) {
      return
    }
    // Looking through every key is slow, so it is done at most once a minute
    if (this.now() - this.lastPruned > 60 * 1000) {
      this.lastPruned = this.now()
      this.times.forEach((times, id) => {
        if (times.every(time => time <= since)) {
          this.times.delete(id)
        }
      })
    }
    const keys = this.times.keys()
    while (this.times.size > this.maxKeys) {
      this.times.delete(keys.next().value!)
    }
  }
}
