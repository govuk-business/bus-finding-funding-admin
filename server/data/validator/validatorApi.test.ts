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
    return new Response(text, { status, headers })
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

  it('reads the checks, a check and a draft', async () => {
    const { fetchFn, sent } = validatorAnswering(200, { checks: [check] })
    const validator = validatorWith(fetchFn)

    await validator.listChecks()
    await validator.getCheck(checkId)
    await validator.getDraft(checkId)

    expect(sent.map(each => `${each.init.method} ${each.url}`)).toEqual([
      'GET https://validator.test/v1/checks',
      `GET https://validator.test/v1/checks/${checkId}`,
      `GET https://validator.test/v1/drafts/${checkId}`,
    ])
    expect(sent[0]!.init.headers).not.toHaveProperty('X-Requested-By')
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
    const error = await failure(validatorWith(validatorAnswering(status, 'Not JSON').fetchFn).listChecks())

    expect(error.kind).toBe(kind)
  })

  it('says it could not be reached, or did not answer in time', async () => {
    const down = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as unknown as typeof fetch
    const slow = jest.fn().mockRejectedValue(new DOMException('', 'TimeoutError')) as unknown as typeof fetch

    expect(await failure(validatorWith(down).listChecks())).toMatchObject({
      kind: 'unavailable',
      message: 'The funding validator could not be reached: GET /v1/checks',
    })
    expect((await failure(validatorWith(slow).getCheck(checkId))).message).toBe(
      'The funding validator did not answer in time: GET /v1/checks/(id)',
    )
  })

  it('refuses an answer that is not JSON', async () => {
    const error = await failure(validatorWith(validatorAnswering(200, '<html>').fetchFn).listChecks())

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
})
