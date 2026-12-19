import { randomUUID } from 'node:crypto'
import logger from '../../logger'
import { createRedisClient, type RedisClient } from '../data/redisClient'
import MemoryPendingUploads from './memoryPendingUploads'
import { fromText, KEPT_FOR, SAVING_FOR, toText, type PendingUploads } from './pendingUploads'
import RedisPendingUploads from './redisPendingUploads'

interface Example {
  id: string
  text: string
}

const first: Example = { id: 'first', text: 'the first workbook' }
const second: Example = { id: 'second', text: 'the second workbook' }

// These use a real Redis when TEST_REDIS_URL is set, as it is in GitHub Actions. Locally, start it with
// `docker compose up --detach --wait redis` and set TEST_REDIS_URL=redis://localhost:6379
const REDIS_URL = process.env.TEST_REDIS_URL
let redis: RedisClient | undefined
const prefix = `test:${randomUUID()}:`

beforeAll(async () => {
  if (!REDIS_URL) return
  jest.spyOn(logger, 'info').mockImplementation()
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
  jest.restoreAllMocks()
})

type Make = (now: () => number) => PendingUploads<Example>

const stores: Array<[string, Make | undefined]> = [
  ['memory', now => new MemoryPendingUploads<Example>(20, KEPT_FOR, now)],
  [
    'Redis',
    REDIS_URL ? now => new RedisPendingUploads<Example>(redis!, `${prefix}${randomUUID()}:`, KEPT_FOR, now) : undefined,
  ],
]

describe.each(stores)('the checked workbooks held for confirmation, in %s', (_name, make) => {
  // Skipped for Redis when TEST_REDIS_URL is not set
  const test = make ? it : it.skip
  let now: number
  let uploads: PendingUploads<Example>

  beforeEach(() => {
    now = 1_000_000
    uploads = make?.(() => now) as PendingUploads<Example>
  })

  test('holds one for each session, replacing the last', async () => {
    await uploads.put('a', first)
    await uploads.put('b', second)
    await uploads.put('a', second)

    expect(await uploads.get('a')).toEqual({ value: second, saving: false })
    expect(await uploads.get('b')).toEqual({ value: second, saving: false })
    expect(await uploads.get('c')).toBeUndefined()
  })

  test('gives a copy, so that changing what was got does not change what is held', async () => {
    await uploads.put('a', first)

    const got = await uploads.get('a')
    got!.value.text = 'changed'

    expect((await uploads.get('a'))?.value).toEqual(first)
  })

  test('starts saving the one held once only, until the save ends', async () => {
    await uploads.put('a', first)

    const token = await uploads.startSaving('a', 'first')
    expect(token).toEqual(expect.any(String))
    expect(await uploads.get('a')).toEqual({ value: first, saving: true })
    expect(await uploads.startSaving('a', 'first')).toBeUndefined()

    await uploads.replace('a', 'first', token!, second)
    expect(await uploads.get('a')).toEqual({ value: second, saving: false })
  })

  test('does not start saving one that is not held', async () => {
    await uploads.put('a', first)

    expect(await uploads.startSaving('a', 'another')).toBeUndefined()
    expect(await uploads.startSaving('b', 'first')).toBeUndefined()
    expect(await uploads.get('a')).toEqual({ value: first, saving: false })
  })

  test('lets a save start again once one has taken too long, because it ended without finishing', async () => {
    await uploads.put('a', first)
    await uploads.startSaving('a', 'first')

    now += SAVING_FOR - 1
    expect(await uploads.startSaving('a', 'first')).toBeUndefined()
    now += 1
    expect((await uploads.get('a'))?.saving).toBe(false)
    expect(await uploads.startSaving('a', 'first')).toEqual(expect.any(String))
  })

  test('does not let a save that took too long undo the save that started after it', async () => {
    await uploads.put('a', first)
    const late = await uploads.startSaving('a', 'first')
    now += SAVING_FOR
    const again = await uploads.startSaving('a', 'first')

    await uploads.replace('a', 'first', late!, { id: 'first', text: 'put back by the late save' })
    expect(await uploads.get('a')).toEqual({ value: first, saving: true })

    await uploads.replace('a', 'first', again!, { id: 'saved', text: 'saved' })
    expect(await uploads.get('a')).toEqual({ value: { id: 'saved', text: 'saved' }, saving: false })
  })

  test('does not replace a workbook checked after the one being saved', async () => {
    await uploads.put('a', first)
    const token = await uploads.startSaving('a', 'first')
    await uploads.put('a', second)

    await uploads.replace('a', 'first', token!, { id: 'first', text: 'saved' })

    expect(await uploads.get('a')).toEqual({ value: second, saving: false })
  })

  test('puts the result back if the check ended while it was being saved', async () => {
    await uploads.replace('a', 'first', 'any', { id: 'first', text: 'saved' })

    expect(await uploads.get('a')).toEqual({ value: { id: 'first', text: 'saved' }, saving: false })
  })
})

