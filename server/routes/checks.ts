import { Router, type Request, type Response } from 'express'
import type { Services } from '../services'
import type { Validator } from '../data/validator/validator'
import ValidatorError from '../data/validator/validatorError'
import type { Draft } from '../data/validator/types'
import isSecureAddress from '../checks/addresses'
import { checkShown, draftShown } from '../checks/display'
import type { FieldError } from '../schemes/form'
import { needs } from '../signIn/levels'

/** The longest address that is taken. The validator takes no more */
const LONGEST_ADDRESS = 2048

/** An ID as the validator writes one. Anything else cannot be a check or a draft */
export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** What is wrong with an address, before it is sent, or undefined if nothing is */
function addressProblem(address: string): string | undefined {
  if (!address) return 'Enter the address of the page'
  if (address.length > LONGEST_ADDRESS) return `Enter an address of ${LONGEST_ADDRESS} characters or fewer`
  if (!isSecureAddress(address)) {
    return 'Enter an address that starts with https://, such as https://www.example.org/growth-grant'
  }
  return undefined
}

/** How long to wait, in words, such as "12 minutes" */
function wait(seconds: number | undefined): string {
  const minutes = Math.max(1, Math.ceil((seconds ?? 3600) / 60))
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}

/**
 * Pages to ask the funding validator to check a page, see how checks are getting on, and read the draft built from
 * them. Only added where the website has been told where the validator is (see services). Anyone signed in can see
 * checks and drafts. Asking for a check needs the change level.
 */
export default function checkRoutes(validator: Validator, { fundingData }: Services): Router {
  const router = Router()

  const notFound = (res: Response) => {
    res.status(404).render('pages/pageNotFound')
  }

  /** The page that asks for an address: for a new draft, or for a further page of the draft given */
  const showAskPage = (res: Response, address: string, errors: FieldError[], status = 200, draft?: Draft) => {
    res.status(status).render('pages/checks/ask', {
      address,
      errors,
      errorFor: { address: errors[0]?.text },
      draftId: draft?.id,
    })
  }

  const ask = async (req: Request, res: Response, draft?: Draft) => {
    const sent = (req.body as { address?: unknown }).address
    const address = typeof sent === 'string' ? sent.trim() : ''
    const problem = addressProblem(address)
    if (problem) {
      showAskPage(res, address, [{ href: '#address', text: problem }], 400, draft)
      return
    }
    try {
      const check = await validator.askForCheck(address, res.locals.user!.ref, draft?.id)
      res.redirect(303, `/checks/${encodeURIComponent(check.id)}`)
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'not-allowed') {
        const text = error.detail ?? 'The validator will not check this address'
        showAskPage(res, address, [{ href: '#address', text }], 400, draft)
      } else if (error instanceof ValidatorError && error.kind === 'too-many') {
        const text = `You have asked for as many checks as you can in an hour. Try again in ${wait(error.retryAfterSeconds)}`
        showAskPage(res, address, [{ href: '#address', text }], 429, draft)
      } else {
        throw error
      }
    }
  }

  /** The draft asked for, or undefined once the answer has been sent, because there is none or it has been decided */
  const draftToAddTo = async (req: Request<{ id: string }>, res: Response): Promise<Draft | undefined> => {
    const draft = ID.test(req.params.id) ? await validator.getDraft(req.params.id) : undefined
    if (draft?.state === 'waiting-for-review') return draft
    if (draft) res.redirect(303, `/drafts/${draft.id}`)
    else notFound(res)
    return undefined
  }

  router.get('/checks', needs('view'), async (_req: Request, res: Response) => {
    const { checks } = await validator.listChecks()
    res.render('pages/checks/list', { checks: checks.map(checkShown) })
  })

  router.get('/checks/new', needs('change'), (_req: Request, res: Response) => {
    showAskPage(res, '', [])
  })

  router.post('/checks', needs('change'), (req: Request, res: Response) => ask(req, res))

  router.get('/drafts/:id/pages/new', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftToAddTo(req, res)
    if (draft) showAskPage(res, '', [], 200, draft)
  })

  router.post('/drafts/:id/pages', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftToAddTo(req, res)
    if (draft) await ask(req, res, draft)
  })

  router.get('/checks/:id', needs('view'), async (req: Request<{ id: string }>, res: Response) => {
    const check = ID.test(req.params.id) ? await validator.getCheck(req.params.id) : undefined
    if (!check) {
      notFound(res)
      return
    }
    res.render('pages/checks/check', { check: checkShown(check) })
  })

  router.get('/drafts/:id', needs('view'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = ID.test(req.params.id) ? await validator.getDraft(req.params.id) : undefined
    if (!draft) {
      notFound(res)
      return
    }
    res.render('pages/checks/draft', { draft: draftShown(draft, await fundingData.getLists()) })
  })

  return router
}
