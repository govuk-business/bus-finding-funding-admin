import express from 'express'
import createError from 'http-errors'

import config from './config'
import errorHandler from './errorHandler'
import setUpHealthChecks from './middleware/setUpHealthChecks'
import setUpHttpsRedirect from './middleware/setUpHttpsRedirect'
import setUpRequestLog from './middleware/setUpRequestLog'
import setUpWebRequestParsing from './middleware/setUpRequestParsing'
import setUpStaticResources from './middleware/setUpStaticResources'
import setUpStoreCheck from './middleware/setUpStoreCheck'
import setUpWebSecurity from './middleware/setUpWebSecurity'
import routes from './routes'
import type { Services } from './services'
import setUpSignIn from './signIn/setUpSignIn'
import nunjucksSetup from './utils/nunjucksSetup'

export default function createApp(services: Services): express.Application {
  const app = express()

  app.disable('x-powered-by')
  app.set('json spaces', 2)
  // Heroku's router, or the load balancer on AWS, is the one step between the visitor and the website
  app.set('trust proxy', 1)
  app.set('port', config.port)

  app.use(setUpRequestLog())
  nunjucksSetup(app)
  app.use(setUpWebSecurity())
  // Before the redirect to HTTPS, because Kubernetes checks the website's health with plain HTTP
  app.use(setUpHealthChecks(services.applicationInfo, services.healthComponents))
  app.use(setUpHttpsRedirect())
  app.use(setUpStaticResources())
  app.use(setUpWebRequestParsing())
  // Every route after this needs Redis, where sessions are kept, when it is used
  app.use(setUpStoreCheck(services.redis))
  // Every route after this needs someone signed in. See server/signIn
  app.use(setUpSignIn(services))

  app.use(routes(services))

  app.use((_req, _res, next) => next(createError(404, 'Not found')))
  app.use(errorHandler(config.production))

  return app
}
