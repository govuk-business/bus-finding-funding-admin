import { Router, type Request, type Response } from 'express'
import { draftShown, foundShown } from '../checks/display'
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
import type { FieldError, FormValues } from '../schemes/form'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import { ID } from './checks'
import { ALREADY_USED, formPage, sentValues } from './schemeForm'

const NO_ANSWER = 'Still to be answered'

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
  saved?: boolean
  /** The draft changed while the person was working on it, with the saved answers that are not what they entered */
  changed?: ReturnType<typeof savedDifferently>
}

/**
 * Pages to review a draft: the questions of the form that adds a scheme, with what the validator found beside each, then
 * a page to check the scheme as it stands. A person's answers are kept by the validator, with the draft, so that a review
 * can be left and picked up again by anyone. Nothing here publishes a scheme. Only the change level can see these pages.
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
    { values, errors = [], saved = false, changed }: ReviewPage,
    status = 200,
  ) => {
    const page = formPage({ lists, values, errors })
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

  router.get('/drafts/:id/review/check', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const draft = await draftFor(req, res)
    if (!draft) return
    const lists = await fundingData.getLists()
    const scheme = schemeFrom(draft)
    const needed: Needed[] = stillNeeded(draft, lists)
    // The API refuses an ID it has already, so say so before the draft is approved
    if (typeof scheme.id === 'string' && scheme.id && (await fundingData.getScheme(scheme.id))) {
      needed.unshift({ property: 'id', href: '#id', text: ALREADY_USED })
    }
    // A blank says something in a published scheme, such as "No deadline", so one with no answer must not look like it
    const waiting = new Set(needed.map(({ property }) => LABELS[property]))
    res.render('pages/checks/checkReview', {
      draft: draftShown(draft, lists),
      id: scheme.id || NO_ANSWER,
      type: scheme.type ? nameOf('fundingTypes', String(scheme.type), lists) : NO_ANSWER,
      rows: schemeRows(scheme, lists)
        .filter(row => row.label !== LABELS.type)
        .map(row => (waiting.has(row.label) ? { ...row, lines: [NO_ANSWER] } : row)),
      needed: needed.map(({ href, text }) => ({ href: `${reviewAddress(draft)}${href}`, text })),
    })
  })

  return router
}
