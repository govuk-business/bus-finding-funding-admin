import { setChangedBy, withRequestId } from '../../utils/requestContext'
import { exampleSchemes } from './exampleData'
import FundingDataApi from './fundingDataApi'
import FundingDataError from './fundingDataError'
import type { ChangeSet } from './types'

const token = 'test-token-not-real'
const scheme = exampleSchemes()[0]!

interface Sent {
  url: string
  method: string
  headers: Record<string, string>
  body?: unknown
}

/** A stand-in for the API, which answers every call with the status, body and headers given */
function apiAnswering(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  const sent: Sent[] = []
  const fetchFn = jest.fn(async (url: string, init: RequestInit) => {
    sent.push({
      url,
      method: init.method!,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    })
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': status < 300 ? 'application/json' : 'application/problem+json', ...headers },
    })
  })
  return { fetchFn: fetchFn as unknown as typeof fetch, sent }
}

const apiWith = (fetchFn: typeof fetch, recordWhoMadeChanges = false) =>
  new FundingDataApi({ url: 'https://api.test/', token, recordWhoMadeChanges }, fetchFn)

/** Runs a call as part of a request, as a page would */
const inRequest = <T>(run: () => Promise<T>, person?: string) =>
  withRequestId('request-1', () => {
    if (person) {
      setChangedBy(person)
    }
    return run()
  })

