import express, { Router } from 'express'
import { monitoringMiddleware, type HealthComponent } from '@ministryofjustice/hmpps-monitoring'

import type { ApplicationInfo } from '../applicationInfo'

/**
 * `/ping` says the website is running, and is the one for Kubernetes to call. `/health` also says whether the services
 * it needs are working: Redis, when it is used. `/info` says what was deployed.
 */
export default function setUpHealthChecks(
  applicationInfo: ApplicationInfo,
  healthComponents: HealthComponent[] = [],
): Router {
  const router = express.Router()

  const middleware = monitoringMiddleware({ applicationInfo, healthComponents })

  router.get('/health', middleware.health)
  router.get('/info', middleware.info)
  router.get('/ping', middleware.ping)

  return router
}
