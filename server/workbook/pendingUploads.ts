const MINUTE = 60 * 1000

/** How long a checked workbook is kept for the person to confirm it */
export const KEPT_FOR = 30 * MINUTE

/**
 * How long a save is waited for before another can start. A save, with the check made again if the published schemes
 * changed, takes about 2 minutes at most, so one that has taken longer ended without finishing, for example because the
 * website stopped. A save that does finish after this cannot undo a later one: see `replace`. The API refuses a change
 * made to a version that has changed since, so even then a scheme cannot be changed twice
 */
export const SAVING_FOR = 5 * MINUTE

/** Anything held must have an ID, new for each check */
export interface WithId {
  id: string
}

/** What is held for a session: the checked workbook, and whether it is being saved */
export interface Held<T> {
  value: T
  saving: boolean
}

/**
 * Holds what was read from each person's last workbook between the check and their confirmation, one for each session.
 * Each is kept for 30 minutes from when it is put. Starting to save one, and putting the result in its place, are each
 * done in one step, so that two requests at once, even to two copies of the website, cannot both save it.
 *
 * Redis holds them when it is set up, so that they survive a restart and every copy of the website sees them: see
 * redisPendingUploads.ts. Without it, on a laptop and in the tests, memory does: see memoryPendingUploads.ts.
 */
export interface PendingUploads<T extends WithId> {
  /** Replaces anything held for this session */
  put(sessionId: string, value: T): Promise<void>

  get(sessionId: string): Promise<Held<T> | undefined>

  /**
   * Marks the upload with this ID as being saved, and keeps it for at least SAVING_FOR, so that it cannot end part way
   * through. Gives a token for this save, or undefined if something else is held, or it is already being saved and
   * started less than SAVING_FOR ago
   */
  startSaving(sessionId: string, id: string): Promise<string | undefined>

  /**
   * Puts `value` in place of the upload with this ID, for another 30 minutes, and ends its saving. Only the save with
   * this token can: nothing changes if another workbook has been checked since, or another save has started. If it
   * ended meanwhile, `value` is put back
   */
  replace(sessionId: string, id: string, token: string, value: T): Promise<void>
}

/**
 * Turns an upload into text to hold, and back. JSON, except that a Map is kept as a Map, because a checked workbook has
 * some. No value in an upload is an object with only a "$map" property, so none is read back as a Map by mistake.
 */
export function toText(value: unknown): string {
  return JSON.stringify(value, (_key, each: unknown) => (each instanceof Map ? { $map: [...each] } : each))
}

export function fromText<T>(text: string): T {
  return JSON.parse(text, (_key, each: unknown) => {
    if (each !== null && typeof each === 'object' && !Array.isArray(each)) {
      const keys = Object.keys(each)
      const entries = (each as { $map?: unknown }).$map
      if (keys.length === 1 && keys[0] === '$map' && Array.isArray(entries))
        return new Map(entries as Array<[unknown, unknown]>)
    }
    return each
  }) as T
}
