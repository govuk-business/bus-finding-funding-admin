import { currentChangedBy, currentRequestId } from '../../utils/requestContext'
import type { FundingData } from './fundingData'
import FundingDataError, { problemFrom } from './fundingDataError'
import type {
  ChangedScheme,
  ChangeSet,
  ChangeSetResult,
  Lists,
  NewScheme,
  OriginFilters,
  ProblemError,
  Scheme,
  SchemeFilters,
  SchemeHistory,
  SchemeList,
  SchemeOrigins,
  VersionedScheme,
} from './types'

export interface FundingDataApiSettings {
  url: string
  token: string
  /** Send the signed-in person's address with each change. Only when the API records it: see RECORD_WHO_MADE_CHANGES */
  recordWhoMadeChanges: boolean
  readTimeoutMs?: number
  /** Longer, because a set of changes from a workbook can hold up to 1,000 schemes */
  writeTimeoutMs?: number
}

interface Call {
  method: 'GET' | 'POST' | 'PUT'
  path: string
  query?: Record<string, string | readonly string[] | undefined>
  body?: unknown
  version?: number
  /** What a 404 means. Without it, a 404 is unexpected */
  notFound?: 'undefined' | 'error'
}

interface Answer<T> {
  body: T
  version?: number
}

/** The version in an ETag, which is a whole number in double quotes */
function versionIn(etag: string | null): number | undefined {
  const match = /^"(\d+)"$/.exec(etag ?? '')
  return match ? Number(match[1]) : undefined
}

/** The real funding data API, called with the website's token. See FundingData */
export default class FundingDataApi implements FundingData {
  private readonly baseUrl: string

  constructor(
    private readonly settings: FundingDataApiSettings,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.baseUrl = settings.url.replace(/\/+$/, '')
  }

  async listSchemes(filters: SchemeFilters = {}): Promise<SchemeList> {
    return (await this.call<SchemeList>({ method: 'GET', path: '/v1/schemes', query: filters })).body
  }

  async getScheme(id: string): Promise<VersionedScheme | undefined> {
    const answer = await this.call<Scheme | undefined>({
      method: 'GET',
      path: this.schemePath(id),
      notFound: 'undefined',
    })
    return answer.body ? this.versioned(answer as Answer<Scheme>) : undefined
  }

  async getSchemeHistory(id: string): Promise<SchemeHistory | undefined> {
    const path = `${this.schemePath(id)}/history`
    return (await this.call<SchemeHistory | undefined>({ method: 'GET', path, notFound: 'undefined' })).body
  }

  async listSchemeOrigins(filters: OriginFilters = {}): Promise<SchemeOrigins> {
    return (await this.call<SchemeOrigins>({ method: 'GET', path: '/v1/scheme-origins', query: filters })).body
  }

  async getLists(): Promise<Lists> {
    return (await this.call<Lists>({ method: 'GET', path: '/v1/lists' })).body
  }

  async addScheme(scheme: NewScheme): Promise<VersionedScheme> {
    return this.versioned(await this.call<Scheme>({ method: 'POST', path: '/v1/schemes', body: scheme }))
  }

  async changeScheme(id: string, scheme: ChangedScheme, version: number): Promise<Scheme> {
    const call: Call = { method: 'PUT', path: this.schemePath(id), body: scheme, version, notFound: 'error' }
    return (await this.call<Scheme>(call)).body
  }

  async sendChangeSet(changeSet: ChangeSet): Promise<ChangeSetResult> {
    return (await this.call<ChangeSetResult>({ method: 'POST', path: '/v1/scheme-changes', body: changeSet })).body
  }

  private schemePath(id: string): string {
    return `/v1/schemes/${encodeURIComponent(id)}`
  }

  private versioned(answer: Answer<Scheme>): VersionedScheme {
    if (answer.version === undefined) {
      throw new FundingDataError('unexpected', 'The funding data API sent a scheme without its version')
    }
    return { scheme: answer.body, version: answer.version }
  }

