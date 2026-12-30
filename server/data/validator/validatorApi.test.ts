import { withRequestId } from '../../utils/requestContext'
import ValidatorApi from './validatorApi'
import ValidatorError from './validatorError'

const token = 'test-token-not-real'
const checkId = '0b6f2a5e-1c3d-4e5f-8a9b-0c1d2e3f4a5b'
const address = 'https://www.example.org/growth-grant'
const check = {
  id: checkId,
  address,
  state: 'waiting',
  requestedBy: 'test-change',
  requestedAt: '2026-12-22T10:00:00Z',
}

interface Sent {
  url: string
  init: RequestInit
}

/** A stand-in for the validator, which answers every call with the status, body and headers given */
function validatorAnswering(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  const sent: Sent[] = []
  const fetchFn = jest.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, init })
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    // A 204 may not have a body, not even an empty one
    return new Response(status === 204 ? null : text, { status, headers })
  })
  return { fetchFn: fetchFn as unknown as typeof fetch, sent }
}

const validatorWith = (fetchFn: typeof fetch) => new ValidatorApi({ url: 'https://validator.test/', token }, fetchFn)

async function failure(call: Promise<unknown>): Promise<ValidatorError> {
  try {
    await call
  } catch (error) {
    if (error instanceof ValidatorError) return error
    throw error
  }
  throw new Error('It did not fail')
}

