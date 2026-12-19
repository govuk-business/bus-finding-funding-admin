import fs from 'node:fs'
import path from 'node:path'
import { createHmac, randomUUID } from 'node:crypto'
import type { Application } from 'express'
import request from 'supertest'
import logger from '../../logger'
import config from '../config'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import { createRedisClient, type RedisClient } from '../data/redisClient'
import {
  appWithAllRoutes,
  askForCode,
  csrfTokenIn,
  enterCode,
  memoryStores,
  resetConfig,
  testStaff,
} from '../routes/testutils/appSetup'
import FakeNotify from '../signIn/fakeNotify'
import { StaffList } from '../signIn/staffList'
import { redisStores, type Stores } from '.'

const EXAMPLE = fs.readFileSync(path.join(__dirname, '..', 'workbook', 'testdata', 'example-workbook.xlsx'))
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// These use a real Redis when TEST_REDIS_URL is set, as it is in GitHub Actions. Locally, start it with
// `docker compose up --detach --wait redis` and set TEST_REDIS_URL=redis://localhost:6379. Without it, the same tests
// run with two copies of the website sharing the same memory, which checks everything but Redis itself.
const REDIS_URL = process.env.TEST_REDIS_URL
let redis: RedisClient | undefined
const prefix = `test:${randomUUID()}:`

beforeAll(async () => {
  if (!REDIS_URL) return
  redis = createRedisClient(REDIS_URL)
  await new Promise(resolve => {
    redis!.once('ready', resolve)
  })
})

afterAll(async () => {
  if (!redis) return
  const keys = await redis.keys(`${prefix}*`)
  if (keys.length) await redis.del(keys)
  await redis.close()
})

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

const kinds: Array<[string, (() => Stores) | undefined]> = [
  ['memory', memoryStores],
  ['Redis', REDIS_URL ? () => redisStores(redis!, `${prefix}${randomUUID()}:`) : undefined],
]

