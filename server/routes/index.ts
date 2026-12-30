import { Router } from 'express'

import type { Services } from '../services'
import { needs } from '../signIn/levels'
import checkRoutes from './checks'
import draftReviewRoutes from './draftReview'
import proposedChangeRoutes from './proposedChanges'
import schemeAddingRoutes from './schemeAdding'
import schemeChangeRoutes from './schemeChanges'
import schemeRoutes from './schemes'
import workbookRoutes from './workbook'

/** Every page starts with `needs`, to say which level it needs. A test in index.test.ts fails if one does not */
export default function routes(services: Services): Router {
  const router = Router()

  router.get('/', needs('view'), (_req, res) => {
    res.render('pages/index', { checksOffered: services.validator !== undefined })
  })

  router.use(schemeAddingRoutes(services))
  router.use(schemeRoutes(services))
  router.use(schemeChangeRoutes(services))
  router.use(workbookRoutes(services))
  // Only where the website has been told where the funding validator is. Otherwise its pages give "Page not found"
  if (services.validator) {
    router.use(checkRoutes(services.validator, services))
    router.use(draftReviewRoutes(services.validator, services))
    router.use(proposedChangeRoutes(services.validator, services))
  }

  return router
}
