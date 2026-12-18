import path from 'node:path'
import compression from 'compression'
import express, { Router } from 'express'
import createError from 'http-errors'
import noCache from 'nocache'

import config from '../config'

export default function setUpStaticResources(): Router {
  const router = express.Router()

  router.use(compression())

  //  Static Resources Configuration
  const staticResourcesConfig = { maxAge: config.staticResourceCacheDuration, redirect: false }

  Array.of(
    '/dist/assets',
    '/node_modules/govuk-frontend/dist/govuk/assets',
    '/node_modules/@ministryofjustice/frontend/moj/assets',
  ).forEach(dir => {
    router.use('/assets', express.static(path.join(process.cwd(), dir), staticResourcesConfig))
  })

  // Don't cache dynamic resources
  router.use(noCache())

  // A file that is missing is an error, and not a reason to ask someone to sign in
  router.use('/assets', (_req, _res, next) => next(createError(404, 'Not found')))

  return router
}