describe('the checked workbooks held in memory', () => {
  it('keeps one being saved for at least as long as a save can take, so that it cannot end part way', async () => {
    let now = 0
    const uploads = new MemoryPendingUploads<Example>(50, KEPT_FOR, () => now)
    await uploads.put('a', first)
    now = KEPT_FOR - 1000

    await uploads.startSaving('a', 'first')
    now = KEPT_FOR + 1000

    expect((await uploads.get('a'))?.saving).toBe(true)
  })

  it('forgets one after 30 minutes', async () => {
    let now = 0
    const uploads = new MemoryPendingUploads<Example>(50, KEPT_FOR, () => now)
    await uploads.put('a', first)

    now = KEPT_FOR - 1
    expect((await uploads.get('a'))?.value).toEqual(first)
    now = KEPT_FOR
    expect(await uploads.get('a')).toBeUndefined()
    expect(uploads.size).toBe(0)
  })

  it('forgets the oldest when it is full', async () => {
    const uploads = new MemoryPendingUploads<Example>(2)

    await uploads.put('a', first)
    await uploads.put('b', second)
    await uploads.put('a', { id: 'again', text: 'checked again' })
    await uploads.put('c', second)

    expect(await uploads.get('b')).toBeUndefined()
    expect((await uploads.get('a'))?.value.id).toBe('again')
    expect((await uploads.get('c'))?.value.id).toBe('second')
  })

  it('forgets those that have ended when pruned, so that nothing is held long after it ends', async () => {
    let now = 0
    const uploads = new MemoryPendingUploads<Example>(50, 1000, () => now)
    await uploads.put('a', first)
    now = 1000

    uploads.prune()

    expect(uploads.size).toBe(0)
  })
})

describe('the checked workbooks held in Redis', () => {
  const test = REDIS_URL ? it : it.skip

  test('are forgotten by Redis 30 minutes after each is put', async () => {
    const uploads = new RedisPendingUploads<Example>(redis!, `${prefix}expiry:`)
    await uploads.put('a', first)
    const afterPut = await redis!.pTTL(`${prefix}expiry:a`)
    const token = await uploads.startSaving('a', 'first')
    await uploads.replace('a', 'first', token!, second)
    const afterReplace = await redis!.pTTL(`${prefix}expiry:a`)

    expect(afterPut).toBeGreaterThan(KEPT_FOR - 5000)
    expect(afterPut).toBeLessThanOrEqual(KEPT_FOR)
    expect(afterReplace).toBeGreaterThan(KEPT_FOR - 5000)
  })

  test('keep one being saved for at least as long as a save can take, so that it cannot end part way', async () => {
    const uploads = new RedisPendingUploads<Example>(redis!, `${prefix}ending:`)
    await uploads.put('a', first)
    await redis!.pExpire(`${prefix}ending:a`, 1000)

    await uploads.startSaving('a', 'first')

    expect(await redis!.pTTL(`${prefix}ending:a`)).toBeGreaterThan(SAVING_FOR - 5000)
  })

  test('start one save only when asked many times at once', async () => {
    const uploads = new RedisPendingUploads<Example>(redis!, `${prefix}race:`)
    await uploads.put('a', first)

    const started = await Promise.all(Array.from({ length: 20 }, () => uploads.startSaving('a', 'first')))

    expect(started.filter(token => token !== undefined)).toHaveLength(1)
  })
})

describe('what is held, as text', () => {
  it('keeps a Map as a Map, inside other values', () => {
    const value = { id: 'a', versions: new Map([['scheme', 3]]), list: [new Map([['x', { y: 1 }]])], plain: { a: 1 } }

    const back = fromText<typeof value>(toText(value))

    expect(back.versions).toEqual(new Map([['scheme', 3]]))
    expect(back.list[0]).toEqual(new Map([['x', { y: 1 }]]))
    expect(back.plain).toEqual({ a: 1 })
  })

  it('keeps an empty Map, and does not take another object for one', () => {
    const value = { empty: new Map(), lookalike: { $map: 'not a list' }, other: { $other: [] } }

    const back = fromText<typeof value>(toText(value))

    expect(back.empty).toEqual(new Map())
    expect(back.lookalike).toEqual({ $map: 'not a list' })
    expect(back.other).toEqual({ $other: [] })
  })
})
