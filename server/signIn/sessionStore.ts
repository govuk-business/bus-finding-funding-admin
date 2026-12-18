import { Store, type SessionData } from 'express-session'

interface Entry {
  data: string
  expires: number
  signedIn: boolean
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Keeps sessions in memory, like express-session's MemoryStore, but holds at most `max`. When it is full, it forgets
 * sessions that have ended, then the oldest of those that have not signed in, so that visitors who never sign in cannot
 * fill the website's memory. A person who has signed in is only forgotten if every session is signed in.
 */
export default class SessionStore extends Store {
  private readonly sessions = new Map<string, Entry>()

  private lastPruned = -Infinity

  constructor(
    private readonly max = 10_000,
    private readonly now: () => number = Date.now,
  ) {
    super()
  }

  get(sid: string, callback: (err: unknown, session?: SessionData | null) => void): void {
    const entry = this.sessions.get(sid)
    if (entry && entry.expires <= this.now()) {
      this.sessions.delete(sid)
    }
    const live = this.sessions.get(sid)
    setImmediate(() => callback(null, live ? (JSON.parse(live.data) as SessionData) : null))
  }

  set(sid: string, session: SessionData, callback?: (err?: unknown) => void): void {
    this.sessions.delete(sid)
    this.sessions.set(sid, {
      data: JSON.stringify(session),
      expires: SessionStore.expiresAt(session, this.now()),
      signedIn: Boolean(session.signedIn),
    })
    this.makeRoom()
    setImmediate(() => callback?.())
  }

  touch(sid: string, session: SessionData, callback?: () => void): void {
    const entry = this.sessions.get(sid)
    if (entry) {
      entry.expires = SessionStore.expiresAt(session, this.now())
    }
    setImmediate(() => callback?.())
  }

  destroy(sid: string, callback?: (err?: unknown) => void): void {
    this.sessions.delete(sid)
    setImmediate(() => callback?.())
  }

  get size(): number {
    return this.sessions.size
  }

  /** Forgets sessions that have ended. Cheap, because nothing is read back from JSON */
  prune(): void {
    this.sessions.forEach((entry, sid) => {
      if (entry.expires <= this.now()) {
        this.sessions.delete(sid)
      }
    })
  }

  private static expiresAt(session: SessionData, now: number): number {
    const { expires } = session.cookie ?? {}
    return expires ? new Date(expires).getTime() : now + DAY
  }

  private makeRoom(): void {
    if (this.sessions.size <= this.max) {
      return
    }
    // Looking through every session is slow, so when it is full it is done at most once a minute
    if (this.now() - this.lastPruned > 60 * 1000) {
      this.lastPruned = this.now()
      this.prune()
    }
    const forget = (onlyAnonymous: boolean) => {
      for (const [sid, entry] of this.sessions) {
        if (this.sessions.size <= this.max) {
          return
        }
        if (!onlyAnonymous || !entry.signedIn) {
          this.sessions.delete(sid)
        }
      }
    }
    forget(true)
    forget(false)
  }
}
