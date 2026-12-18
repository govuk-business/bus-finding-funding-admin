import { randomUUID } from 'node:crypto'
import { exampleLists, exampleSchemes } from './exampleData'
import type { FundingData } from './fundingData'
import FundingDataError, { type Problem } from './fundingDataError'
import type { components } from './apiTypes'
import type {
  ChangedScheme,
  ChangeSet,
  ChangeSetResult,
  Lists,
  NewScheme,
  OriginFilters,
  Scheme,
  SchemeFilters,
  SchemeHistory,
  SchemeList,
  SchemeOrigins,
  VersionedScheme,
} from './types'

type Origin = components['schemas']['Origin']
type Outcome = components['schemas']['ChangeSetOutcome']
type Version = components['schemas']['SchemeVersion']

interface Held {
  scheme: Scheme
  version: number
  origin: Origin
  history: Version[]
}

/** The scheme as the API publishes it, without what it holds but does not publish */
function published(scheme: Scheme & { origin?: unknown; sourceType?: unknown; checkedBy?: unknown }): Scheme {
  const { origin, sourceType, checkedBy, ...rest } = scheme
  return structuredClone(rest)
}

/** The properties that differ between two versions of a scheme */
function differences(before: Scheme, after: Scheme): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys]
    .filter(key => JSON.stringify(before[key as keyof Scheme]) !== JSON.stringify(after[key as keyof Scheme]))
    .sort()
}

/** Where a scheme came from, as the API lists it */
const originOf = (held: Held) => ({
  id: held.scheme.id,
  name: held.scheme.name,
  status: held.scheme.status,
  version: held.version,
  origin: held.origin,
})

const isClosed = (scheme: Scheme) => scheme.status === 'closed-cyclical' || scheme.status === 'closed-permanent'

/** A change that closes a scheme is "closed". Any other change, including one to a scheme already closed, is "changed" */
const changeFor = (before: Scheme, after: Scheme): 'changed' | 'closed' =>
  isClosed(after) && !isClosed(before) ? 'closed' : 'changed'

/**
 * A made-up funding data API, held in memory, for the tests and for a laptop with no API running. It behaves like the
 * real one in the ways pages rely on: versions, a scheme that has changed since it was read, a scheme that already
 * exists, and checking a set of changes before saving it. It does not check the content of a scheme, as the real one
 * does. To see a page show the API's problems, make the next call fail with `failNextWith`.
 *
 * Like the API on Heroku, it does not record who made a change.
 */
export default class FakeFundingData implements FundingData {
  private readonly schemes = new Map<string, Held>()

  private nextError: FundingDataError | undefined

  constructor(schemes: Scheme[] = exampleSchemes()) {
    schemes.forEach(scheme => {
      this.hold(published(scheme), { kind: 'workbook', reference: 'one-platform-workbook' }, 'loaded')
    })
  }

  /** Makes the next call fail with this error, as the real API would */
  failNextWith(error: FundingDataError): void {
    this.nextError = error
  }

  async listSchemes(filters: SchemeFilters = {}): Promise<SchemeList> {
    this.failIfAsked()
    const matches = (wanted: readonly string[] | undefined, held: readonly string[] | null | undefined) =>
      !wanted?.length || !held?.length || wanted.some(value => held.includes(value))
    const schemes = [...this.schemes.values()]
      .map(held => held.scheme)
      .filter(scheme => !filters.type?.length || filters.type.includes(scheme.type))
      .filter(scheme => matches(filters.sector, scheme.sectors))
      .filter(scheme => matches(filters.purpose, scheme.purposes))
    return structuredClone({ example: true, count: schemes.length, schemes })
  }

  async getScheme(id: string): Promise<VersionedScheme | undefined> {
    this.failIfAsked()
    const held = this.schemes.get(id)
    return held ? structuredClone({ scheme: held.scheme, version: held.version }) : undefined
  }

  async getSchemeHistory(id: string): Promise<SchemeHistory | undefined> {
    this.failIfAsked()
    const held = this.schemes.get(id)
    return held ? structuredClone({ id, count: held.history.length, versions: [...held.history].reverse() }) : undefined
  }

  async listSchemeOrigins(filters: OriginFilters = {}): Promise<SchemeOrigins> {
    this.failIfAsked()
    const schemes = [...this.schemes.values()]
      .filter(held => !filters.id || held.scheme.id === filters.id)
      .filter(held => !filters.kind || held.origin.kind === filters.kind)
      .filter(held => !filters.reference || held.origin.reference === filters.reference)
      .map(originOf)
    return structuredClone({ count: schemes.length, schemes })
  }

  async getLists(): Promise<Lists> {
    this.failIfAsked()
    return exampleLists()
  }

  async addScheme(scheme: NewScheme): Promise<VersionedScheme> {
    this.failIfAsked()
    if (this.schemes.has(scheme.id)) {
      throw new FundingDataError('exists', 'The funding data API returned 409: POST /v1/schemes')
    }
    const held = this.hold(published(scheme), scheme.origin, 'added')
    return structuredClone({ scheme: held.scheme, version: held.version })
  }

