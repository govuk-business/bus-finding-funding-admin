import { Router } from 'express'

import type { Services } from '../services'
import { needs } from '../signIn/levels'

/** Every page starts with `needs`, to say which level it needs. A test in index.test.ts fails if one does not */
export default function routes(_services: Services): Router {
  const router = Router()

  router.get('/', needs('view'), (_req, res) => {
    res.render('pages/index')
  })

  return router
}