describe('the funding data API', () => {
  it('sends the token and the request ID with each call', async () => {
    const { fetchFn, sent } = apiAnswering(200, { example: false, count: 0, schemes: [] })
    await inRequest(() => apiWith(fetchFn).listSchemes())

    expect(sent[0]).toMatchObject({
      url: 'https://api.test/v1/schemes',
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, 'X-Request-Id': 'request-1' },
    })
  })

  it('sends a filter with several values once for each', async () => {
    const { fetchFn, sent } = apiAnswering(200, { example: false, count: 0, schemes: [] })
    await apiWith(fetchFn).listSchemes({ type: ['loan', 'grant'], sector: ['technology'] })

    expect(sent[0]!.url).toBe('https://api.test/v1/schemes?type=loan&type=grant&sector=technology')
  })

  it('reads a scheme with its version, and finds out when there is none', async () => {
    const { fetchFn, sent } = apiAnswering(200, scheme, { ETag: '"3"' })
    expect(await apiWith(fetchFn).getScheme('a b/c')).toEqual({ scheme, version: 3 })
    expect(sent[0]!.url).toBe('https://api.test/v1/schemes/a%20b%2Fc')

    expect(await apiWith(apiAnswering(404).fetchFn).getScheme('none')).toBeUndefined()
    expect(await apiWith(apiAnswering(404).fetchFn).getSchemeHistory('none')).toBeUndefined()
  })

  it('sends a change with the version it was read at', async () => {
    // As the API does, the answer has no ETag
    const { fetchFn, sent } = apiAnswering(200, scheme)
    const changed = await inRequest(() => apiWith(fetchFn).changeScheme(scheme.id, scheme, 3), 'a.person@example.com')

    expect(changed).toEqual(scheme)
    expect(sent[0]).toMatchObject({ method: 'PUT', body: scheme, headers: { 'If-Match': '"3"' } })
  })

  it('does not send who made a change while the API does not record it', async () => {
    const { fetchFn, sent } = apiAnswering(201, scheme, { ETag: '"1"' })
    await inRequest(
      () => apiWith(fetchFn).addScheme({ ...scheme, origin: { kind: 'entered-by-hand' } }),
      'a.person@example.com',
    )

    expect(sent[0]!.headers['X-Changed-By']).toBeUndefined()
  })

  it('sends who made a change when the API records it', async () => {
    const { fetchFn, sent } = apiAnswering(201, scheme, { ETag: '"1"' })
    const api = apiWith(fetchFn, true)
    await inRequest(() => api.addScheme({ ...scheme, origin: { kind: 'entered-by-hand' } }), 'a.person@example.com')

    expect(sent[0]!.headers['X-Changed-By']).toBe('a.person@example.com')
    await expect(inRequest(() => api.addScheme({ ...scheme, origin: { kind: 'entered-by-hand' } }))).rejects.toThrow(
      'A change was sent without anyone signed in',
    )
    expect(sent).toHaveLength(1)
  })

  it('turns the problems the API finds into a form a page can show', async () => {
    const { fetchFn } = apiAnswering(400, {
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      errors: [
        { schemeId: 'my-loan', pointer: '/changes/3/scheme/amount/min', code: 'minimum', detail: 'Must be 0 or more' },
        { pointer: '/name', code: 'required', detail: 'Enter a name' },
      ],
    })
    const changeSet: ChangeSet = { mode: 'check-only', origin: { kind: 'workbook', reference: 'w' }, changes: [] }

    await expect(apiWith(fetchFn).sendChangeSet(changeSet)).rejects.toMatchObject({
      kind: 'problems',
      status: 400,
      problems: [
        { schemeId: 'my-loan', index: 3, field: 'amount.min', code: 'minimum', message: 'Must be 0 or more' },
        { field: 'name', code: 'required', message: 'Enter a name' },
      ],
    })
  })

  it.each([
    [401, 'refused'],
    [403, 'refused'],
    [409, 'exists'],
    [412, 'changed'],
    [428, 'unexpected'],
    [500, 'unavailable'],
    [503, 'unavailable'],
  ])('says what went wrong when the API returns %i', async (status, kind) => {
    const { fetchFn } = apiAnswering(status, { type: 'about:blank', title: 'Problem', status })

    await expect(apiWith(fetchFn).changeScheme(scheme.id, scheme, 1)).rejects.toMatchObject({ kind })
  })

  it('says there is no scheme to change', async () => {
    await expect(apiWith(apiAnswering(404).fetchFn).changeScheme('none', scheme, 1)).rejects.toMatchObject({
      kind: 'not-found',
    })
  })

  it('says the API could not be reached, or did not answer in time', async () => {
    const unreachable = jest.fn().mockRejectedValue(new TypeError('fetch failed'))
    const slow = jest.fn().mockRejectedValue(new DOMException('The operation timed out', 'TimeoutError'))

    await expect(apiWith(unreachable as unknown as typeof fetch).getLists()).rejects.toThrow(
      new FundingDataError('unavailable', 'The funding data API could not be reached: GET /v1/lists'),
    )
    await expect(apiWith(slow as unknown as typeof fetch).getLists()).rejects.toThrow('did not answer in time')
  })

  it('sets a time limit on each call, and never follows a redirect', async () => {
    const { fetchFn } = apiAnswering(200, {})
    await apiWith(fetchFn).getLists()

    expect((fetchFn as jest.Mock).mock.calls[0][1]).toMatchObject({
      signal: expect.any(AbortSignal),
      redirect: 'error',
    })
  })

  it('says the API could not be reached when the answer fails part way', async () => {
    const broken = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new DOMException('The operation timed out', 'TimeoutError'))
        },
      }),
      { status: 200 },
    )
    const fetchFn = jest.fn().mockResolvedValue(broken) as unknown as typeof fetch

    await expect(apiWith(fetchFn).getLists()).rejects.toMatchObject({ kind: 'unavailable' })
  })

  it('says something unexpected happened when the answer is not JSON', async () => {
    const fetchFn = jest.fn().mockResolvedValue(new Response('<html>', { status: 200 })) as unknown as typeof fetch

    await expect(apiWith(fetchFn).getLists()).rejects.toThrow(
      new FundingDataError('unexpected', 'The funding data API sent an answer that is not JSON: GET /v1/lists'),
    )
  })

  it.each([null, { errors: 'not a list' }, { errors: [null, 7, { code: 'required', detail: 'Enter a name' }] }])(
    'copes with an error that does not list problems as the API does: %j',
    async body => {
      const { fetchFn } = apiAnswering(400, body)

      await expect(
        apiWith(fetchFn).addScheme({ ...scheme, origin: { kind: 'entered-by-hand' } }),
      ).rejects.toBeInstanceOf(FundingDataError)
    },
  )

  it('does not read the page a router sends with a failure', async () => {
    const fetchFn = jest
      .fn()
      .mockResolvedValue(new Response('<html>Application error</html>', { status: 503 })) as unknown as typeof fetch

    await expect(apiWith(fetchFn).getLists()).rejects.toMatchObject({ kind: 'unavailable' })
  })

  it('never puts the token, an ID or what was searched for in a message', async () => {
    const { fetchFn } = apiAnswering(500, { detail: `secret ${token}` })
    const api = apiWith(fetchFn)

    const failure = (call: Promise<unknown>) =>
      call.then(() => new Error('It did not fail')).catch(error => error as Error)
    const errors = await Promise.all([
      failure(api.getScheme('zebra-finch-loan')),
      failure(api.listSchemes({ sector: ['zebra'] })),
    ])
    errors.forEach(error => {
      expect(error.message).toMatch(/^The funding data API returned 500: GET \/v1\/schemes/)
      expect(error.message).not.toMatch(/zebra|test-token/)
    })
  })
})
