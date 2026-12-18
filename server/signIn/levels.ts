import type { RequestHandler } from 'express'
import createError from 'http-errors'
import type { Level } from './staffList'

/** A check that says which level a page needs. Every page must start with one: see routes/index.test.ts */
export type LevelCheck = RequestHandler & { level: Level }

/**
 * Lets the request through only if the person signed in has this level. Checked on the server for every request,
 * because hiding a link or a button is not enough.
 */
export function needs(level: Level): LevelCheck {
  const check: RequestHandler = (_req, res, next) => {
    const { user } = res.locals
    if (!user) {
      next(createError(401, 'Not signed in'))
    } else if (level === 'change' && user.level !== 'change') {
      next(createError(403, 'This needs the change level'))
    } else {
      next()
    }
  }
  return Object.assign(check, { level })
}