describe('the funding validator', () => {
  it('asks for a check with the token, the person and the request ID, and never follows a redirect', async () => {
    const { fetchFn, sent } = validatorAnswering(202, check)

    const answer = await withRequestId('request-1', () => validatorWith(fetchFn).askForCheck(address, 'test-change'))

    expect(answer).toEqual(check)
    expect(sent[0]!.url).toBe('https://validator.test/v1/checks')
    expect(sent[0]!.init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Requested-By': 'test-change',
        'X-Request-Id': 'request-1',
        'Content-Type': 'application/json',
      },
    })
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({ address })
  })

  it('asks for a page to be added to a draft', async () => {
    const { fetchFn, sent } = validatorAnswering(202, check)

    await validatorWith(fetchFn).askForCheck(address, 'test-change', checkId)

    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({ address, draftId: checkId })
  })

  it('saves the answers to a draft, with each blank that was meant', async () => {
    const { sent } = validatorAnswering(204)
    const fetchFn = jest.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, init })
      return new Response(null, { status: 204 })
    }) as unknown as typeof fetch

    await validatorWith(fetchFn).saveAnswers(checkId, 3, { closesOn: null, amount: { min: 1, max: null } })

    expect(sent[0]!.url).toBe(`https://validator.test/v1/drafts/${checkId}/answers`)
    expect(sent[0]!.init.method).toBe('PUT')
    expect(sent[0]!.init.body).toBe('{"version":3,"answers":{"closesOn":null,"amount":{"min":1,"max":null}}}')
  })

  it('says when a draft has changed, so that nothing was saved', async () => {
    const problem = { title: 'Draft not changed', detail: 'The draft has changed since it was read' }
    const error = await failure(
      validatorWith(validatorAnswering(409, problem).fetchFn).saveAnswers(checkId, 3, { name: 'A name' }),
    )

    expect(error.kind).toBe('changed')
    expect(error.message).not.toContain(checkId)
  })

  it('records what a person decided about a draft, with their reference, and what came of it', async () => {
    const sent: Sent[] = []
    const fetchFn = jest.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, init })
      return url.endsWith('/approve') ? Response.json({ version: 5 }) : new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    const validator = validatorWith(fetchFn)

    expect(await validator.approveDraft(checkId, 4, 'growth-grant', 'team-1')).toBe(5)
    await validator.draftPublished(checkId, 5)
    await validator.draftNotPublished(checkId, 5)
    await validator.rejectDraft(checkId, 5, 'Not a scheme', 'team-2')

    const of = (init: RequestInit) => (init.headers as Record<string, string>)['X-Requested-By']
    expect(sent.map(({ url, init }) => [init.method, url.split(checkId)[1], init.body, of(init)])).toEqual([
      ['POST', '/approve', '{"version":4,"schemeId":"growth-grant"}', 'team-1'],
      ['POST', '/published', '{"version":5}', undefined],
      ['POST', '/not-published', '{"version":5}', undefined],
      ['POST', '/reject', '{"version":5,"reason":"Not a scheme"}', 'team-2'],
    ])
  })

  it('lists proposed changes, and records what a person decided about one, with their reference', async () => {
    const list = validatorAnswering(200, { changes: [{ id: checkId }] })
    expect(await validatorWith(list.fetchFn).listProposedChanges()).toEqual([{ id: checkId }])
    expect(list.sent[0]!.url).toBe('https://validator.test/v1/proposed-changes')

    const { fetchFn, sent } = validatorAnswering(204)
    const validator = validatorWith(fetchFn)
    await validator.approveProposedChange(checkId, 4, 'team-1')
    await validator.rejectProposedChange(checkId, 4, 'Only reworded', 'team-2')

    const of = (init: RequestInit) => (init.headers as Record<string, string>)['X-Requested-By']
    expect(sent.map(({ url, init }) => [init.method, url.split(checkId)[1], init.body, of(init)])).toEqual([
      ['POST', '/approve', '{"version":4}', 'team-1'],
      ['POST', '/reject', '{"version":4,"reason":"Only reworded"}', 'team-2'],
    ])
  })

  it('says when there is no such proposed change, or it has changed, without its ID in the message', async () => {
    expect(await validatorWith(validatorAnswering(404).fetchFn).getProposedChange(checkId)).toBeUndefined()

    const { fetchFn } = validatorAnswering(409, { detail: 'The proposed change has changed since it was read' })
    const error = await failure(validatorWith(fetchFn).approveProposedChange(checkId, 4, 'team-1'))
    expect(error.kind).toBe('changed')
    expect(error.message).not.toContain(checkId)
  })

  it('says when a draft cannot be decided, because it has changed or the ID is not taken', async () => {
    const changed = await failure(
      validatorWith(validatorAnswering(409, { detail: 'Changed' }).fetchFn).approveDraft(checkId, 4, 'a', 'team-1'),
    )
    const used = await failure(
      validatorWith(validatorAnswering(400, { detail: 'Another draft' }).fetchFn).approveDraft(checkId, 4, 'a', 't'),
    )

    expect(changed.kind).toBe('changed')
    expect(changed.message).not.toContain(checkId)
    expect(used).toMatchObject({ kind: 'not-allowed', detail: 'Another draft' })
  })

  it('reads the checks, a check and a draft', async () => {
    const { fetchFn, sent } = validatorAnswering(200, { groups: [{ checks: [check] }] })
    const validator = validatorWith(fetchFn)

    await validator.listChecksByDraft('', 1)
    await validator.getCheck(checkId)
    await validator.getDraft(checkId)

    expect(sent.map(each => `${each.init.method} ${each.url}`)).toEqual([
      'GET https://validator.test/v1/checks/by-draft?page=1',
      `GET https://validator.test/v1/checks/${checkId}`,
      `GET https://validator.test/v1/drafts/${checkId}`,
    ])
    expect(sent[0]!.init.headers).not.toHaveProperty('X-Requested-By')
  })

  it('searches the checks, and keeps the search out of messages', async () => {
    const { fetchFn, sent } = validatorAnswering(200, { groups: [{ checks: [check] }], total: 26, pages: 2 })

    await validatorWith(fetchFn).listChecksByDraft('growth & co', 2)
    const error = await failure(validatorWith(validatorAnswering(500).fetchFn).listChecksByDraft('growth & co', 2))

    expect(sent[0]!.url).toBe('https://validator.test/v1/checks/by-draft?search=growth+%26+co&page=2')
    expect(error.message).toBe('The funding validator returned 500: GET /v1/checks/by-draft')
  })

  it.each([404, 400])('gives no check or draft when the validator answers %s', async status => {
    const validator = validatorWith(validatorAnswering(status, { title: 'Not found' }).fetchFn)

    expect(await validator.getCheck(checkId)).toBeUndefined()
    expect(await validator.getDraft(checkId)).toBeUndefined()
  })

  it.each([400, 409])('says why a check was not taken when the validator answers %s', async status => {
    const body = {
      type: 'about:blank',
      title: 'Page not added',
      status,
      detail: 'The address must start with https://',
    }
    const error = await failure(validatorWith(validatorAnswering(status, body).fetchFn).askForCheck(address, 'p'))

    expect(error).toMatchObject({ kind: 'not-allowed', status: 400, detail: 'The address must start with https://' })
  })

  it('says how long to wait when the person has asked for too many checks', async () => {
    const answer = validatorAnswering(429, { title: 'Too many checks' }, { 'Retry-After': '600' })
    const error = await failure(validatorWith(answer.fetchFn).askForCheck(address, 'p'))

    expect(error).toMatchObject({ kind: 'too-many', status: 429, retryAfterSeconds: 600 })
  })

  it.each([[{}], [{ 'Retry-After': '' }], [{ 'Retry-After': 'Wed, 23 Dec 2026 10:00:00 GMT' }]])(
    'leaves the wait to the page when the validator does not give it in seconds: %j',
    async headers => {
      const answer = validatorAnswering(429, { title: 'Too many checks' }, headers)
      const error = await failure(validatorWith(answer.fetchFn).askForCheck(address, 'p'))

      expect(error).toMatchObject({ kind: 'too-many', retryAfterSeconds: undefined })
    },
  )

  it('gives no reason when the validator sends an empty one', async () => {
    const body = { title: 'Address not accepted', status: 400, detail: '  ' }
    const error = await failure(validatorWith(validatorAnswering(400, body).fetchFn).askForCheck(address, 'p'))

    expect(error).toMatchObject({ kind: 'not-allowed', detail: undefined })
  })

  it.each([
    [401, 'refused'],
    [403, 'refused'],
    [500, 'unavailable'],
    [503, 'unavailable'],
    [418, 'unexpected'],
  ])('treats %s as %s', async (status, kind) => {
    const error = await failure(validatorWith(validatorAnswering(status, 'Not JSON').fetchFn).listChecksByDraft('', 1))

    expect(error.kind).toBe(kind)
  })

  it('says it could not be reached, or did not answer in time', async () => {
    const down = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as unknown as typeof fetch
    const slow = jest.fn().mockRejectedValue(new DOMException('', 'TimeoutError')) as unknown as typeof fetch

    expect(await failure(validatorWith(down).listChecksByDraft('', 1))).toMatchObject({
      kind: 'unavailable',
      message: 'The funding validator could not be reached: GET /v1/checks/by-draft',
    })
    expect((await failure(validatorWith(slow).getCheck(checkId))).message).toBe(
      'The funding validator did not answer in time: GET /v1/checks/(id)',
    )
  })

  it('refuses an answer that is not JSON', async () => {
    const error = await failure(validatorWith(validatorAnswering(200, '<html>').fetchFn).listChecksByDraft('', 1))

    expect(error.kind).toBe('unexpected')
  })

  it('never puts the token, an ID or an address in a message that can be logged', async () => {
    const asked = await failure(validatorWith(validatorAnswering(500, {}).fetchFn).askForCheck(address, 'p'))
    const read = await failure(validatorWith(validatorAnswering(500, {}).fetchFn).getDraft(checkId))

    ;[asked.message, read.message].forEach(message => {
      expect(message).not.toContain(token)
      expect(message).not.toContain(checkId)
      expect(message).not.toContain('example.org')
    })
  })

  it.each([
    ['check', (validator: ValidatorApi) => validator.deleteCheck(checkId), `/v1/checks/${checkId}`],
    ['draft', (validator: ValidatorApi) => validator.deleteDraft(checkId), `/v1/drafts/${checkId}`],
  ])('deletes a %s, says why it would not, and does not mind if it is already gone', async (_what, remove, path) => {
    const done = validatorAnswering(204)
    expect(await remove(validatorWith(done.fetchFn))).toBe(true)
    expect(done.sent[0]!.url).toBe(`https://validator.test${path}`)
    expect(done.sent[0]!.init).toMatchObject({ method: 'DELETE', body: undefined })

    expect(await remove(validatorWith(validatorAnswering(404).fetchFn))).toBe(false)

    // A validator from before there was deleting. It must not look as if it was done
    const older = validatorAnswering(405)
    expect(await failure(remove(validatorWith(older.fetchFn)))).toMatchObject({ kind: 'unexpected' })

    const refused = validatorAnswering(409, { status: 409, detail: 'A page is still being checked for the draft' })
    expect(await failure(remove(validatorWith(refused.fetchFn)))).toMatchObject({
      kind: 'not-allowed',
      detail: 'A page is still being checked for the draft',
    })
  })
})
