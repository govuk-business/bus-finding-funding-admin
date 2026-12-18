import type { SessionData } from 'express-session'
import SessionStore from './sessionStore'

const MINUTE = 60 * 1000

function sessionFor(expiresAt: number, signedIn = false): SessionData {
  return {
    cookie: { expires: new Date(expiresAt), originalMaxAge: null },
    ...(signedIn ? { signedIn: { ref: 'p', email: 'p@example.com', at: 0 } } : {}),
  } as unknown as SessionData
}

const read = (store: SessionStore, sid: string) =>
  new Promise<SessionData | null | undefined>(resolve => {
    store.get(sid, (_err, session) => resolve(session))
  })

describe('the session store', () => {
  it('keeps a session until it ends', async () => {
    let now = 0
    const store = new SessionStore(10, () => now)
    store.set('a', sessionFor(30 * MINUTE))

    expect(await read(store, 'a')).toMatchObject({ cookie: {} })
    now = 30 * MINUTE
    expect(await read(store, 'a')).toBeNull()
    expect(store.size).toBe(0)
  })

  it('keeps a session longer when it is touched', async () => {
    let now = 0
    const store = new SessionStore(10, () => now)
    store.set('a', sessionFor(30 * MINUTE))
    store.touch('a', sessionFor(60 * MINUTE))
    now = 45 * MINUTE

    expect(await read(store, 'a')).not.toBeNull()
  })

  it('forgets the oldest visitors who have not signed in when it is full, before anyone signed in', async () => {
    const store = new SessionStore(3, () => 0)
    store.set('signed-in', sessionFor(MINUTE, true))
    store.set('visitor-1', sessionFor(MINUTE))
    store.set('visitor-2', sessionFor(MINUTE))
    store.set('visitor-3', sessionFor(MINUTE))

    expect(store.size).toBe(3)
    expect(await read(store, 'signed-in')).not.toBeNull()
    expect(await read(store, 'visitor-1')).toBeNull()
    expect(await read(store, 'visitor-3')).not.toBeNull()
  })

  it('stays within its size, even when everyone has signed in', () => {
    const store = new SessionStore(2, () => 0)
    ;['a', 'b', 'c'].forEach(sid => store.set(sid, sessionFor(MINUTE, true)))

    expect(store.size).toBe(2)
  })

  it('forgets sessions that have ended when pruned', () => {
    let now = 0
    const store = new SessionStore(10, () => now)
    store.set('a', sessionFor(MINUTE))
    store.set('b', sessionFor(10 * MINUTE))
    now = 5 * MINUTE
    store.prune()

    expect(store.size).toBe(1)
  })
})
