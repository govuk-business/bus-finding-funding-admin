import { randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import type { SessionData } from 'express-session'
import logger from '../../logger'
import FundingDataError from '../data/fundingData/fundingDataError'
import type { Lists, Scheme, VersionedScheme } from '../data/fundingData/types'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import { LABELS, shownChanges } from '../schemes/display'
import {
  errorsByField,
  fieldErrors,
  forPage,
  fromForm,
  PREMISES_TENURES,
  toForm,
  type FieldError,
  type FormValues,
} from '../schemes/form'
import { today } from '../workbook/changes'

type SchemeChange = NonNullable<SessionData['schemeChange']>
type IdRequest = Request<{ id: string }>

const CLOSED = new Set(['closed-cyclical', 'closed-permanent'])

/** How long a saved change is remembered, so that a second press of the save button does not save it again */
const REMEMBERED_FOR = 10 * 60 * 1000

/** What the person entered, without the form's token and the version */
function sentValues(body: Record<string, unknown>): FormValues {
  const values: FormValues = {}
  Object.entries(body ?? {}).forEach(([name, value]) => {
    if (name === '_csrf' || name === 'version') return
    if (typeof value === 'string') values[name] = value
    else if (Array.isArray(value)) values[name] = value.filter((item): item is string => typeof item === 'string')
  })
  return values
}

const versionSent = (req: Request) => Number((req.body as { version?: unknown })?.version)

/** The person came back from the check page to change what they entered */
const backFromCheck = (req: Request) => req.query.from === 'check'

interface Found {
  held: VersionedScheme
  sourceType: string | null
  lists: Lists
}

/**
 * Pages to change and to close one scheme. Each goes to a check page, which shows what will change, and the change is
 * saved only when the person confirms it. The scheme is saved with the version it had when the person started, so
 * that a change someone else made in the meantime is never overwritten: the person is told, and shown the latest
 * version. Only the change level can see these pages.
 */
export default function schemeChangeRoutes({ fundingData }: Services): Router {
  const router = Router()

  /**
   * The changes being saved or just saved, by their check ID, with when. Checked and set before anything else is done,
   * so that a second press of the save button does not send the change again. A press sent before the first finished
   * can still carry the change in its copy of the session, so each is remembered for a while after it is saved
   */
  const saving = new Map<string, number>()
  const forget = () => {
    const before = Date.now() - REMEMBERED_FOR
    saving.forEach((at, checkId) => {
      if (at < before) saving.delete(checkId)
    })
  }

  /** The scheme, how it was found, and the allowed values. Undefined if there is no such scheme */
  async function read(id: string): Promise<Found | undefined> {
    const held = await fundingData.getScheme(id)
    if (!held) return undefined
    const [origins, lists] = await Promise.all([fundingData.listSchemeOrigins({ id }), fundingData.getLists()])
    const sourceType = origins.schemes.find(scheme => scheme.id === id)?.sourceType ?? null
    return { held, sourceType, lists }
  }

  const notFound = (res: Response) => {
    res.status(404).render('pages/pageNotFound')
  }

  interface FormPage {
    scheme: Scheme
    version: number
    lists: Lists
    values: FormValues
    errors?: FieldError[]
    /** Problems the API found that are about no field on the form */
    others?: string[]
    /** Someone else changed the scheme, so this is the latest version and nothing was saved */
    changedByOthers?: boolean
  }

  const showForm = (res: Response, page: FormPage, status = 200) => {
    const errors = page.errors ?? []
    res.status(status).render('pages/schemes/change', {
      ...page,
      values: forPage(page.values),
      errors,
      errorList: [...errors, ...(page.others ?? []).map(text => ({ text }))],
      errorFor: errorsByField(errors),
      labels: LABELS,
      premisesTenures: PREMISES_TENURES,
      areaNames: {
        countries: page.lists.areas.filter(area => area.level === 'country').map(area => area.name),
        regions: page.lists.areas.filter(area => area.level === 'region').map(area => area.name),
      },
    })
  }

  /** The latest version of the scheme on the form, after someone else changed it */
  const showLatest = async (res: Response, id: string, found?: Found) => {
    const latest = found ?? (await read(id))
    if (!latest) {
      notFound(res)
      return
    }
    const { held, sourceType, lists } = latest
    showForm(
      res,
      {
        scheme: held.scheme,
        version: held.version,
        lists,
        values: toForm(held.scheme, sourceType, lists),
        changedByOthers: true,
      },
      409,
    )
  }

  const startCheck = (req: IdRequest, res: Response, change: Omit<SchemeChange, 'checkId'>) => {
    req.session.schemeChange = { ...change, checkId: randomUUID() }
    res.redirect(303, `/schemes/${encodeURIComponent(change.id)}/check`)
  }

  /** The change waiting to be saved for this scheme, if there is one */
  const pendingFor = (req: IdRequest) => {
    const pending = req.session.schemeChange
    return pending?.id === req.params.id ? pending : undefined
  }

  // Change a scheme

  router.get('/schemes/:id/change', needs('change'), async (req: IdRequest, res: Response) => {
    const found = await read(req.params.id)
    if (!found) {
      notFound(res)
      return
    }
    const { held, sourceType, lists } = found
    // Back from the check page: what the person entered, if the scheme has not changed since
    const pending = pendingFor(req)
    const values =
      backFromCheck(req) && pending?.from === 'change' && pending.version === held.version
        ? pending.sent
        : toForm(held.scheme, sourceType, lists)
    showForm(res, { scheme: held.scheme, version: held.version, lists, values })
  })

  router.post('/schemes/:id/change', needs('change'), async (req: IdRequest, res: Response) => {
    const { id } = req.params
    const found = await read(id)
    if (!found) {
      notFound(res)
      return
    }
    const { held, sourceType, lists } = found
    if (versionSent(req) !== held.version) {
      await showLatest(res, id, found)
      return
    }
    const sent = sentValues(req.body)
    const { scheme, errors } = fromForm(sent, held.scheme, toForm(held.scheme, sourceType, lists), lists)
    if (!scheme) {
      showForm(res, { scheme: held.scheme, version: held.version, lists, values: sent, errors }, 400)
      return
    }
    startCheck(req, res, { id, version: held.version, sent, scheme, from: 'change' })
  })

  // Close a scheme

  const showClosePage = (
    res: Response,
    held: VersionedScheme,
    values: { status?: string; replacedBy?: string },
    errors: FieldError[] = [],
    status = 200,
  ) => {
    res.status(status).render('pages/schemes/close', {
      scheme: held.scheme,
      version: held.version,
      values,
      errors,
      errorFor: errorsByField(errors),
      closed: CLOSED.has(held.scheme.status),
    })
  }

  router.get('/schemes/:id/close', needs('change'), async (req: IdRequest, res: Response) => {
    const held = await fundingData.getScheme(req.params.id)
    if (!held) {
      notFound(res)
      return
    }
    // Back from the check page: what the person chose, if the scheme has not changed since
    const pending = pendingFor(req)
    if (backFromCheck(req) && pending?.from === 'close' && pending.version === held.version) {
      showClosePage(res, held, { status: pending.scheme.status, replacedBy: pending.scheme.replacedBy ?? '' })
      return
    }
    showClosePage(res, held, { replacedBy: held.scheme.replacedBy ?? '' })
  })

  router.post('/schemes/:id/close', needs('change'), async (req: IdRequest, res: Response) => {
    const { id } = req.params
    const found = await read(id)
    if (!found) {
      notFound(res)
      return
    }
    const { held, sourceType, lists } = found
    if (versionSent(req) !== held.version) {
      await showLatest(res, id, found)
      return
    }
    const body = req.body as { status?: unknown; replacedBy?: unknown }
    const status = typeof body.status === 'string' ? body.status : ''
    const replacedBy = typeof body.replacedBy === 'string' ? body.replacedBy.trim() : ''
    const errors: FieldError[] = []
    if (!CLOSED.has(status)) {
      errors.push({ href: '#status', text: 'Choose whether it is closed until the next round or for good' })
    }
    if (replacedBy === id) {
      errors.push({ href: '#replacedBy', text: 'A scheme cannot replace itself' })
    } else if (replacedBy && replacedBy !== held.scheme.replacedBy && !(await fundingData.getScheme(replacedBy))) {
      errors.push({ href: '#replacedBy', text: 'There is no scheme with that ID. Check it on the scheme’s page' })
    }
    if (errors.length) {
      showClosePage(res, held, { status, replacedBy }, errors, 400)
      return
    }
    const scheme: Scheme = {
      ...structuredClone(held.scheme),
      status: status as Scheme['status'],
      statusCheckedOn: today(),
      replacedBy: replacedBy || null,
    }
    startCheck(req, res, { id, version: held.version, sent: toForm(scheme, sourceType, lists), scheme, from: 'close' })
  })

  // Check and save

  router.get('/schemes/:id/check', needs('change'), async (req: IdRequest, res: Response) => {
    const { id } = req.params
    const pending = pendingFor(req)
    if (!pending) {
      res.redirect(`/schemes/${encodeURIComponent(id)}`)
      return
    }
    const found = await read(id)
    if (!found) {
      notFound(res)
      return
    }
    const { held, sourceType, lists } = found
    // Someone else has changed the scheme since: this change would undo theirs, so it cannot be saved
    if (held.version !== pending.version) {
      delete req.session.schemeChange
      await showLatest(res, id, found)
      return
    }
    const after = { ...pending.scheme } as Record<string, unknown>
    if (!('sourceType' in after)) after.sourceType = sourceType
    res.render('pages/schemes/check', {
      scheme: held.scheme,
      from: pending.from,
      checkId: pending.checkId,
      changes: shownChanges({ ...held.scheme, sourceType }, after, lists),
    })
  })

  router.post('/schemes/:id/save', needs('change'), async (req: IdRequest, res: Response) => {
    const { id } = req.params
    const schemePage = `/schemes/${encodeURIComponent(id)}`
    const pending = pendingFor(req)
    // Already saved, or being saved, after a second press of the button
    if (!pending || saving.has(pending.checkId)) {
      res.redirect(303, schemePage)
      return
    }
    // A check page for an earlier change, perhaps in another tab: show the change that is waiting instead
    if ((req.body as { check?: unknown })?.check !== pending.checkId) {
      res.redirect(303, `${schemePage}/check`)
      return
    }
    forget()
    saving.set(pending.checkId, Date.now())
    try {
      await fundingData.changeScheme(id, pending.scheme, pending.version)
    } catch (error) {
      saving.delete(pending.checkId)
      delete req.session.schemeChange
      if (error instanceof FundingDataError && error.kind === 'changed') {
        await showLatest(res, id)
        return
      }
      if (error instanceof FundingDataError && error.kind === 'problems') {
        const found = await read(id)
        if (!found) {
          notFound(res)
          return
        }
        logger.info(`The funding data API found ${error.problems.length} problems with a change to a scheme`)
        const { errors, others } = fieldErrors(error.problems)
        const { scheme } = found.held
        showForm(
          res,
          { scheme, version: pending.version, lists: found.lists, values: pending.sent, errors, others },
          400,
        )
        return
      }
      throw error
    }
    delete req.session.schemeChange
    req.session.schemeSaved = id
    res.redirect(303, schemePage)
  })

  return router
}
