import { RedisStore } from 'connect-redis'
import type { Store } from 'express-session'
import logger from '../../logger'
import applicationInfoSupplier from '../applicationInfo'
import config from '../config'
import { createRedisClient, redisHealth, type RedisClient } from '../data/redisClient'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import type { FundingData } from '../data/fundingData/fundingData'
import FundingDataApi from '../data/fundingData/fundingDataApi'
import missingFundingData from '../data/fundingData/missingFundingData'
import type { Validator } from '../data/validator/validator'
import ValidatorApi from '../data/validator/validatorApi'
import FakeNotify from '../signIn/fakeNotify'
import { NotifyApi, type Notify } from '../signIn/notify'
import SessionStore from '../signIn/sessionStore'
import { StaffList } from '../signIn/staffList'
import MemoryPendingUploads from '../workbook/memoryPendingUploads'
import type { PendingUploads } from '../workbook/pendingUploads'
import RedisPendingUploads from '../workbook/redisPendingUploads'
import type { Upload } from '../workbook/upload'

const MINUTE = 60 * 1000

function notify(): Notify {
  const { apiKey, signInTemplateId } = config.notify
  // A deployed website does not start without a key (see config.ts), so a code is only ever logged on a laptop
  return apiKey ? new NotifyApi(apiKey, signInTemplateId) : new FakeNotify(true)
}

function fundingData(): FundingData {
  const { url, token, recordWhoMadeChanges } = config.fundingApi
  if (url && !token) {
    throw new Error('FUNDING_API_URL is set, so FUNDING_API_TOKEN is needed too')
  }
  if (url) {
    return new FundingDataApi({ url, token, recordWhoMadeChanges })
  }
  if (config.production) {
    logger.warn('FUNDING_API_URL is not set, so pages that need the funding data API will say to try again later')
    return missingFundingData
  }
  logger.info('FUNDING_API_URL is not set, so made-up schemes are used')
  return new FakeFundingData()
}

/** The funding validator, or none if the website has not been told where it is, when no checks are offered */
function validator(): Validator | undefined {
  const { url, token } = config.validator
  if (url && !token) {
    throw new Error('FUNDING_VALIDATOR_URL is set, so FUNDING_VALIDATOR_TOKEN is needed too')
  }
  if (!url) {
    logger.info('FUNDING_VALIDATOR_URL is not set, so no checks are offered')
    return undefined
  }
  return new ValidatorApi({ url, token })
}

/** Where sessions and checked workbooks are kept: what each needs, and what /health checks */
export interface Stores {
  sessionStore: Store
  pendingUploads: PendingUploads<Upload>
  /** Redis, if they are kept there */
  redis?: RedisClient
}

/**
 * In Redis when REDIS_URL is set, as it must be when the website is deployed (see config.ts), so that they survive a
 * restart and every copy of the website shares them. Otherwise, on a laptop, in memory
 */
export function stores(): Stores {
  if (config.redis.url) {
    return redisStores(createRedisClient(config.redis.url))
  }
  logger.info('REDIS_URL is not set, so sessions and checked workbooks are kept in memory, and lost when it restarts')
  const sessionStore = new SessionStore()
  setInterval(() => sessionStore.prune(), 10 * MINUTE).unref()
  const pendingUploads = new MemoryPendingUploads<Upload>()
  setInterval(() => pendingUploads.prune(), 5 * MINUTE).unref()
  return { sessionStore, pendingUploads }
}

/** Sessions and checked workbooks in Redis, each under its own prefix. Another prefix keeps tests apart */
export function redisStores(redis: RedisClient, prefix = 'funding-admin:'): Stores {
  return {
    redis,
    // With touch, which sets Redis's time limit again on each page. A session ends at a fixed time, but changing only its
    // cookie's maxAge, as asking for a sign-in code does, is not a change to express-session: only touch passes it on
    sessionStore: new RedisStore({ client: redis, prefix: `${prefix}session:` }),
    pendingUploads: new RedisPendingUploads<Upload>(redis, `${prefix}workbook:`),
  }
}

export const services = () => {
  const { redis, ...kept } = stores()
  return {
    applicationInfo: applicationInfoSupplier(),
    // Read when the website starts, which stops it starting if the list is missing or cannot be read
    staffList: new StaffList(config.signIn.staffList),
    notify: notify(),
    fundingData: fundingData(),
    validator: validator(),
    ...kept,
    redis,
    /**
     * Whether to keep who checked each scheme, from the workbook's verified_by, between the check and the save. Only when
     * the API records who made each change: otherwise it would not keep the name, and none is held
     */
    keepWhoChecked: config.fundingApi.recordWhoMadeChanges,
    /** What /health checks, besides the website itself */
    healthComponents: redis ? [redisHealth(redis)] : [],
  }
}

export type Services = ReturnType<typeof services>
