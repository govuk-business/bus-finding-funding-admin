import { createHmac, scrypt as scryptCallback } from 'node:crypto'
import { promisify } from 'node:util'
import express, { Router } from 'express'
import logger from '../../logger'
import config from '../config'
import { readCookie, safeEqual } from '../utils/cookies'

const cookieName = 'site-password'
const cookieMaxAge = 8 * 60 * 60 * 1000

const scrypt = promisify(scryptCallback) as (password: string, salt: string, length: number) => Promise<Buffer>

/**
 * What the cookie holds: a signature made with a key that comes from the password, and not the password or a hash of
 * it. scrypt is slow on purpose, so the password cannot be guessed quickly from a copied cookie.
 */
async function signatureFor(password: string): Promise<string> {
  const key = await scrypt(password, cookieName, 32)
  return createHmac('sha256', key).update('signed-in').digest('hex')
}

/** Only a path on this website, so that nobody can make a link that leads somewhere else after the password */
function safeReturnUrl(value: unknown): string {
  return typeof value === 'string' && /^\/(?![/\\])[^\t\r\n]*$/.test(value) ? value : '/'
}

/**
 * Asks for one shared password before showing any page. It only keeps the public out until staff can sign in, which
 * replaces it (FF-241). Changing the password makes everyone enter the new one.
 */
export default function setUpSitePassword(): Router {
  const router = express.Router()
  const { sitePassword } = config

  if (!sitePassword) {
    // The website does not start in production without a password: see server/config.ts
    logger.warn('SITE_PASSWORD is not set, so the website does not ask for a password')
    return router
  }

  // Worked out once, when the website starts
  const expected = signatureFor(sitePassword)

  router.get('/password', (req, res) => {
    res.render('pages/password', { returnUrl: safeReturnUrl(req.query.returnUrl) })
  })

  router.post('/password', async (req, res) => {
    const { password, returnUrl: sentReturnUrl } = (req.body ?? {}) as Record<string, unknown>
    const returnUrl = safeReturnUrl(sentReturnUrl)
    const attempt = await signatureFor(typeof password === 'string' ? password : '')

    if (!safeEqual(attempt, await expected)) {
      logger.warn('A wrong password was entered')
      res.status(401).render('pages/password', { returnUrl, passwordIsWrong: true })
      return
    }

    res.cookie(cookieName, attempt, {
      maxAge: cookieMaxAge,
      httpOnly: true,
      sameSite: 'lax',
      secure: config.httpsOnly,
    })
    res.redirect(returnUrl)
  })

  router.use(async (req, res, next) => {
    if (safeEqual(readCookie(req, cookieName), await expected)) {
      next()
      return
    }
    res.redirect(`/password?returnUrl=${encodeURIComponent(req.originalUrl)}`)
  })

  return router
}
