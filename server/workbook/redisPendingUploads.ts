import { randomUUID } from 'node:crypto'
import type { RedisClient } from '../data/redisClient'
import { fromText, KEPT_FOR, SAVING_FOR, toText, type Held, type PendingUploads, type WithId } from './pendingUploads'

// Each held upload is a Redis hash: its ID, the upload as JSON, and, once saving has started, when it started and the
// token of that save. The scripts read and change only those, so Redis never reads the upload itself.

// ARGV: the upload's ID, now, SAVING_FOR, the new save's token
const START_SAVING = `
if redis.call('HGET', KEYS[1], 'id') ~= ARGV[1] then return 0 end
local since = redis.call('HGET', KEYS[1], 'saving')
if since and tonumber(ARGV[2]) - tonumber(since) < tonumber(ARGV[3]) then return 0 end
redis.call('HSET', KEYS[1], 'saving', ARGV[2], 'save', ARGV[4])
local ttl = redis.call('PTTL', KEYS[1])
if ttl >= 0 and ttl < tonumber(ARGV[3]) then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
return 1
`

// ARGV: the upload's ID, the save's token, the new value's ID, the new value, how long to keep it
const REPLACE = `
local held = redis.call('HGET', KEYS[1], 'id')
if held and (held ~= ARGV[1] or redis.call('HGET', KEYS[1], 'save') ~= ARGV[2]) then return 0 end
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'id', ARGV[3], 'value', ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return 1
`

/**
 * In Redis, shared by every copy of the website. Redis forgets each one 30 minutes after it was put. There is no limit
 * on how many are held, because only a few people can check a workbook.
 */
export default class RedisPendingUploads<T extends WithId> implements PendingUploads<T> {
  constructor(
    private readonly client: RedisClient,
    private readonly prefix = 'funding-admin:workbook:',
    private readonly lifetime = KEPT_FOR,
    private readonly now: () => number = Date.now,
  ) {}

  async put(sessionId: string, value: T): Promise<void> {
    const key = this.key(sessionId)
    await this.client
      .multi()
      .del(key)
      .hSet(key, { id: value.id, value: toText(value) })
      .pExpire(key, this.lifetime)
      .exec()
  }

  async get(sessionId: string): Promise<Held<T> | undefined> {
    const held = await this.client.hGetAll(this.key(sessionId))
    if (!held.value) return undefined
    const since = held.saving === undefined ? undefined : Number(held.saving)
    return {
      value: fromText<T>(held.value),
      saving: since !== undefined && this.now() - since < SAVING_FOR,
    }
  }

  async startSaving(sessionId: string, id: string): Promise<string | undefined> {
    const token = randomUUID()
    const started = await this.client.eval(START_SAVING, {
      keys: [this.key(sessionId)],
      arguments: [id, String(this.now()), String(SAVING_FOR), token],
    })
    return started === 1 ? token : undefined
  }

  async replace(sessionId: string, id: string, token: string, value: T): Promise<void> {
    await this.client.eval(REPLACE, {
      keys: [this.key(sessionId)],
      arguments: [id, token, value.id, toText(value), String(this.lifetime)],
    })
  }

  private key(sessionId: string): string {
    return `${this.prefix}${sessionId}`
  }
}
