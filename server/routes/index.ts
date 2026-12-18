import { Router } from 'express'

import type { Services } from '../services'
import { needs } from '../signIn/levels'
import schemeAddingRoutes from './schemeAdding'
import schemeChangeRoutes from './schemeChanges'
import schemeRoutes from './schemes'
import workbookRoutes from './workbook'

/** Every page starts with `needs`, to say which level it needs. A test in index.test.ts fails if one does not */
export default function routes(services: Services): Router {
  const router = Router()

  router.get('/', needs('view'), (_req, res) => {
    res.render('pages/index')
  })

  router.use(schemeAddingRoutes(services))
  router.use(schemeRoutes(services))
  router.use(schemeChangeRoutes(services))
  router.use(workbookRoutes(services))

  return router
}
