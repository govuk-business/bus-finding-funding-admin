import express, { Router } from 'express'
import createError from 'http-errors'
import config from '../config'

const plainHost = /^[A-Za-z0-9.-]+(:\d+)?$/

/**
 * Sends plain HTTP requests to HTTPS. HTTPS ends at Heroku's router, or at the load balancer on AWS, which says in a
 * header how the request arrived.
 */
export default function setUpHttpsRedirect(): Router {
  const router = express.Router()

  if (config.httpsOnly) {
    router.use((req, res, next) => {
      const { host } = req.headers
      if (req.secure) {
        next()
      } else if (host === undefined || !plainHost.test(host)) {
        next(createError(400, 'No address to send the request to'))
      } else {
        res.redirect(301, `https://${host}${req.originalUrl}`)
      }
    })
  }

  return router
}
