import express, { Router } from 'express'
import type { RedisClient } from '../data/redisClient'
import LoggableError from '../utils/loggableError'

/**
 * Every page after this needs Redis, where sessions are kept. When it is not connected, the page is the error page at
 * once. Without this, a visitor with no session would be shown the sign-in form, because express-session saves a new
 * session only after the page is sent, and would only find out when they sent it.
 */
export default function setUpStoreCheck(redis: RedisClient | undefined): Router {
  const router = express.Router()
  if (redis) {
    router.use((_req, _res, next) => {
      next(
        redis.isReady
          ? undefined
          : new LoggableError('Redis is not connected, so no page that needs a session can be shown'),
      )
    })
  }
  return router
}
