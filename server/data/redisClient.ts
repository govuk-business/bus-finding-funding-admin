import type { HealthComponent } from '@ministryofjustice/hmpps-monitoring'
import { createClient } from 'redis'
import logger from '../../logger'
import config from '../config'

/**
 * The connection to Redis, where sessions and checked workbooks are kept. Based on the HMPPS TypeScript template's
 * `server/data/redisClient.ts`, with what Heroku Redis needs.
 */
export function createRedisClient(url: string) {
  const client = createClient({
    url,
    socket: {
      connectTimeout: 5000,
      // Heroku Redis needs an encrypted connection (rediss:), with its certificates unchecked. See config.ts
      ...(url.startsWith('rediss:') ? { tls: true as const, rejectUnauthorized: config.redis.checkCertificates } : {}),
      // As the template: try again after 20ms, 40ms, 80ms and so on, and then every 30 seconds
      reconnectStrategy: (attempts: number) => Math.min(2 ** attempts * 20, 30_000),
    },
    // Heroku closes a connection that has been idle for 5 minutes
    pingInterval: 60_000,
    // A request fails at once when Redis cannot be reached, and shows the error page, rather than waiting for it
    disableOfflineQueue: true,
  })

  // The client connects again by itself, so the problem is logged rather than stopping the website. The message is left
  // out, as for every error: see "Logs" in README.md
  client.on('error', (err: Error) => logger.error({ err }, 'Redis could not be reached'))
  client.on('ready', () => logger.info('Connected to Redis'))
  client.connect().catch(() => {
    // Logged by the "error" handler above, and tried again by reconnectStrategy
  })

  return client
}

export type RedisClient = ReturnType<typeof createRedisClient>

/** For /health: Redis is connected and answers within 2 seconds. It fails at once if not connected */
export function redisHealth(client: RedisClient): HealthComponent {
  return {
    isEnabled: () => true,
    health: async () => {
      try {
        if (!client.isReady) throw new Error('Not connected')
        await client.withAbortSignal(AbortSignal.timeout(2000)).ping()
        return { name: 'redis', status: 'UP' }
      } catch {
        return { name: 'redis', status: 'DOWN', details: { message: 'Redis cannot be reached' } }
      }
    },
  }
}
