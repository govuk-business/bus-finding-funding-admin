import crypto from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import express, { NextFunction, Request, Response, Router } from 'express'
import helmet from 'helmet'
import config from '../config'

const nonce = (_req: IncomingMessage, res: ServerResponse) => `'nonce-${(res as Response).locals.cspNonce}'`

export default function setUpWebSecurity(): Router {
  const router = express.Router()

  // Secure code best practice - see:
  // 1. https://expressjs.com/en/advanced/best-practice-security.html,
  // 2. https://www.npmjs.com/package/helmet
  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.locals.cspNonce = crypto.randomBytes(16).toString('hex')
    next()
  })
  router.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          // The nonce lets a page use a script or a style that has the `cspNonce` local, e.g. in a Nunjucks template:
          // <script nonce="{{ cspNonce }}">
          // So only scripts we trust are loaded, and not anything injected into the page by an attacker.
          scriptSrc: ["'self'", nonce],
          styleSrc: ["'self'", nonce],
          fontSrc: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          ...(config.httpsOnly ? {} : { upgradeInsecureRequests: null }),
        },
      },
      crossOriginEmbedderPolicy: true,
      strictTransportSecurity: config.httpsOnly,
    }),
  )

  // Only for staff, so keep it out of search engines
  router.use((_req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow')
    next()
  })

  router.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n')
  })

  return router
}
