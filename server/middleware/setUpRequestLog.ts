import { randomUUID } from 'node:crypto'
import express, { Request, Response, Router } from 'express'
import logger from '../../logger'
import { withRequestId } from '../utils/requestContext'

const headerName = 'X-Request-Id'

// Only a plain identifier is used, so nobody can write into the logs through the header
const plainId = /^[A-Za-z0-9._-]{1,128}$/

const healthChecks = ['/health', '/info', '/ping']

/**
 * Logs one line for each request, with its identifier, method, page, status and how long it took, as agreed in
 * application ADR-007.
 *
 * The page is logged as its route, such as `/schemes/:id`, and never the address as sent, because an address can hold
 * something a person typed. A request that ended before reaching a page is logged as "(no page)". The query string and
 * the visitor's IP address are never logged.
 *
 * `req.baseUrl` is not used, because it holds the address as sent. So give a route its whole address, and do not mount
 * a router at part of one, or the log will show only the rest.
 */
export default function setUpRequestLog(): Router {
  const router = express.Router()

  router.use((req, res, next) => {
    const sent = req.get(headerName)
    const id = sent !== undefined && plainId.test(sent) ? sent : randomUUID()
    const started = process.hrtime.bigint()

    res.set(headerName, id)
    req.id = id

    res.once('close', () => withRequestId(id, () => logRequest(req, res, process.hrtime.bigint() - started)))

    withRequestId(id, next)
  })

  return router
}

function logRequest(req: Request, res: Response, duration: bigint): void {
  // A request the visitor gave up on has no status
  const finished = res.writableFinished
  const [address = ''] = req.originalUrl.split('?')

  // Files and health checks are only logged when they fail
  if (finished && res.statusCode < 400 && (address.startsWith('/assets/') || healthChecks.includes(address))) return

  const page = typeof req.route?.path === 'string' ? req.route.path : '(no page)'
  const outcome = finished ? res.statusCode : 'aborted'

  logger.info(
    {
      'http.request.method': req.method,
      'url.path': page,
      'http.response.status_code': finished ? res.statusCode : undefined,
      'event.outcome': finished ? undefined : 'unknown',
      'event.duration': Number(duration),
    },
    `${req.method} ${page} ${outcome} in ${Math.round(Number(duration) / 1e6)} ms`,
  )
}
