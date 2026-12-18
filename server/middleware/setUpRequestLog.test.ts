import request from 'supertest'
import logger from '../../logger'
import { currentRequestId } from '../utils/requestContext'
import { appWithAllRoutes, resetConfig, signedInAs } from '../routes/testutils/appSetup'

let info: jest.SpyInstance

beforeEach(() => {
  info = jest.spyOn(logger, 'info').mockImplementation()
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

/** The line is written just after the response is sent */
async function loggedLine(): Promise<[Record<string, unknown>, string]> {
  const deadline = Date.now() + 2000
  while (info.mock.calls.length === 0 && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => {
      setTimeout(resolve, 10)
    })
  }
  expect(info).toHaveBeenCalledTimes(1)
  return info.mock.calls[0]
}

/** A browser that has signed in, with the lines logged while it did so put aside */
async function signedIn() {
  const { agent } = await signedInAs('view')
  await new Promise(resolve => {
    setTimeout(resolve, 50)
  })
  info.mockClear()
  return agent
}

describe('the request log', () => {
  it('has one line for each page', async () => {
    await (await signedIn()).get('/')

    const [fields, message] = await loggedLine()
    expect(fields).toEqual({
      'http.request.method': 'GET',
      'url.path': '/',
      'http.response.status_code': 200,
      'event.duration': expect.any(Number),
    })
    expect(message).toMatch(/^GET \/ 200 in \d+ ms$/)
  })

  it('does not hold what a person typed, or their IP address', async () => {
    await (await signedIn()).get('/zebra?name=finch').set('X-Forwarded-For', '203.0.113.7').expect(404)

    const line = JSON.stringify(await loggedLine())
    expect(line).toContain('(no page)')
    expect(line).not.toMatch(/zebra|finch|203\.0\.113\.7/)
  })

  it('has a line for a file that is missing', async () => {
    await request(appWithAllRoutes()).get('/assets/missing.css').expect(404)

    const [fields] = await loggedLine()
    expect(fields['http.response.status_code']).toBe(404)
  })

  it('leaves out health checks and files', async () => {
    const agent = await signedIn()
    await agent.get('/health').expect(200)
    await agent.get('/ping').expect(200)
    await agent.get('/assets/images/favicon.ico').expect(200)
    await agent.get('/')

    const [fields] = await loggedLine()
    expect(fields['url.path']).toBe('/')
  })
})

describe('the request identifier', () => {
  it('is known to everything logged during the request', async () => {
    let id: string | undefined
    info.mockImplementation(() => {
      id = currentRequestId()
    })
    await request(appWithAllRoutes()).get('/').set('X-Request-Id', 'abc-123')
    await loggedLine()

    expect(id).toBe('abc-123')
  })

  it('is kept when it is sent', async () => {
    await request(appWithAllRoutes()).get('/').set('X-Request-Id', 'abc-123').expect('X-Request-Id', 'abc-123')
  })

  it.each([undefined, 'two words', 'a'.repeat(129), '{"level":"ERROR"}'])('is made up instead of %s', async sent => {
    const req = request(appWithAllRoutes()).get('/')
    const res = await (sent === undefined ? req : req.set('X-Request-Id', sent))

    expect(res.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/)
  })
})