  private headers(call: Call): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.settings.token}`,
      Accept: 'application/json',
    }
    const requestId = currentRequestId()
    if (requestId) {
      headers['X-Request-Id'] = requestId
    }
    if (call.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (call.version !== undefined) {
      headers['If-Match'] = `"${call.version}"`
    }
    if (call.method !== 'GET' && this.settings.recordWhoMadeChanges) {
      const changedBy = currentChangedBy()
      if (!changedBy) {
        throw new FundingDataError('unexpected', 'A change was sent without anyone signed in')
      }
      headers['X-Changed-By'] = changedBy
    }
    return headers
  }

  private async call<T>(call: Call): Promise<Answer<T>> {
    // A filter with several values is sent once for each, as in ?sector=a&sector=b
    const query = new URLSearchParams(
      Object.entries(call.query ?? {}).flatMap(([name, value]) => [value ?? []].flat().map(each => [name, each])),
    ).toString()
    // What is called, for messages. Without the query, which can hold what a person typed
    const what = `${call.method} ${call.path.replace(/\/v1\/schemes\/[^/]+/, '/v1/schemes/(id)')}`
    const timeout =
      call.method === 'GET' ? (this.settings.readTimeoutMs ?? 10_000) : (this.settings.writeTimeoutMs ?? 25_000)

    try {
      const res = await this.fetchFn(`${this.baseUrl}${call.path}${query ? `?${query}` : ''}`, {
        method: call.method,
        headers: this.headers(call),
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: AbortSignal.timeout(timeout),
        // The API never redirects. Following one could send the token or a person's address somewhere else
        redirect: 'error',
      })
      if (res.ok) {
        return { body: await FundingDataApi.read<T>(res, what), version: versionIn(res.headers.get('ETag')) }
      }
      if (res.status === 404 && call.notFound === 'undefined') {
        // Not read, but let go of, so that the connection can be used again
        await res.body?.cancel()
        return { body: undefined as T }
      }
      throw await FundingDataApi.errorFor(res, what, call)
    } catch (error) {
      if (error instanceof FundingDataError) {
        throw error
      }
      // The time limit also covers reading the answer, which can fail part way
      const timedOut = (error as { name?: unknown } | null)?.name === 'TimeoutError'
      const reason = timedOut ? 'did not answer in time' : 'could not be reached'
      throw new FundingDataError('unavailable', `The funding data API ${reason}: ${what}`)
    }
  }

  /** The body of an answer, which must be JSON */
  private static async read<T>(res: Response, what: string): Promise<T> {
    const text = await res.text()
    try {
      return JSON.parse(text) as T
    } catch {
      throw new FundingDataError('unexpected', `The funding data API sent an answer that is not JSON: ${what}`)
    }
  }

  private static async errorFor(res: Response, what: string, call: Call): Promise<FundingDataError> {
    const message = `The funding data API returned ${res.status}: ${what}`
    // Only a 400 or a 412 lists problems. Anything else, such as a page from Heroku's router, is not read
    const listsProblems = res.status === 400 || res.status === 412
    const body = listsProblems ? ((await res.json().catch(() => null)) as { errors?: unknown } | null) : null
    if (!listsProblems) {
      await res.body?.cancel()
    }
    const errors: unknown[] = Array.isArray(body?.errors) ? body.errors : []
    const problems = errors
      .filter(
        (e): e is ProblemError => typeof e === 'object' && e !== null && typeof (e as ProblemError).code === 'string',
      )
      .map(problemFrom)
    switch (res.status) {
      case 400:
        return new FundingDataError(problems.length > 0 ? 'problems' : 'unexpected', message, problems)
      case 401:
      case 403:
        return new FundingDataError('refused', message)
      case 404:
        return new FundingDataError(call.notFound === 'error' ? 'not-found' : 'unexpected', message)
      case 409:
        return new FundingDataError('exists', message)
      case 412:
        return new FundingDataError('changed', message, problems)
      default:
        return new FundingDataError(res.status >= 500 ? 'unavailable' : 'unexpected', message)
    }
  }
}
