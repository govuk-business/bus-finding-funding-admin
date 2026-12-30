import { currentRequestId } from '../../utils/requestContext'
import type { Validator } from './validator'
import ValidatorError from './validatorError'
import type { Answers, Check, CheckGroupList, Draft, ProposedChange, ProposedChangeSummary } from './types'

export interface ValidatorApiSettings {
  url: string
  token: string
  timeoutMs?: number
}

interface Call {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  /** What is searched for, and the like. Kept apart from the path, which goes in messages */
  query?: Record<string, string>
  body?: unknown
  /** The staff reference of the person asking for a check, or deciding about a draft */
  requestedBy?: string
  /** A 404 means there is none, and the answer is undefined */
  notFoundIsUndefined?: boolean
}

/** The real funding validator, called with the website's token. See Validator */
export default class ValidatorApi implements Validator {
  private readonly baseUrl: string

  constructor(
    private readonly settings: ValidatorApiSettings,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.baseUrl = settings.url.replace(/\/+$/, '')
  }

  async askForCheck(address: string, requestedBy: string, draftId?: string): Promise<Check> {
    return (await this.call<Check>({ method: 'POST', path: '/v1/checks', body: { address, draftId }, requestedBy }))!
  }

  async listChecksByDraft(search: string, page: number): Promise<CheckGroupList> {
    const query = { ...(search && { search }), page: String(page) }
    return (await this.call<CheckGroupList>({ method: 'GET', path: '/v1/checks/by-draft', query }))!
  }

  async getCheck(id: string): Promise<Check | undefined> {
    return this.call<Check>({ method: 'GET', path: `/v1/checks/${encodeURIComponent(id)}`, notFoundIsUndefined: true })
  }

  async getDraft(id: string): Promise<Draft | undefined> {
    return this.call<Draft>({ method: 'GET', path: `/v1/drafts/${encodeURIComponent(id)}`, notFoundIsUndefined: true })
  }

  async saveAnswers(id: string, version: number, answers: Answers): Promise<void> {
    await this.call({
      method: 'PUT',
      path: `/v1/drafts/${encodeURIComponent(id)}/answers`,
      body: { version, answers },
    })
  }

  async approveDraft(id: string, version: number, schemeId: string, decidedBy: string): Promise<number> {
    const approved = await this.decide<{ version: number }>(id, 'approve', { version, schemeId }, decidedBy)
    return approved!.version
  }

  async draftPublished(id: string, version: number): Promise<void> {
    await this.decide(id, 'published', { version })
  }

  async draftNotPublished(id: string, version: number): Promise<void> {
    await this.decide(id, 'not-published', { version })
  }

  async rejectDraft(id: string, version: number, reason: string, decidedBy: string): Promise<void> {
    await this.decide(id, 'reject', { version, reason }, decidedBy)
  }

  async deleteCheck(id: string): Promise<boolean> {
    return this.delete(`/v1/checks/${encodeURIComponent(id)}`)
  }

  async deleteDraft(id: string): Promise<boolean> {
    return this.delete(`/v1/drafts/${encodeURIComponent(id)}`)
  }

  async listProposedChanges(): Promise<ProposedChangeSummary[]> {
    const call: Call = { method: 'GET', path: '/v1/proposed-changes' }
    return (await this.call<{ changes: ProposedChangeSummary[] }>(call))!.changes
  }

  async getProposedChange(id: string): Promise<ProposedChange | undefined> {
    return this.call<ProposedChange>({
      method: 'GET',
      path: `/v1/proposed-changes/${encodeURIComponent(id)}`,
      notFoundIsUndefined: true,
    })
  }

  async approveProposedChange(id: string, version: number, requestedBy: string): Promise<void> {
    const path = `/v1/proposed-changes/${encodeURIComponent(id)}/approve`
    await this.call({ method: 'POST', path, body: { version }, requestedBy })
  }

  async rejectProposedChange(id: string, version: number, reason: string, requestedBy: string): Promise<void> {
    const path = `/v1/proposed-changes/${encodeURIComponent(id)}/reject`
    await this.call({ method: 'POST', path, body: { version, reason }, requestedBy })
  }

