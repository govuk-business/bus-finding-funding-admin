import type { NextFunction, Request, Response } from 'express'
import type { HttpError } from 'http-errors'
import logger from '../logger'

function statusOf(error: unknown): number {
  const status = error instanceof Error ? (error as Partial<HttpError>).status : undefined
  return typeof status === 'number' && status >= 400 && status < 600 ? status : 500
}

export default function createErrorHandler(production: boolean) {
  return (error: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    const status = statusOf(error)

    // The address is not logged, because it can hold something a person typed
    if (status >= 500) {
      logger.error({ err: error }, 'Error handling a request')
    } else if (status !== 404) {
      logger.warn({ err: error }, `A request was refused with status ${status}`)
    }

    // Nothing is passed on to Express, because it would write the error's message to the logs.
    // Too late to send an error page, so the connection is closed
    if (res.headersSent) {
      res.destroy()
      return
    }

    res.status(status)
    const details = !production && error instanceof Error ? { message: error.message, stack: error.stack } : undefined
    res.render(
      status === 404 ? 'pages/pageNotFound' : 'pages/error',
      { status, error: details },
      (renderError: Error | null, html?: string) => {
        if (renderError) {
          logger.error({ err: renderError }, 'Error showing the error page')
          res.type('text/plain').send('Sorry, there is a problem with the service')
          return
        }
        res.send(html)
      },
    )
  }
}
