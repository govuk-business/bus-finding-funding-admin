import express, { type Request, type Response, Router } from 'express'
import session, { type Store } from 'express-session'
import { csrfSync } from 'csrf-sync'
import logger from '../../logger'
import config from '../config'
import { isFileUpload, readUploads, refuseUploadsElsewhere } from '../middleware/uploads'
import { setChangedBy } from '../utils/requestContext'
import Challenges from './challenges'
import { addressFingerprint, fingerprint, makeCode, sameFingerprint } from './codes'
import type { Notify } from './notify'
import RateLimit from './rateLimit'
import { isEmailAddress, normaliseEmail, type StaffList } from './staffList'

const MINUTE = 60 * 1000
const CODE_LIFETIME = 10 * MINUTE
const WRONG_CODES_ALLOWED = 5
const SIGNED_IN_FOR = 8 * 60 * MINUTE
// A session that has not signed in is kept only for as long as it needs to finish signing in
const ANONYMOUS_SESSION_FOR = 30 * MINUTE
const COOKIE = 'funding-admin.session'

/**
 * Only a path on this website, so that nobody can make a link that leads somewhere else after signing in. Not `//` or
 * `/\`, which a browser reads as another website, and no control characters.
 */
export function safeReturnUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2000 || !/^\/(?![/\\])/.test(value)) {
    return '/'
  }
  return [...value].every(character => character > '\u001f' && character !== '\u007f') ? value : '/'
}

export interface SignInServices {
  staffList: StaffList
  notify: Notify
  /** Redis when it is deployed, or memory on a laptop. See server/services/index.ts */
  sessionStore: Store
}

/**
 * Signing in with a code sent by email, as decided in application ADR-009. Everything about who the person is stays in
 * this folder. Pages ask only `res.locals.user`, with its `ref` and `level`, so that a sign-in service can replace this on
 * AWS without changing them.
 *
 * Sessions are kept in Redis when it is deployed, so a person stays signed in when the website restarts, and every
 * copy of it knows them. A session holds the person's reference and a fingerprint of their address, never the address.
 * Codes and limits are kept in memory, each with a limit on its size: they last minutes, and a sign-in service replaces
 * them on AWS. The list is read on every request, so a person taken off it loses access at once.
 */
