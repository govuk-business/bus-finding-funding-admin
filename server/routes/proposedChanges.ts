import { randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import type { SessionData } from 'express-session'
import logger from '../../logger'
import { LONGEST_REASON, reasonFrom } from '../checks/rejection'
import FundingDataError from '../data/fundingData/fundingDataError'
import type { Lists, VersionedScheme } from '../data/fundingData/types'
import type { ProposedChange } from '../data/validator/types'
import type { Validator } from '../data/validator/validator'
import ValidatorError from '../data/validator/validatorError'
import { changeShown, itemsShown, summaryShown } from '../proposedChanges/display'
import {
  asksDate,
  asksPage,
  dateFrom,
  decisionErrors,
  decisionIn,
  isClosed,
  isToClose,
  withDecision,
} from '../proposedChanges/closing'
import { checkedOn, isAsked, isFilledIn, reviewForm, statusCheckedOn } from '../proposedChanges/review'
import { LABELS, shown, shownChanges } from '../schemes/display'
import {
  differing,
  errorsByField,
  fieldErrors,
  fromForm,
  onLatest,
  toForm,
  type FieldError,
  type FormValues,
} from '../schemes/form'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import PressedOnce from '../utils/pressedOnce'
import { today } from '../workbook/changes'
import { ID } from './checks'
import { formPage, givenIn, sentValues } from './schemeForm'

type IdRequest = Request<{ id: string }>
type Pending = NonNullable<SessionData['proposedChange']>
type NotRecorded = NonNullable<SessionData['proposedChangeNotRecorded']>

/** What a review is of, as it is now */
interface Reviewed {
  change: ProposedChange
  held: VersionedScheme
  lists: Lists
}

interface ReviewPage {
  /** What is in the form. Without it, what the form is given */
  values?: FormValues
  errors?: FieldError[]
  /** Problems the funding data API found that are about no question */
  others?: string[]
  /** The scheme or the proposed change is not as it was. Has what is published for each question that someone changed
   * there meanwhile, and that the form has a different answer to */
  changed?: Array<{ label: string; lines: string[] }>
}

/** The API's problems. One about something the review does not ask has no question to link to */
function problemsShown(problems: Parameters<typeof fieldErrors>[0]) {
  const { errors, others } = fieldErrors(problems)
  const notAsked = ({ href }: FieldError) => ['#checkedOn-day', '#sourceType'].includes(href)
  return {
    errors: errors.filter(error => !notAsked(error)),
    others: [...others, ...errors.filter(notAsked).map(({ text }) => text)],
  }
}

const hasPassed = (day: string | null | undefined) => !!day && day < today()

/** What the person entered, without what the form sends for itself */
function enteredIn(body: Record<string, unknown>): FormValues {
  const { given, published, version, schemeVersion, ...values } = sentValues(body)
  return { ...values, ...checkedOn(today()) }
}

/**
 * Pages to see the changes the funding validator proposes to published schemes, and to decide about each. A person reviews
 * one on the form that changes a scheme, checks what would change, and approves it. If the scheme's page has gone or its
 * closing date has passed, a short page first asks whether it has closed.
 *
 * Approving changes the scheme in the funding data API first, against the version the person was shown, and then tells
 * the validator. The API refuses a second change against the same version, so it cannot be made twice. If the validator
 * cannot be told, the proposed change stays on the list, and its page has a button to record the approval. A second
 * review would put back what the page says over anything the person had corrected.
 */
export default function proposedChangeRoutes(validator: Validator, { fundingData }: Services): Router {
  const router = Router()
  const approving = new PressedOnce()

  const addressOf = (id: string) => `/proposed-changes/${id}`

  const find = async (id: string) => (ID.test(id) ? validator.getProposedChange(id) : undefined)

  /** The change to decide about, or undefined once the answer has been sent, because there is none or it has ended */
  const waitingFor = async (req: IdRequest, res: Response): Promise<ProposedChange | undefined> => {
    const change = await find(req.params.id)
    if (change?.state === 'waiting-for-review') return change
    if (change) res.redirect(303, addressOf(change.id))
    else res.status(404).render('pages/pageNotFound')
    return undefined
  }

  /** As waitingFor, with its scheme. If that has been removed, there is nothing to approve, and its page says so */
  const reviewedFor = async (req: IdRequest, res: Response): Promise<Reviewed | undefined> => {
    const change = await waitingFor(req, res)
    if (!change) return undefined
    const [held, lists] = await Promise.all([fundingData.getScheme(change.schemeId), fundingData.getLists()])
    if (held) return { change, held, lists }
    res.redirect(303, addressOf(change.id))
    return undefined
  }

  const givenTo = ({ change, held, lists }: Reviewed) => reviewForm(change, held.scheme, lists, today())

  /** The form for the scheme as it is published, to compare with */
  const publishedForm = ({ held, lists }: Reviewed) => toForm(held.scheme, null, lists)

  const showReview = (
    res: Response,
    reviewed: Reviewed,
    { values, errors, others, changed }: ReviewPage = {},
    status = 200,
  ) => {
    const { change, held, lists } = reviewed
    const given = givenTo(reviewed)
    const items = itemsShown(change, held.scheme, lists)
    res.status(status).render('pages/proposedChanges/review', {
      ...formPage({ lists, values: values ?? given, errors, others }),
      change: changeShown(change),
      scheme: held.scheme,
      version: change.version,
      schemeVersion: held.version,
      given: JSON.stringify(given),
      published: JSON.stringify(publishedForm(reviewed)),
      review: {
        changing: true,
        items: Object.fromEntries(items.map(item => [item.name, item])),
        blanks: {},
        filledIn: items.filter(({ name }) => isFilledIn(change, held.scheme, name)),
        toDecide: items
          .filter(({ name }) => !isFilledIn(change, held.scheme, name))
          .map(item => ({ ...item, asked: isAsked(item.name, held.scheme) })),
      },
      changed,
      reviewByPassed: hasPassed(held.scheme.reviewBy) && shown('reviewBy', held.scheme.reviewBy, lists),
    })
  }

  /** The review as it is now, with what the person changed still in the form. Nothing has been saved */
  const showLatest = (res: Response, reviewed: Reviewed, was: Pick<Pending, 'sent'> & Partial<Pending>) => {
    const { held, lists } = reviewed
    const { type } = held.scheme
    const values = onLatest(was.sent, was.given, givenTo(reviewed), type)
    const now = held.scheme as unknown as Record<string, unknown>
    const publishedNow = publishedForm(reviewed)
    const notAsPublished = differing(values, publishedNow, type)
    const changed = differing(was.published ?? publishedNow, publishedNow, type)
      .filter(name => isAsked(name, held.scheme) && notAsPublished.includes(name))
      .map(name => ({ label: LABELS[name] ?? name, lines: shown(name, now[name], lists) }))
    showReview(res, reviewed, { values, changed }, 409)
  }

  /** Keeps what the person entered for the check page, or shows the review with what is wrong */
  const startCheck = (
    req: IdRequest,
    res: Response,
    reviewed: Reviewed,
    { sent, given, published, closing }: Pick<Pending, 'sent' | 'closing'> & Partial<Pending>,
  ) => {
    const { change, held, lists } = reviewed
    // Compared with what is published, so that what was filled in from the page counts as a change
    const { scheme, errors } = fromForm(sent, held.scheme, publishedForm(reviewed), lists)
    if (!scheme) {
      showReview(res, reviewed, { values: sent, errors }, 400)
      return
    }
    // Approving says that the scheme was checked today, which the API refuses if it was to be checked again before then
    if (hasPassed(scheme.reviewBy)) {
      const text = 'Check again by: this date has passed. Enter a later date, or leave it empty'
      showReview(res, reviewed, { values: sent, errors: [{ href: '#reviewBy-day', text }] }, 400)
      return
    }
    // What changed on the page as well is reviewed before it can be approved
    const toReview = !!closing && change.reasons.includes('page-changed')
    req.session.proposedChange = {
      id: change.id,
      version: change.version,
      schemeVersion: held.version,
      sent,
      given: given ?? givenTo(reviewed),
      published: published ?? publishedForm(reviewed),
      scheme,
      checkId: randomUUID(),
      closing,
      toReview,
    }
    res.redirect(303, `${addressOf(change.id)}/${toReview ? 'review?from=check' : 'check'}`)
  }

  const pendingFor = (req: IdRequest): Pending | undefined => {
    const pending = req.session.proposedChange
    return pending?.id === req.params.id ? pending : undefined
  }

  const notRecordedFor = (req: IdRequest) => {
    const notRecorded = req.session.proposedChangeNotRecorded
    return notRecorded?.id === req.params.id ? notRecorded : undefined
  }

  /**
   * Tells the validator who approved a change that is now published, and goes to the scheme's page. If the validator
   * cannot be told, goes to the change's page, which says so
   */
  const record = async (req: IdRequest, res: Response, approved: NotRecorded) => {
    try {
      await validator.approveProposedChange(approved.id, approved.version, res.locals.user!.ref)
    } catch (error) {
      if (!(error instanceof ValidatorError)) throw error
      logger.error({ err: error }, `A change was published but not recorded as approved: ${approved.id}`)
      req.session.proposedChangeNotRecorded = approved
      res.redirect(303, addressOf(approved.id))
      return
    }
    delete req.session.proposedChangeNotRecorded
    req.session.schemeSaved = approved.schemeId
    res.redirect(303, `/schemes/${encodeURIComponent(approved.schemeId)}`)
  }

  /** Whether what the person was shown is still how it is */
  const isAsShown = ({ change, held }: Reviewed, pending: Pending) =>
    change.version === pending.version && held.version === pending.schemeVersion

  router.get('/proposed-changes', needs('view'), async (_req: Request, res: Response) => {
    const changes = await validator.listProposedChanges()
    res.render('pages/proposedChanges/list', { rows: changes.map(summaryShown) })
  })

  router.get('/proposed-changes/:id', needs('view'), async (req: IdRequest, res: Response) => {
    const change = await find(req.params.id)
    if (!change) {
      res.status(404).render('pages/pageNotFound')
      return
    }
    // Once it has ended, it is shown as it was when it was decided
    const waiting = change.state === 'waiting-for-review'
    const notRecorded = notRecordedFor(req)
    // It can be recorded only against the version that was approved. Otherwise there is nothing more to do, so say it once
    const canRecord = waiting && notRecorded?.version === change.version
    if (notRecorded && !canRecord) delete req.session.proposedChangeNotRecorded
    const [held, lists] = await Promise.all([
      waiting ? fundingData.getScheme(change.schemeId) : undefined,
      fundingData.getLists(),
    ])
    res.render('pages/proposedChanges/change', {
      change: changeShown(change),
      items: itemsShown(change, held?.scheme, lists),
      removed: waiting && !held,
      notRecorded: notRecorded && change.state !== 'approved',
      canRecord,
      // Once it is closed, there is only the rest of the scheme to review
      toClose: isToClose(change) && !!held && !isClosed(held.scheme),
      closed: isToClose(change) && !!held && isClosed(held.scheme),
    })
  })

  router.get('/proposed-changes/:id/review', needs('change'), async (req: IdRequest, res: Response) => {
    const reviewed = await reviewedFor(req, res)
    if (!reviewed) return
    // Back from the check page: what the person entered
    const pending = req.query.from === 'check' ? pendingFor(req) : undefined
    if (!pending) showReview(res, reviewed)
    else if (isAsShown(reviewed, pending)) showReview(res, reviewed, { values: pending.sent })
    else showLatest(res, reviewed, pending)
  })

  router.post('/proposed-changes/:id/review', needs('change'), async (req: IdRequest, res: Response) => {
    const reviewed = await reviewedFor(req, res)
    if (!reviewed) return
    const { change, held } = reviewed
    const body = sentValues(req.body)
    const sent = enteredIn(req.body)
    const given = givenIn(body)
    const published = givenIn(body, 'published')
    if (body.version !== String(change.version) || body.schemeVersion !== String(held.version)) {
      showLatest(res, reviewed, { sent, given, published })
      return
    }
    startCheck(req, res, reviewed, { sent, given, published })
  })

  const showClose = (
    res: Response,
    { change, held }: Reviewed,
    values: Record<string, string>,
    { errors = [], changed = false }: { errors?: FieldError[]; changed?: boolean } = {},
    status = 200,
  ) => {
    res.status(status).render('pages/proposedChanges/close', {
      change: changeShown(change),
      version: change.version,
      schemeVersion: held.version,
      asksDate: asksDate(change),
      asksPage: asksPage(change),
      values,
      errors,
      errorFor: errorsByField(errors),
      changed,
    })
  }

  /** As reviewedFor, if there is a reason to close the scheme and nobody has. Otherwise goes to the change's page */
  const toCloseFor = async (req: IdRequest, res: Response): Promise<Reviewed | undefined> => {
    const reviewed = await reviewedFor(req, res)
    if (!reviewed) return undefined
    if (isToClose(reviewed.change) && !isClosed(reviewed.held.scheme)) return reviewed
    res.redirect(303, addressOf(reviewed.change.id))
    return undefined
  }

  router.get('/proposed-changes/:id/close', needs('change'), async (req: IdRequest, res: Response) => {
    const reviewed = await toCloseFor(req, res)
    if (!reviewed) return
    // Back from the check page: what the person decided
    const pending = req.query.from === 'check' ? pendingFor(req) : undefined
    if (pending?.closing) {
      const changed = !isAsShown(reviewed, pending)
      showClose(res, reviewed, pending.closing, { changed }, changed ? 409 : 200)
      return
    }
    const { change, held } = reviewed
    showClose(res, reviewed, isFilledIn(change, held.scheme, 'closesOn') ? dateFrom(givenTo(reviewed)) : {})
  })

  router.post('/proposed-changes/:id/close', needs('change'), async (req: IdRequest, res: Response) => {
    const reviewed = await toCloseFor(req, res)
    if (!reviewed) return
    const { change, held, lists } = reviewed
    const body = req.body as Record<string, unknown>
    const entered = decisionIn(body)
    if (body.version !== String(change.version) || body.schemeVersion !== String(held.version)) {
      showClose(res, reviewed, entered, { changed: true }, 409)
      return
    }
    const errors = decisionErrors(change, entered, lists, today())
    if (errors.length) {
      showClose(res, reviewed, entered, { errors }, 400)
      return
    }
    const sent = withDecision(change, held.scheme, givenTo(reviewed), entered, statusCheckedOn(today()))
    startCheck(req, res, reviewed, { sent, closing: entered })
  })

  router.get('/proposed-changes/:id/check', needs('change'), async (req: IdRequest, res: Response) => {
    const pending = pendingFor(req)
    const reviewed = await reviewedFor(req, res)
    if (!reviewed) return
    const { change, held, lists } = reviewed
    if (!pending) {
      res.redirect(303, `${addressOf(change.id)}/review`)
      return
    }
    if (!isAsShown(reviewed, pending)) {
      showLatest(res, reviewed, pending)
      return
    }
    if (pending.toReview) {
      res.redirect(303, `${addressOf(change.id)}/review?from=check`)
      return
    }
    res.render('pages/proposedChanges/check', {
      change: changeShown(change),
      checkId: pending.checkId,
      closing: !!pending.closing,
      changes: shownChanges({ ...held.scheme }, { ...pending.scheme, checkedOn: today() }, lists),
    })
  })

  router.post('/proposed-changes/:id/approve', needs('change'), async (req: IdRequest, res: Response) => {
    const pending = pendingFor(req)
    // Already approved, or being approved, after a second press of the button
    if (!pending || approving.has(pending.checkId)) {
      res.redirect(303, ID.test(req.params.id) ? addressOf(req.params.id) : '/proposed-changes')
      return
    }
    // A check page for an earlier review, perhaps in another tab: show the one that is waiting instead
    if (pending.toReview || (req.body as { check?: unknown }).check !== pending.checkId) {
      res.redirect(303, `${addressOf(pending.id)}/check`)
      return
    }
    approving.add(pending.checkId)
    let saved = false
    try {
      const reviewed = await reviewedFor(req, res)
      if (!reviewed) return
      if (!isAsShown(reviewed, pending)) {
        showLatest(res, reviewed, pending)
        return
      }
      const { change } = reviewed
      try {
        await fundingData.changeScheme(
          change.schemeId,
          { ...pending.scheme, checkedOn: today() },
          pending.schemeVersion,
        )
        saved = true
      } catch (error) {
        if (!(error instanceof FundingDataError)) throw error
        if (error.kind === 'changed' || error.kind === 'not-found') {
          const latest = await reviewedFor(req, res)
          if (latest) showLatest(res, latest, pending)
          return
        }
        if (error.kind === 'problems') {
          logger.info(`The funding data API found ${error.problems.length} problems with an approved change`)
          showReview(res, reviewed, { values: pending.sent, ...problemsShown(error.problems) }, 400)
          return
        }
        throw error
      }
      delete req.session.proposedChange
      await record(req, res, { id: change.id, version: change.version, schemeId: change.schemeId })
    } finally {
      // Nothing was saved, so the button can be pressed again
      if (!saved) approving.forget(pending.checkId)
    }
  })

  // Records an approval that could not be recorded when the change was published
  router.post('/proposed-changes/:id/record', needs('change'), async (req: IdRequest, res: Response) => {
    const notRecorded = notRecordedFor(req)
    if (notRecorded) await record(req, res, notRecorded)
    else res.redirect(303, ID.test(req.params.id) ? addressOf(req.params.id) : '/proposed-changes')
  })

  // It needs nothing from the funding data API, so a change can be rejected when that is down
  const showReject = (
    res: Response,
    change: ProposedChange,
    { reason = '', errors = [], changed = false }: { reason?: string; errors?: FieldError[]; changed?: boolean } = {},
    status = 200,
  ) => {
    res.status(status).render('pages/proposedChanges/reject', {
      change: changeShown(change),
      version: change.version,
      longestReason: LONGEST_REASON,
      reason,
      errors,
      changed,
    })
  }

  router.get('/proposed-changes/:id/reject', needs('change'), async (req: IdRequest, res: Response) => {
    const change = await waitingFor(req, res)
    if (change) showReject(res, change)
  })

  router.post('/proposed-changes/:id/reject', needs('change'), async (req: IdRequest, res: Response) => {
    const change = await waitingFor(req, res)
    if (!change) return
    const { reason, problem } = reasonFrom(req.body)
    if ((req.body as { version?: unknown }).version !== String(change.version)) {
      showReject(res, change, { reason, changed: true }, 409)
      return
    }
    if (problem) {
      showReject(res, change, { reason, errors: [{ href: '#reason', text: problem }] }, 400)
      return
    }
    try {
      await validator.rejectProposedChange(change.id, change.version, reason, res.locals.user!.ref)
    } catch (error) {
      if (error instanceof ValidatorError && error.kind === 'changed') {
        const latest = await waitingFor(req, res)
        if (latest) showReject(res, latest, { reason, changed: true }, 409)
        return
      }
      if (error instanceof ValidatorError && error.kind === 'not-allowed') {
        const text = error.detail ?? 'The validator would not take this reason'
        showReject(res, change, { reason, errors: [{ href: '#reason', text }] }, 400)
        return
      }
      throw error
    }
    res.redirect(303, addressOf(change.id))
  })

  return router
}
