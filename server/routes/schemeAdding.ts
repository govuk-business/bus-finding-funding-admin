import { randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import logger from '../../logger'
import FundingDataError from '../data/fundingData/fundingDataError'
import type { Lists } from '../data/fundingData/types'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import { nameOf, schemeRows } from '../schemes/display'
import { fieldErrors, newSchemeFrom, type FieldError, type FormValues } from '../schemes/form'
import { formPage } from './schemeForm'

/** How long an added scheme is remembered, so that a second press of the button does not try to add it again */
const REMEMBERED_FOR = 10 * 60 * 1000

/** What the person entered, without the form's token */
function sentValues(body: Record<string, unknown>): FormValues {
  const values: FormValues = {}
  Object.entries(body ?? {}).forEach(([name, value]) => {
    if (name === '_csrf') return
    if (typeof value === 'string') values[name] = value
    else if (Array.isArray(value)) values[name] = value.filter((item): item is string => typeof item === 'string')
  })
  return values
}

const ALREADY_USED = 'There is already a scheme with this ID, or there was one. Find it, or choose another ID'

/**
 * Pages to add a scheme: a form, a check page that shows the whole scheme, then the scheme is added. A scheme added
 * here is entered by hand. Only the change level can see these pages.
 */
export default function schemeAddingRoutes({ fundingData }: Services): Router {
  const router = Router()

  /**
   * The schemes being added or just added, by their check ID: the scheme's ID, when, and whether it has been added. See
   * the save button in schemeChanges.ts
   */
  const adding = new Map<string, { id: string; at: number; added: boolean }>()
  const forget = () => {
    const before = Date.now() - REMEMBERED_FOR
    adding.forEach((entry, checkId) => {
      if (entry.at < before) adding.delete(checkId)
    })
  }

  const showForm = (
    res: Response,
    lists: Lists,
    values: FormValues,
    errors: FieldError[] = [],
    others: string[] = [],
    status = 200,
  ) => {
    res.status(status).render('pages/schemes/change', {
      adding: true,
      scheme: { id: '', name: '', type: '' },
      ...formPage({ lists, values, errors, others }),
    })
  }

  router.get('/schemes/new', needs('change'), async (req: Request, res: Response) => {
    const lists = await fundingData.getLists()
    // Back from the check page: what the person entered
    const pending = req.session.schemeAdd
    showForm(res, lists, req.query.from === 'check' && pending ? pending.sent : {})
  })

  router.post('/schemes/new', needs('change'), async (req: Request, res: Response) => {
    const lists = await fundingData.getLists()
    const sent = sentValues(req.body)
    const { scheme, errors } = newSchemeFrom(sent, lists)
    if (scheme && (await fundingData.getScheme(scheme.id))) {
      errors.push({ href: '#id', text: ALREADY_USED })
    }
    if (!scheme || errors.length) {
      showForm(res, lists, sent, errors, [], 400)
      return
    }
    req.session.schemeAdd = { sent, scheme, checkId: randomUUID() }
    res.redirect(303, '/schemes/new/check')
  })

  router.get('/schemes/new/check', needs('change'), async (req: Request, res: Response) => {
    const pending = req.session.schemeAdd
    if (!pending) {
      res.redirect('/schemes/new')
      return
    }
    const lists = await fundingData.getLists()
    const { scheme } = pending
    res.render('pages/schemes/checkNew', {
      id: scheme.id,
      type: nameOf('fundingTypes', scheme.type, lists),
      sourceType: nameOf('sourceTypes', scheme.sourceType, lists),
      rows: schemeRows(scheme, lists),
      checkId: pending.checkId,
    })
  })

  router.post('/schemes/new/save', needs('change'), async (req: Request, res: Response) => {
    const pending = req.session.schemeAdd
    const checkId = (req.body as { check?: unknown })?.check
    // Already added, or being added, after a second press of the button. Its page is shown once it exists
    const already = typeof checkId === 'string' ? adding.get(checkId) : undefined
    if (already) {
      res.redirect(303, already.added ? `/schemes/${encodeURIComponent(already.id)}` : '/schemes')
      return
    }
    if (!pending) {
      res.redirect(303, '/schemes/new')
      return
    }
    // A check page for an earlier scheme, perhaps in another tab: show the one that is waiting instead
    if (checkId !== pending.checkId) {
      res.redirect(303, '/schemes/new/check')
      return
    }
    forget()
    const { id } = pending.scheme
    const entry = { id, at: Date.now(), added: false }
    adding.set(pending.checkId, entry)
    try {
      await fundingData.addScheme(pending.scheme)
    } catch (error) {
      adding.delete(pending.checkId)
      if (error instanceof FundingDataError && (error.kind === 'exists' || error.kind === 'problems')) {
        // Refused: the person changes it on the form, which makes a new one to check. Anything else can be tried again
        delete req.session.schemeAdd
        const lists = await fundingData.getLists()
        const found =
          error.kind === 'exists'
            ? { errors: [{ href: '#id', text: ALREADY_USED }], others: [] }
            : fieldErrors(error.problems, true)
        logger.info(`The funding data API refused a new scheme: ${error.kind}`)
        showForm(res, lists, pending.sent, found.errors, found.others, error.kind === 'exists' ? 409 : 400)
        return
      }
      throw error
    }
    entry.added = true
    delete req.session.schemeAdd
    req.session.schemeAdded = id
    res.redirect(303, `/schemes/${encodeURIComponent(id)}`)
  })

  return router
}