describe.each(kinds)('sessions and checked workbooks kept in %s', (_name, makeStores) => {
  // Skipped for Redis when TEST_REDIS_URL is not set
  const test = makeStores ? it : it.skip

  /** Two copies of the website, or one before and after a restart: the same stores, and nothing else shared */
  function twoCopies(staffList?: StaffList, keepWhoChecked = false) {
    const stores = makeStores!()
    const fundingData = new FakeFundingData()
    const notify = new FakeNotify()
    const copy = (list?: StaffList) =>
      appWithAllRoutes({}, { stores, fundingData, notify, staffList: list, keepWhoChecked })
    return { stores, fundingData, notify, first: copy(), second: copy(staffList) }
  }

  /** Signs in on one copy, and returns the browser's cookie, to send to the other */
  async function signIn(app: Application, notify: FakeNotify): Promise<string> {
    const agent = request.agent(app)
    const code = await askForCode(agent, notify, testStaff.change.email)
    const res = await enterCode(agent, code!)
    expect(res.status).toBe(302)
    return res.headers['set-cookie']![0]!.split(';')[0]!
  }

  test('keep a person signed in on another copy of the website, or after a restart', async () => {
    const { first, second, notify } = twoCopies()
    const cookie = await signIn(first, notify)

    const page = await request(second).get('/schemes').set('Cookie', cookie)

    expect(page.status).toBe(200)
  })

  test('end access at once for a person whose reference is given to someone else', async () => {
    const someoneElse = { ...testStaff.change, email: 'someone.else@example.com' }
    const { first, second, notify } = twoCopies(new StaffList(JSON.stringify([someoneElse, testStaff.view])))
    const cookie = await signIn(first, notify)

    await request(second)
      .get('/schemes')
      .set('Cookie', cookie)
      .expect(302)
      .expect('Location', '/sign-in?returnUrl=%2Fschemes')
  })

  test('still end access at once for a person taken off the list', async () => {
    const { first, second, notify } = twoCopies(new StaffList(JSON.stringify([testStaff.view])))
    const cookie = await signIn(first, notify)

    await request(second)
      .get('/schemes')
      .set('Cookie', cookie)
      .expect(302)
      .expect('Location', '/sign-in?returnUrl=%2Fschemes')
  })

  test('hold no email address', async () => {
    const { first, stores, notify } = twoCopies()
    const cookie = await signIn(first, notify)
    const sessionId = decodeURIComponent(cookie.split('=')[1]!).replace(/^s:/, '').split('.')[0]!

    const session = await new Promise((resolve, reject) => {
      stores.sessionStore.get(sessionId, (err, data) => (err ? reject(err) : resolve(data)))
    })

    expect(session).toMatchObject({ signedIn: { ref: testStaff.change.ref } })
    expect(JSON.stringify(session)).not.toContain('@')
    if (stores.redis) {
      const { redis: client } = stores
      const keys = await client.keys(`${prefix}*`)
      const values = await Promise.all(
        keys.map(async key => ((await client.type(key)) === 'hash' ? client.hGetAll(key) : client.get(key))),
      )
      expect(keys.length).toBeGreaterThan(0)
      expect(JSON.stringify(values)).not.toContain(testStaff.change.email)
    }
  })

  /** Signs in on the first copy, checks the example workbook, and gives what is held for the session */
  async function checkedWorkbook(keepWhoChecked: boolean) {
    const { first, stores, notify } = twoCopies(undefined, keepWhoChecked)
    const cookie = await signIn(first, notify)
    const form = await request(first).get('/workbook').set('Cookie', cookie).expect(200)
    await request(first)
      .post('/workbook')
      .set('Cookie', cookie)
      .field('_csrf', csrfTokenIn(form.text))
      .attach('file', EXAMPLE, { filename: 'One platform schema.xlsx', contentType: XLSX })
      .expect(303)
    const sessionId = decodeURIComponent(cookie.split('=')[1]!).replace(/^s:/, '').split('.')[0]!
    return { stores, held: await stores.pendingUploads.get(sessionId) }
  }

  test('hold who checked each scheme only when the API records who made each change', async () => {
    const { held } = await checkedWorkbook(true)

    expect(JSON.stringify(held)).toContain('Tester')
  })

  test('hold no name from the workbook, while the API does not record who made each change', async () => {
    const { stores, held } = await checkedWorkbook(false)

    // The example workbook's verified_by column says "Tester"
    expect(held).toBeDefined()
    expect(JSON.stringify(held)).not.toContain('Tester')
    if (stores.redis) {
      const { redis: client } = stores
      // As Redis holds it, not as it is read back
      const keys = await client.keys(`${prefix}*workbook:*`)
      const values = (await Promise.all(keys.map(key => client.hGetAll(key)))).filter(
        value => value.id === held!.value.id,
      )
      expect(values).toHaveLength(1)
      expect(JSON.stringify(values)).not.toContain('Tester')
      expect(JSON.stringify(values)).not.toContain(testStaff.change.email)
    }
  })

  test('let a workbook checked on one copy be saved on another, once only', async () => {
    const { first, second, notify, fundingData } = twoCopies()
    const cookie = await signIn(first, notify)

    const form = await request(first).get('/workbook').set('Cookie', cookie).expect(200)
    await request(first)
      .post('/workbook')
      .set('Cookie', cookie)
      .field('_csrf', csrfTokenIn(form.text))
      .attach('file', EXAMPLE, { filename: 'One platform schema.xlsx', contentType: XLSX })
      .expect(303)
    const page = await request(second).get('/workbook/check').set('Cookie', cookie).expect(200)
    const upload = /name="upload" value="([^"]+)"/.exec(page.text)![1]!
    // After the check, which sends the changes to the API to check without saving
    const sent = jest.spyOn(fundingData, 'sendChangeSet')
    const save = (app: Application) =>
      request(app)
        .post('/workbook/save')
        .set('Cookie', cookie)
        .type('form')
        .send({ _csrf: csrfTokenIn(page.text), upload })

    const [one, two] = await Promise.all([save(first), save(second)])

    expect([one.status, two.status]).toEqual([303, 303])
    expect(sent).toHaveBeenCalledTimes(1)
    const saved = await request(first).get('/workbook/saved').set('Cookie', cookie).expect(200)
    expect(saved.text).toContain('Changes saved')
  })

  test('report Redis in the health check, when it is used', async () => {
    const { first, stores } = twoCopies()

    const { body } = await request(first).get('/health').expect(200)

    expect(body.status).toBe('UP')
    expect(body.components).toEqual(stores.redis ? { redis: { status: 'UP' } } : undefined)
  })
})

describe('when Redis cannot be reached', () => {
  let unreachable: RedisClient

  beforeEach(() => {
    unreachable = createRedisClient('redis://127.0.0.1:1')
  })

  afterEach(() => {
    unreachable.destroy()
  })

  it('the health check says so at once', async () => {
    const app = appWithAllRoutes({}, { stores: redisStores(unreachable, `${prefix}unreachable:`) })

    const { body } = await request(app).get('/health').expect(500)

    expect(body.status).toBe('DOWN')
    expect(body.components.redis).toMatchObject({ status: 'DOWN' })
  })

  it('a visitor sees the error page at once, rather than a sign-in form that cannot work', async () => {
    const app = appWithAllRoutes({}, { stores: redisStores(unreachable, `${prefix}unreachable:`) })

    const res = await request(app).get('/sign-in')

    expect(res.status).toBe(500)
    expect(res.text).toContain('Sorry, there is a problem with the service')
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  it('a person signed in sees the error page at once, rather than waiting', async () => {
    const app = appWithAllRoutes({}, { stores: redisStores(unreachable, `${prefix}unreachable:`) })
    // A session cookie signed as express-session signs one, so that the session is looked for in Redis
    const sessionId = randomUUID()
    const signature = createHmac('sha256', config.signIn.sessionSecret).update(sessionId).digest('base64')
    const cookie = `funding-admin.session=${encodeURIComponent(`s:${sessionId}.${signature.replace(/=+$/, '')}`)}`

    const started = Date.now()
    const res = await request(app).get('/schemes').set('Cookie', cookie)

    expect(res.status).toBe(500)
    expect(res.text).toContain('Sorry, there is a problem with the service')
    expect(Date.now() - started).toBeLessThan(1000)
  })
})
