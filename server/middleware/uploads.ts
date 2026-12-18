import type { Request, RequestHandler } from 'express'
import createError from 'http-errors'
import multer from 'multer'

/**
 * Forms that send a file. A form with a file can only be read once the person is known, so its form token is checked
 * after sign-in, not before as for every other form. So only these pages take a file, and every other page refuses one,
 * which keeps that check in place for the sign-in pages.
 */
export const UPLOAD_PATHS: ReadonlySet<string> = new Set(['/workbook'])

/** The name of the file field in each upload form */
export const FILE_FIELD = 'file'

/** Far more than the funding workbook needs */
export const MOST_UPLOAD_BYTES = 10 * 1024 * 1024

export function isFileUpload(req: Request): boolean {
  return req.method === 'POST' && /^multipart\/form-data\b/i.test(req.headers['content-type'] ?? '')
}

/** Refuses a form with a file on any page but those in UPLOAD_PATHS. Comes before the form token is checked */
export function refuseUploadsElsewhere(): RequestHandler {
  return (req, _res, next) => {
    if (isFileUpload(req) && !UPLOAD_PATHS.has(req.path)) {
      next(createError(415, 'This page does not take a file'))
      return
    }
    next()
  }
}

/**
 * Reads a form with a file into memory, then checks its form token with `checkFormToken`. Comes after sign-in, so a
 * file is only read for someone signed in with the change level. A file that is too large is not read, and the page
 * is told so in `res.locals.uploadTooLarge`.
 */
export function readUploads(checkFormToken: RequestHandler): RequestHandler {
  const parse = multer({
    storage: multer.memoryStorage(),
    // So that a file name such as "Funding — £.xlsx" is read as it was written
    defParamCharset: 'utf8',
    limits: { fileSize: MOST_UPLOAD_BYTES, files: 1, fields: 5, fieldSize: 1024, parts: 6 },
  }).single(FILE_FIELD)

  return (req, res, next) => {
    if (!isFileUpload(req)) {
      next()
      return
    }
    if (res.locals.user?.level !== 'change') {
      next(createError(403, 'This needs the change level'))
      return
    }
    // multer keeps the request's context, which holds who is signed in: see server/signIn/changedBy.test.ts
    parse(req, res, (err?: unknown) => {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.locals.uploadTooLarge = true

        req.file = undefined
      } else if (err) {
        next(createError(400, 'The form could not be read'))
        return
      }
      checkFormToken(req, res, next)
    })
  }
}
