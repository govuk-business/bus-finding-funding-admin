const MINUTE = 60 * 1000

/** How long a checked workbook is kept for the person to confirm it */
export const KEPT_FOR = 30 * MINUTE

interface Entry<T> {
  value: T
  expires: number
}

/**
 * Holds what was read from each person's last workbook between the check and their confirmation, in memory, one for
 * each session. Each is kept for 30 minutes from the check, and at most `max` are held: when it is full, the oldest is
 * forgotten. Like sessions, everything is lost when the website restarts, and the person checks the workbook again.
 *
 * On AWS, where more than one copy of the website may run, this moves to the same shared store as the sessions.
 */
export default class PendingUploads<T> {
  private readonly entries = new Map<string, Entry<T>>()

  constructor(
    private readonly max = 20,
    private readonly lifetime = KEPT_FOR,
    private readonly now: () => number = Date.now,
  ) {}

  /** Replaces anything held for this session */
  put(sessionId: string, value: T): void {
    this.entries.delete(sessionId)
    this.entries.set(sessionId, { value, expires: this.now() + this.lifetime })
    this.prune()
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.max) break
      this.entries.delete(key)
    }
  }

  get(sessionId: string): T | undefined {
    const entry = this.entries.get(sessionId)
    if (entry && entry.expires <= this.now()) {
      this.entries.delete(sessionId)
      return undefined
    }
    return entry?.value
  }

  get size(): number {
    return this.entries.size
  }

  /** Forgets those that have ended. Called from time to time, so that nothing is held long after it ends */
  prune(): void {
    this.entries.forEach((entry, key) => {
      if (entry.expires <= this.now()) this.entries.delete(key)
    })
  }
}
