import { randomUUID } from 'node:crypto'
import { fromText, KEPT_FOR, SAVING_FOR, toText, type Held, type PendingUploads, type WithId } from './pendingUploads'

interface Entry {
  id: string
  /** As text, as Redis holds it, so that a change to what was got does not change what is held */
  text: string
  expires: number
  savingSince?: number
  /** The token of the save that started last */
  save?: string
}

/**
 * In memory, for a laptop and the tests. At most `max` are held: when it is full, the oldest is forgotten. Everything is
 * lost when the website restarts.
 */
export default class MemoryPendingUploads<T extends WithId> implements PendingUploads<T> {
  private readonly entries = new Map<string, Entry>()

  constructor(
    private readonly max = 20,
    private readonly lifetime = KEPT_FOR,
    private readonly now: () => number = Date.now,
  ) {}

  async put(sessionId: string, value: T): Promise<void> {
    this.putNow(sessionId, value)
  }

  async get(sessionId: string): Promise<Held<T> | undefined> {
    const entry = this.live(sessionId)
    return entry && { value: fromText<T>(entry.text), saving: this.isSaving(entry) }
  }

  async startSaving(sessionId: string, id: string): Promise<string | undefined> {
    const entry = this.live(sessionId)
    if (entry?.id !== id || this.isSaving(entry)) return undefined
    entry.savingSince = this.now()
    entry.save = randomUUID()
    entry.expires = Math.max(entry.expires, this.now() + SAVING_FOR)
    return entry.save
  }

  async replace(sessionId: string, id: string, token: string, value: T): Promise<void> {
    const entry = this.live(sessionId)
    if (entry === undefined || (entry.id === id && entry.save === token)) this.putNow(sessionId, value)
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

  private putNow(sessionId: string, value: T): void {
    this.entries.delete(sessionId)
    this.entries.set(sessionId, { id: value.id, text: toText(value), expires: this.now() + this.lifetime })
    this.prune()
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.max) break
      this.entries.delete(key)
    }
  }

  private live(sessionId: string): Entry | undefined {
    const entry = this.entries.get(sessionId)
    if (entry && entry.expires <= this.now()) {
      this.entries.delete(sessionId)
      return undefined
    }
    return entry
  }

  private isSaving(entry: Entry): boolean {
    return entry.savingSince !== undefined && this.now() - entry.savingSince < SAVING_FOR
  }
}
