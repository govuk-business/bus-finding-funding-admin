/** A code that has been asked for and not yet used. Only a fingerprint of the code is kept */
export interface Challenge {
  email: string
  code: string
  expiresAt: number
  wrongTries: number
  returnUrl: string
}

/**
 * The codes that have been asked for, by session. They are kept here, and not in the session, so that each check and
 * change is made at once, with nothing in between. Two tries sent at the same moment cannot both read the same count
 * of wrong tries, or both use the same code. It holds at most `max`, forgetting the oldest first.
 */
export default class Challenges {
  private readonly bySession = new Map<string, Challenge>()

  constructor(
    private readonly max = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  set(sessionId: string, challenge: Challenge): void {
    this.bySession.delete(sessionId)
    this.bySession.set(sessionId, challenge)
    if (this.bySession.size > this.max) {
      this.bySession.forEach((each, id) => {
        if (each.expiresAt <= this.now()) {
          this.bySession.delete(id)
        }
      })
      const ids = this.bySession.keys()
      while (this.bySession.size > this.max) {
        this.bySession.delete(ids.next().value!)
      }
    }
  }

  get(sessionId: string): Challenge | undefined {
    return this.bySession.get(sessionId)
  }

  delete(sessionId: string): void {
    this.bySession.delete(sessionId)
  }

  get size(): number {
    return this.bySession.size
  }
}
