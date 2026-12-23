import { Router, type Request, type Response } from 'express'
import { draftName, draftShown, foundShown } from '../checks/display'
import publish, { type Approved } from '../checks/publishing'
import {
  answersFrom,
  blankBoxes,
  formForLatest,
  reviewValues,
  savedDifferently,
  schemeFrom,
  stillNeeded,
  unclearQuestions,
  type Needed,
} from '../checks/review'
import type { Lists } from '../data/fundingData/types'
import type { Draft } from '../data/validator/types'
import type { Validator } from '../data/validator/validator'
import ValidatorError from '../data/validator/validatorError'
import { LABELS, nameOf, schemeRows } from '../schemes/display'
import { fieldErrors, idProblem, type FieldError, type FormValues } from '../schemes/form'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import { ID } from './checks'
import { ALREADY_USED, formPage, sentValues } from './schemeForm'

const NO_ANSWER = 'Still to be answered'

/** The longest reason for rejecting a draft. The validator takes no more */
const LONGEST_REASON = 500

/** What the form was given when it was opened, which it sends back, or undefined if that cannot be read */
function givenIn(values: FormValues): FormValues | undefined {
  try {
    const given: unknown = JSON.parse(String(values.given))
    return given && typeof given === 'object' ? sentValues(given as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

interface ReviewPage {
  values: FormValues
  errors?: FieldError[]
  /** Problems the funding data API found that are about no question */
  others?: string[]
  saved?: boolean
  /** The draft changed while the person was working on it, with the saved answers that are not what they entered */
  changed?: ReturnType<typeof savedDifferently>
}

/**
 * Pages to review a draft: the questions of the form that adds a scheme, with what the validator found beside each, then
 * a page to check the scheme as it stands and approve it, and one to reject it. A person's answers are kept by the
 * validator, with the draft, so that a review can be left and picked up again by anyone. An approved draft is published
 * through the funding data API: see publishing.ts. Only the change level can see these pages.
 */
export default function draftReviewRoutes(validator: Validator, { fundingData }: Services): Router {
  const router = Router()

  const reviewAddress = (draft: Draft) => `/drafts/${draft.id}/review`

  /** The draft to review, or undefined once the answer has been sent, because there is none or it has been decided */
  const draftFor = async (req: Request<{ id: string }>, res: Response): Promise<Draft | undefined> => {
    const draft = ID.test(req.params.id) ? await validator.getDraft(req.params.id) : undefined
    if (draft?.state === 'waiting-for-review') return draft
    if (draft) res.redirect(303, `/drafts/${draft.id}`)
    else res.status(404).render('pages/pageNotFound')
    return undefined
  }

  const showReview = (
    res: Response,
    draft: Draft,
    lists: Lists,
    { values, errors = [], others = [], saved = false, changed }: ReviewPage,
    status = 200,
  ) => {
    const page = formPage({ lists, values, errors, others })
    res.status(status).render('pages/checks/review', {
      ...page,
      values: { ...page.values, blank: [values.blank ?? []].flat() },
      draft: draftShown(draft, lists),
      version: draft.version,
      given: JSON.stringify(reviewValues(draft, lists)),
      review: {
        items: foundShown(draft, lists),
        blanks: blankBoxes(draft),
        unclear: unclearQuestions(draft),
      },
      saved,
      changed,
    })
  }

  router.get('/drafts/:id/review', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (!draft) return
    const saved = req.session.draftSaved === draft.id
    if (saved) delete req.session.draftSaved
    const lists = await fundingData.getLists()
    showReview(res, draft, lists, { values: reviewValues(draft, lists), saved })
  })

  router.post('/drafts/:id/review', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (!draft) return
    const lists = await fundingData.getLists()
    const values = sentValues(req.body)
    // The answers were given for the draft as it was. The latest is shown, with what the person changed still in the form
    const showChanged = (latest: Draft) => {
      const form = formForLatest(values, givenIn(values), latest, lists)
      const { answers } = answersFrom(form, latest, lists)
      showReview(res, latest, lists, { values: form, changed: savedDifferently(latest, answers, lists) }, 409)
    }
    if (values.version !== String(draft.version)) {
      showChanged(draft)
      return
    }
    const { answers, errors } = answersFrom(values, draft, lists)
    if (errors.length) {
      showReview(res, draft, lists, { values, errors }, 400)
      return
    }
    try {
      await validator.saveAnswers(draft.id, draft.version, answers)
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'changed') {
        const latest = await draftFor(req, res)
        if (latest) showChanged(latest)
        return
      }
      throw error
    }
    if (values.next === 'check') {
      res.redirect(303, `${reviewAddress(draft)}/check`)
      return
    }
    req.session.draftSaved = draft.id
    res.redirect(303, reviewAddress(draft))
  })

  /** What must still be answered before the draft can be approved */
  const neededFor = async (draft: Draft, lists: Lists): Promise<Needed[]> => {
    const { id } = schemeFrom(draft)
    const needed: Needed[] = stillNeeded(draft, lists)
    // The API refuses an ID it has already, so say so before the draft is approved
    if (typeof id === 'string' && !idProblem(id) && (await fundingData.getScheme(id))) {
      needed.unshift({ property: 'id', href: '#id', text: ALREADY_USED })
    }
    return needed
  }

  const showCheck = (
    res: Response,
    draft: Draft,
    lists: Lists,
    needed: Needed[],
    { changed = false, status = 200 }: { changed?: boolean; status?: number } = {},
  ) => {
    const scheme = schemeFrom(draft)
    // A blank says something in a published scheme, such as "No deadline", so one with no answer must not look like it
    const waiting = new Set(needed.map(({ property }) => LABELS[property]))
    res.status(status).render('pages/checks/checkReview', {
      draft: draftShown(draft, lists),
      version: draft.version,
      changed,
      id: scheme.id || NO_ANSWER,
      type: scheme.type ? nameOf('fundingTypes', String(scheme.type), lists) : NO_ANSWER,
      rows: schemeRows(scheme, lists)
        .filter(row => row.label !== LABELS.type)
        .map(row => (waiting.has(row.label) ? { ...row, lines: [NO_ANSWER] } : row)),
      needed: needed.map(({ href, text }) => ({ href: `${reviewAddress(draft)}${href}`, text })),
    })
  }

  router.get('/drafts/:id/review/check', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (!draft) return
    const lists = await fundingData.getLists()
    showCheck(res, draft, lists, await neededFor(draft, lists))
  })

  /** Publishes a draft that has been approved, and answers with what came of it */
  const publishAndShow = async (req: Request<{ id: string }>, res: Response, approved: Approved) => {
    const { draft, schemeId } = approved
    const outcome = await publish(approved, validator, fundingData)
    if (outcome.kind === 'published') {
      req.session.schemeAdded = schemeId
      res.redirect(303, `/schemes/${encodeURIComponent(schemeId)}`)
      return
    }
    if (outcome.kind === 'not-known') {
      // Its page says that it is being published, and offers to finish
      res.redirect(303, `/drafts/${draft.id}`)
      return
    }
    // Refused, so it can be changed again: each problem is shown beside its question
    const latest = await draftFor(req, res)
    if (!latest) return
    const lists = await fundingData.getLists()
    const found =
      outcome.kind === 'id-used'
        ? { errors: [{ href: '#id', text: ALREADY_USED }], others: [] }
        : fieldErrors(outcome.problems, true)
    const status = outcome.kind === 'id-used' ? 409 : 400
    showReview(res, latest, lists, { values: reviewValues(latest, lists), ...found }, status)
  }

  router.post('/drafts/:id/approve', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (!draft) return
    const lists = await fundingData.getLists()
    // What the person saw is not what would be published, so they look again before they approve it
    const showChanged = async (latest: Draft) =>
      showCheck(res, latest, lists, await neededFor(latest, lists), { changed: true, status: 409 })
    if ((req.body as { version?: unknown }).version !== String(draft.version)) {
      await showChanged(draft)
      return
    }
    const needed = await neededFor(draft, lists)
    if (needed.length) {
      showCheck(res, draft, lists, needed, { status: 400 })
      return
    }
    const schemeId = String(schemeFrom(draft).id)
    let version: number
    try {
      version = await validator.approveDraft(draft.id, draft.version, schemeId, res.locals.user!.ref)
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'changed') {
        const latest = await draftFor(req, res)
        if (latest) await showChanged(latest)
        return
      }
      if (error instanceof ValidatorError && error.kind === 'not-allowed') {
        const errors = [{ href: '#id', text: error.detail ?? ALREADY_USED }]
        showReview(res, draft, lists, { values: reviewValues(draft, lists), errors }, 400)
        return
      }
      throw error
    }
    await publishAndShow(req, res, { draft, schemeId, version })
  })

  router.post('/drafts/:id/publish', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = ID.test(req.params.id) ? await validator.getDraft(req.params.id) : undefined
    if (!draft) {
      res.status(404).render('pages/pageNotFound')
      return
    }
    const schemeId = draft.decision?.schemeId
    if (draft.state !== 'being-published' || !schemeId) {
      res.redirect(303, `/drafts/${draft.id}`)
      return
    }
    await publishAndShow(req, res, { draft, schemeId, version: draft.version })
  })

  // It needs nothing from the funding data API, so a draft can be rejected when that is down
  const showReject = (
    res: Response,
    draft: Draft,
    { reason = '', errors = [], changed = false }: { reason?: string; errors?: FieldError[]; changed?: boolean } = {},
    status = 200,
  ) => {
    res.status(status).render('pages/checks/reject', {
      draft: { id: draft.id, name: draftName(draft) },
      version: draft.version,
      longestReason: LONGEST_REASON,
      reason,
      errors,
      changed,
    })
  }

  router.get('/drafts/:id/reject', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (draft) showReject(res, draft)
  })

  router.post('/drafts/:id/reject', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (!draft) return
    const sent = req.body as { version?: unknown; reason?: unknown }
    // A browser sends a new line as two characters, which would count twice
    const reason = typeof sent.reason === 'string' ? sent.reason.replace(/\r\n?/g, '\n').trim() : ''
    if (sent.version !== String(draft.version)) {
      showReject(res, draft, { reason, changed: true }, 409)
      return
    }
    if (!reason || reason.length > LONGEST_REASON) {
      const text = reason ? `Enter a reason of ${LONGEST_REASON} characters or fewer` : 'Enter why you are rejecting it'
      showReject(res, draft, { reason, errors: [{ href: '#reason', text }] }, 400)
      return
    }
    try {
      await validator.rejectDraft(draft.id, draft.version, reason, res.locals.user!.ref)
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'changed') {
        const latest = await draftFor(req, res)
        if (latest) showReject(res, latest, { reason, changed: true }, 409)
        return
      }
      if (error instanceof ValidatorError && error.kind === 'not-allowed') {
        const text = error.detail ?? 'The validator would not take this reason'
        showReject(res, draft, { reason, errors: [{ href: '#reason', text }] }, 400)
        return
      }
      throw error
    }
    res.redirect(303, `/drafts/${draft.id}`)
  })

  return router
}