  private async delete(path: string): Promise<boolean> {
    try {
      await this.call({ method: 'DELETE', path })
      return true
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'not-found') return false
      throw error
    }
  }

  private async decide<T>(id: string, decision: string, body: unknown, requestedBy?: string): Promise<T | undefined> {
    return this.call<T>({
      method: 'POST',
      path: `/v1/drafts/${encodeURIComponent(id)}/${decision}`,
      body,
      requestedBy,
    })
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
    if (call.requestedBy !== undefined) {
      headers['X-Requested-By'] = call.requestedBy
    }
    return headers
  }

  private async call<T>(call: Call): Promise<T | undefined> {
    // What is called, for messages. Without an ID
    const what = `${call.method} ${call.path.replace(/(\/v1\/(checks|drafts|proposed-changes))\/(?!by-draft$)[^/]+/, '$1/(id)')}`
    const query = call.query ? `?${new URLSearchParams(call.query)}` : ''
    try {
      const res = await this.fetchFn(`${this.baseUrl}${call.path}${query}`, {
        method: call.method,
        headers: this.headers(call),
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: AbortSignal.timeout(this.settings.timeoutMs ?? 10_000),
        // The validator never redirects. Following one could send the token somewhere else
        redirect: 'error',
      })
      if (res.status === 204) {
        return undefined
      }
      if (res.ok) {
        return await ValidatorApi.read<T>(res, what)
      }
      // A 400 for an ID is one that is not written as an ID is, so there is none
      if ((res.status === 404 || (res.status === 400 && call.method === 'GET')) && call.notFoundIsUndefined) {
        await res.body?.cancel()
        return undefined
      }
      // For a check, a 409 says why the page cannot be added. When deleting, it says why not
      if (res.status === 409 && /^\/v1\/(drafts|proposed-changes)\//.test(call.path) && call.method !== 'DELETE') {
        await res.body?.cancel()
        throw new ValidatorError('changed', `The funding validator returned 409: ${what}`)
      }
      throw await ValidatorApi.errorFor(res, what)
    } catch (error) {
      if (error instanceof ValidatorError) {
        throw error
      }
      const timedOut = (error as { name?: unknown } | null)?.name === 'TimeoutError'
      const reason = timedOut ? 'did not answer in time' : 'could not be reached'
      throw new ValidatorError('unavailable', `The funding validator ${reason}: ${what}`)
    }
  }

  /** The body of an answer, which must be JSON */
  private static async read<T>(res: Response, what: string): Promise<T> {
    const text = await res.text()
    try {
      return JSON.parse(text) as T
    } catch {
      throw new ValidatorError('unexpected', `The funding validator sent an answer that is not JSON: ${what}`)
    }
  }

  private static async errorFor(res: Response, what: string): Promise<ValidatorError> {
    const message = `The funding validator returned ${res.status}: ${what}`
    // Only a 400 or a 409 says why, in the problem format. Anything else, such as a page from Heroku's router, is not read
    const explains = res.status === 400 || res.status === 409
    const body = explains ? ((await res.json().catch(() => null)) as { detail?: unknown } | null) : null
    if (!explains) {
      await res.body?.cancel()
    }
    const detail = typeof body?.detail === 'string' && body.detail.trim() ? body.detail.trim() : undefined
    switch (res.status) {
      case 400:
      case 409:
        return new ValidatorError('not-allowed', message, detail)
      case 401:
      case 403:
        return new ValidatorError('refused', message)
      case 404:
        return new ValidatorError('not-found', message)
      case 429: {
        // Whole seconds. Without the header, or with anything else, the page says to wait an hour
        const sent = res.headers.get('Retry-After')?.trim() ?? ''
        const seconds = /^\d+$/.test(sent) ? Number(sent) : undefined
        return new ValidatorError('too-many', message, undefined, seconds)
      }
      default:
        return new ValidatorError(res.status >= 500 ? 'unavailable' : 'unexpected', message)
    }
  }
}
