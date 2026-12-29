import { Router, type Request, type Response } from 'express'
import type { Services } from '../services'
import type { Validator } from '../data/validator/validator'
import ValidatorError from '../data/validator/validatorError'
import type { Check, Draft } from '../data/validator/types'
import isSecureAddress from '../checks/addresses'
import { canDeleteDraft, checkShown, draftName, draftShown } from '../checks/display'
import logger from '../../logger'
import type { FieldError } from '../schemes/form'
import { needs } from '../signIn/levels'
import pagination from '../utils/pagination'

/** The longest address that is taken. The validator takes no more */
const LONGEST_ADDRESS = 2048

/** The longest search that is taken. Written in an address it can be nine times as long, and a server takes only so much */
const LONGEST_SEARCH = 500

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

/** What is searched for in the list of checks, and which page of it. Anything that is not a page number is the first */
function listWanted(req: Request): { search: string; page: number } {
  const { q, page } = req.query
  // The validator refuses the character with code 0, which is in no text
  const search = typeof q === 'string' ? q.replaceAll('\0', '').trim().slice(0, LONGEST_SEARCH) : ''
  return { search, page: typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1 }
}

/** The address of a page of the list of checks, which keeps the search */
function listAddress(search: string, page: number): string {
  const query = new URLSearchParams({ ...(search && { q: search }), ...(page > 1 && { page: String(page) }) })
  return query.size ? `/checks?${query}` : '/checks'
}

/** How long to wait, in words, such as "12 minutes" */
function wait(seconds: number | undefined): string {
  const minutes = Math.max(1, Math.ceil((seconds ?? 3600) / 60))
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}

/**
 * Pages to ask the funding validator to check a page, see how checks are getting on, and read the draft built from
 * them, and delete those no longer wanted. Only added where the website has been told where the validator is (see services). Anyone signed in can see
 * checks and drafts. Asking for a check, and deleting, need the change level.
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

  /** The page that asks whether to delete a check or a draft, and says so if it could not be */
  const showDelete = (res: Response, what: { check: Check } | { draft: Draft }, problem?: string) => {
    const shown =
      'check' in what
        ? { check: checkShown(what.check) }
        : { draft: { ...what.draft, name: draftName(what.draft), rejected: what.draft.state === 'rejected' } }
    res.status(problem ? 409 : 200).render('pages/checks/delete', { ...shown, problem })
  }

  /**
   * Deletes it and goes back to the list, or gives the validator's reason if it would not. It is not looked up first: if
   * someone else has just deleted it, that is what this person wanted too
   */
  const deleteIt = async (req: Request, res: Response, what: 'check' | 'draft', id: string) => {
    try {
      const deleted = await (what === 'check' ? validator.deleteCheck(id) : validator.deleteDraft(id))
      // The validator keeps nothing of it, so this is the only record of who did it
      if (deleted) logger.info({ 'user.id': res.locals.user!.ref }, `Deleted a ${what}: ${id}`)
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'not-allowed') {
        return error.detail ?? 'The validator would not delete it'
      }
      throw error
    }
    req.session.justDeleted = what
    res.redirect(303, '/checks')
    return undefined
  }

  /** The check to delete, or undefined once the answer has been sent, because there is none or it cannot be */
  const checkToDelete = async (req: Request<{ id: string }>, res: Response): Promise<Check | undefined> => {
    const check = ID.test(req.params.id) ? await validator.getCheck(req.params.id) : undefined
    if (check?.state === 'could-not-be-checked') return check
    if (check) res.redirect(303, `/checks/${check.id}`)
    else notFound(res)
    return undefined
  }

  /** The draft to delete, or undefined once the answer has been sent, because there is none or it has been approved */
  const draftToDelete = async (req: Request<{ id: string }>, res: Response): Promise<Draft | undefined> => {
    const draft = ID.test(req.params.id) ? await validator.getDraft(req.params.id) : undefined
    if (draft && canDeleteDraft(draft.state)) return draft
    if (draft) res.redirect(303, `/drafts/${draft.id}`)
    else notFound(res)
    return undefined
  }

  router.get('/checks', needs('view'), async (req: Request, res: Response) => {
    const { search, page } = listWanted(req)
    const { checks, total, pages } = await validator.listChecks(search, page)
    // There can be fewer pages than when the link was made
    if (page > 1 && page > pages) {
      res.redirect(303, listAddress(search, Math.max(pages, 1)))
      return
    }
    // Said once, on the list shown after it is deleted
    const { justDeleted } = req.session
    if (justDeleted) delete req.session.justDeleted
    res.render('pages/checks/list', {
      checks: checks.map(checkShown),
      justDeleted,
      search,
      total,
      page,
      pages,
      pagination: pagination('Checks', page, pages, number => listAddress(search, number)),
    })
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

  router.get('/checks/:id/delete', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const check = await checkToDelete(req, res)
    if (check) showDelete(res, { check })
  })

  router.post('/checks/:id/delete', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    if (!ID.test(req.params.id)) {
      notFound(res)
      return
    }
    const problem = await deleteIt(req, res, 'check', req.params.id)
    if (!problem) return
    // As it is now, because it may have changed since the person was asked
    const check = await checkToDelete(req, res)
    if (check) showDelete(res, { check }, problem)
  })

  router.get('/drafts/:id/delete', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftToDelete(req, res)
    if (draft) showDelete(res, { draft })
  })

  router.post('/drafts/:id/delete', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    if (!ID.test(req.params.id)) {
      notFound(res)
      return
    }
    const problem = await deleteIt(req, res, 'draft', req.params.id)
    if (!problem) return
    // As it is now, because it may have changed since the person was asked
    const draft = await draftToDelete(req, res)
    if (draft) showDelete(res, { draft }, problem)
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