  async changeScheme(id: string, scheme: ChangedScheme, version: number): Promise<Scheme> {
    this.failIfAsked()
    const held = this.schemes.get(id)
    if (!held) {
      throw new FundingDataError('not-found', 'The funding data API returned 404: PUT /v1/schemes/(id)')
    }
    if (held.version !== version) {
      throw new FundingDataError('changed', 'The funding data API returned 412: PUT /v1/schemes/(id)')
    }
    const after = published({ ...scheme, id })
    if (differences(held.scheme, after).length > 0) {
      this.hold(after, held.origin, changeFor(held.scheme, after))
    }
    // Like the API, without the new version: read the scheme again before changing it again
    return structuredClone(this.schemes.get(id)!.scheme)
  }

  async sendChangeSet(changeSet: ChangeSet): Promise<ChangeSetResult> {
    this.failIfAsked()
    const origin = changeSet.origin as Origin
    const saving = changeSet.mode === 'save'
    const fail = (kind: 'problems' | 'changed', status: number, problems: Problem[]) => {
      throw new FundingDataError(kind, `The funding data API returned ${status}: POST /v1/scheme-changes`, problems)
    }

    // As the API does: when saving, the versions first, then the rules
    if (saving) {
      const notFound: Problem[] = []
      const outOfDate: Problem[] = []
      changeSet.changes.forEach(({ scheme, version }, index) => {
        const held = this.schemes.get(scheme.id)
        const where = { schemeId: scheme.id, index }
        if (!held && version != null) {
          notFound.push({ ...where, code: 'not-found', message: 'There is no scheme with this ID' })
        } else if (held && version == null) {
          outOfDate.push({ ...where, code: 'already-exists', message: 'A scheme with this ID has been added' })
        } else if (held && version !== held.version) {
          outOfDate.push({ ...where, code: 'out-of-date', message: 'This scheme has changed since it was checked' })
        }
      })
      if (notFound.length > 0) {
        fail('problems', 400, notFound)
      }
      if (outOfDate.length > 0) {
        fail('changed', 412, outOfDate)
      }
    }
    const otherOrigin: Problem[] = changeSet.changes.flatMap(({ scheme }, index) => {
      const held = this.schemes.get(scheme.id)
      return held && (held.origin.kind !== origin.kind || held.origin.reference !== origin.reference)
        ? [{ schemeId: scheme.id, index, code: 'other-origin', message: 'This scheme came from somewhere else' }]
        : []
    })
    if (otherOrigin.length > 0) {
      fail('problems', 400, otherOrigin)
    }

    const results: Outcome[] = changeSet.changes.map(item => {
      const after = published(item.scheme)
      const held = this.schemes.get(after.id)
      if (!held) {
        return { id: after.id, outcome: 'added', ...(saving ? { newVersion: 1 } : {}) }
      }
      const changed = differences(held.scheme, after)
      if (changed.length === 0) {
        return { id: after.id, outcome: 'unchanged', version: held.version }
      }
      return {
        id: after.id,
        outcome: changeFor(held.scheme, after),
        version: held.version,
        ...(saving ? { newVersion: held.version + 1 } : {}),
        changedProperties: changed,
      }
    })

    const ids = new Set(results.map(result => result.id))
    const notInSet = [...this.schemes.values()]
      .filter(held => held.origin.kind === origin.kind && held.origin.reference === origin.reference)
      .filter(held => !ids.has(held.scheme.id))
      .map(originOf)
    const counts = { added: 0, changed: 0, closed: 0, unchanged: 0 }
    results.forEach(result => {
      counts[result.outcome] += 1
    })

    // A set that changes nothing has no ID, as with the API
    const changesSomething = results.some(result => result.outcome !== 'unchanged')
    const changeSetId = saving && changesSomething ? randomUUID() : undefined
    if (changeSetId) {
      changeSet.changes.forEach((item, index) => {
        const { outcome } = results[index]!
        if (outcome !== 'unchanged') {
          this.hold(published(item.scheme), origin, outcome, changeSetId)
        }
      })
    }
    return structuredClone({ mode: changeSet.mode, saved: saving, changeSetId, counts, results, notInSet })
  }

  private failIfAsked(): void {
    const error = this.nextError
    this.nextError = undefined
    if (error) {
      throw error
    }
  }

  private hold(scheme: Scheme, origin: Origin, change: Version['change'], changeSetId?: string): Held {
    const before = this.schemes.get(scheme.id)
    const version = (before?.version ?? 0) + 1
    const entry: Version = {
      version,
      change,
      changedAt: new Date().toISOString(),
      service: 'funding-admin',
      person: null,
      changeSetId: changeSetId ?? null,
      scheme: scheme as unknown as Version['scheme'],
    }
    const held = { scheme, version, origin: before?.origin ?? origin, history: [...(before?.history ?? []), entry] }
    this.schemes.set(scheme.id, held)
    return held
  }
}
