import express, { Router } from 'express'
import { monitoringMiddleware } from '@ministryofjustice/hmpps-monitoring'

import type { ApplicationInfo } from '../applicationInfo'

/**
 * `/ping` says the website is running, and is the one for Kubernetes to call. `/health` also says whether the services
 * it needs are working, once there are any (FF-242). `/info` says what was deployed.
 */
export default function setUpHealthChecks(applicationInfo: ApplicationInfo): Router {
  const router = express.Router()

  const middleware = monitoringMiddleware({ applicationInfo, healthComponents: [] })

  router.get('/health', middleware.health)
  router.get('/info', middleware.info)
  router.get('/ping', middleware.ping)

  return router
}