export default function setUpSignIn({ staffList, notify, sessionStore: store }: SignInServices): Router {
  const router = express.Router()
  const { sessionSecret } = config.signIn
  const cookie = { httpOnly: true, sameSite: 'lax' as const, secure: config.httpsOnly }

  const challenges = new Challenges()

  router.use(
    session({
      store,
      name: COOKIE,
      secret: sessionSecret,
      resave: false,
      // A visitor only gets a session when a page with a form is shown to them
      saveUninitialized: false,
      rolling: false,
      cookie: { ...cookie, maxAge: ANONYMOUS_SESSION_FOR },
    }),
  )

  // Every form carries a token that only this session knows, so that another website cannot send it in a person's name
  const { csrfSynchronisedProtection, generateToken } = csrfSync({
    // eslint-disable-next-line no-underscore-dangle
    getTokenFromRequest: req => (req.body as Record<string, unknown> | undefined)?._csrf as string | undefined,
  })
  // A form with a file is only read once the person is known, so its token is checked after sign-in, below. Only the
  // pages that take a file accept one: see server/middleware/uploads.ts
  router.use(refuseUploadsElsewhere())
  router.use((req, res, next) => (isFileUpload(req) ? next() : csrfSynchronisedProtection(req, res, next)))
  const withFormToken = (req: Request, res: Response) => {
    // Made here, not by the check, so that a page sent a file also has it: that check comes later
    res.locals.csrfToken = generateToken(req)
  }

  // For each address, and for each visitor, so that nobody can fill an inbox or try codes without end
  const codesForAddress = new RateLimit(3, 15 * MINUTE, sessionSecret)
  const codesForVisitor = new RateLimit(10, 15 * MINUTE, sessionSecret)

  const showEmailPage = (req: Request, res: Response, status: number, values: Record<string, unknown>) => {
    withFormToken(req, res)
    res.status(status).render('pages/signIn/email', values)
  }

  router.get('/sign-in', (req, res) => {
    showEmailPage(req, res, 200, {
      signedOut: req.query.signedOut === 'true',
      returnUrl: safeReturnUrl(req.query.returnUrl),
    })
  })

  router.post('/sign-in', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const sent = typeof body.email === 'string' ? body.email : ''
    const returnUrl = safeReturnUrl(body.returnUrl)
    const email = normaliseEmail(sent)
    if (!isEmailAddress(email)) {
      showEmailPage(req, res, 400, {
        email: sent,
        returnUrl,
        emailError: 'Enter your work email address, like name@dsit.gov.uk',
      })
      return
    }
    if (!codesForVisitor.take(req.ip ?? 'unknown') || !codesForAddress.take(email)) {
      logger.warn('A sign-in code was refused, because too many were asked for')
      showEmailPage(req, res, 429, {
        email: sent,
        returnUrl,
        emailError: 'You have asked for too many codes. Wait 15 minutes and try again',
      })
      return
    }

    // The same answer, as quickly, whether or not the address is on the list. A code is made either way, but only sent
    // to someone on the list, and the email is not waited for
    const member = staffList.find(email)
    const code = makeCode()
    challenges.set(req.sessionID, {
      email,
      code: fingerprint(sessionSecret, code),
      expiresAt: Date.now() + CODE_LIFETIME,
      wrongTries: 0,
      returnUrl,
    })
    // So that the session lasts as long as the code
    req.session.cookie.maxAge = ANONYMOUS_SESSION_FOR
    if (member) {
      logger.info({ 'user.id': member.ref }, 'A sign-in code was asked for')
      notify
        .sendSignInCode(member.email, code)
        .catch(err => logger.error({ err, 'user.id': member.ref }, 'The sign-in code could not be sent'))
    } else {
      logger.info('A sign-in code was asked for an address that is not on the list')
    }
    res.redirect('/sign-in/code')
  })

  const showCodePage = (req: Request, res: Response, email: string, status = 200, codeError?: string) => {
    withFormToken(req, res)
    res.status(status).render('pages/signIn/code', { email, codeError })
  }

  router.get('/sign-in/code', (req, res) => {
    const challenge = challenges.get(req.sessionID)
    if (!challenge) {
      res.redirect('/sign-in')
      return
    }
    showCodePage(req, res, challenge.email)
  })

  router.post('/sign-in/code', (req, res, next) => {
    // Everything up to the new session is done at once, so that no other request can come in between
    const challenge = challenges.get(req.sessionID)
    if (!challenge) {
      res.redirect('/sign-in')
      return
    }
    const member = staffList.find(challenge.email)
    const who = member ? { 'user.id': member.ref } : {}
    const body = (req.body ?? {}) as Record<string, unknown>
    const sent = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : ''

    if (Date.now() > challenge.expiresAt) {
      challenges.delete(req.sessionID)
      logger.warn(who, 'A sign-in code was used after it had stopped working')
      showEmailPage(req, res, 400, { codeExpired: true, returnUrl: challenge.returnUrl })
      return
    }
    if (!/^\d{6}$/.test(sent) || !sameFingerprint(fingerprint(sessionSecret, sent), challenge.code) || !member) {
      challenge.wrongTries += 1
      logger.warn(who, 'A wrong sign-in code was entered')
      if (challenge.wrongTries >= WRONG_CODES_ALLOWED) {
        challenges.delete(req.sessionID)
        logger.warn(who, 'A sign-in code stopped working, because of too many wrong tries')
        showEmailPage(req, res, 400, { codeExpired: true, returnUrl: challenge.returnUrl })
        return
      }
      showCodePage(req, res, challenge.email, 400, 'The code is not right. Check the email and try again')
      return
    }

    // The code works once
    challenges.delete(req.sessionID)
    // A new session, so that one started by someone else before signing in cannot be used afterwards
    req.session.regenerate(err => {
      if (err) {
        next(err)
        return
      }
      req.session.signedIn = {
        ref: member.ref,
        address: addressFingerprint(sessionSecret, member.email),
        at: Date.now(),
      }
      req.session.cookie.maxAge = SIGNED_IN_FOR
      logger.info({ 'user.id': member.ref }, 'Signed in')
      req.session.save(saveErr => (saveErr ? next(saveErr) : res.redirect(challenge.returnUrl)))
    })
  })

  // A form, so that another website cannot sign a person out, and a browser cannot do it by fetching a link early
  router.post('/sign-out', (req, res, next) => {
    const ref = req.session.signedIn?.ref
    challenges.delete(req.sessionID)
    req.session.destroy(err => {
      if (err) {
        next(err)
        return
      }
      if (ref) {
        logger.info({ 'user.id': ref }, 'Signed out')
      }
      res.clearCookie(COOKIE, cookie)
      res.redirect('/sign-in?signedOut=true')
    })
  })

  // Every other page needs someone signed in, who is still on the list, within eight hours of signing in
  router.use((req, res, next) => {
    const { signedIn } = req.session
    const member = signedIn ? staffList.findByRef(signedIn.ref) : undefined
    if (
      signedIn &&
      member &&
      typeof signedIn.address === 'string' &&
      sameFingerprint(addressFingerprint(sessionSecret, member.email), signedIn.address) &&
      Date.now() - signedIn.at < SIGNED_IN_FOR
    ) {
      // The level comes from the list, not the session
      res.locals.user = { ref: member.ref, level: member.level }
      // For the funding data API module only, to send with a change. Pages never see it
      setChangedBy(member.email)
      withFormToken(req, res)
      next()
      return
    }
    if (signedIn) {
      logger.info(
        { 'user.id': signedIn.ref },
        'A sign-in ended, because it was too old or the person is not on the list',
      )
      delete req.session.signedIn
    }
    // The page to go back to is in the address, so that a visitor who never signs in is not given a session
    const returnUrl = req.method === 'GET' ? safeReturnUrl(req.originalUrl) : '/'
    res.redirect(returnUrl === '/' ? '/sign-in' : `/sign-in?returnUrl=${encodeURIComponent(returnUrl)}`)
  })

  // Only for someone signed in with the change level
  router.use(readUploads(csrfSynchronisedProtection))

  return router
}
