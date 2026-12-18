import { Router, type Request, type Response } from 'express'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import { nameOf, originShown, schemeRows } from '../schemes/display'
import { historyShown } from '../schemes/history'

/** The most schemes listed at once. Above this, the person is asked to search */
export const MOST_LISTED = 200

/** The longest search that is taken. A scheme's ID is at most 100 characters, and its name is rarely longer */
const LONGEST_SEARCH = 200

/** The search, as typed, with spaces at either end removed */
function searchFrom(req: Request): string {
  const { q } = req.query
  return typeof q === 'string' ? q.trim().slice(0, LONGEST_SEARCH) : ''
}

/**
 * Pages to find a scheme, see it, and see its history. Anyone signed in can find and see a scheme. The history needs the
 * change level, because it can hold the work email addresses of the people who made each change
 */
export default function schemeRoutes({ fundingData }: Services): Router {
  const router = Router()

  const notFound = (res: Response) => {
    res.status(404).render('pages/pageNotFound')
  }

  router.get('/schemes', needs('view'), async (req: Request, res: Response) => {
    const search = searchFrom(req)
    const [list, origins, lists] = await Promise.all([
      fundingData.listSchemes(),
      fundingData.listSchemeOrigins(),
      fundingData.getLists(),
    ])
    const originOf = new Map(origins.schemes.map(held => [held.id, held.origin]))
    const wanted = search.toLowerCase()
    const found = list.schemes
      .filter(
        scheme => !wanted || scheme.name.toLowerCase().includes(wanted) || scheme.id.toLowerCase().includes(wanted),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'en-GB') || a.id.localeCompare(b.id))
    res.render('pages/schemes/find', {
      search,
      example: list.example,
      count: found.length,
      tooMany: found.length > MOST_LISTED,
      schemes: found.slice(0, MOST_LISTED).map(scheme => ({
        id: scheme.id,
        name: scheme.name,
        type: nameOf('fundingTypes', scheme.type, lists),
        status: nameOf('statuses', scheme.status, lists),
        origin: originShown(originOf.get(scheme.id)),
      })),
    })
  })

  router.get('/schemes/:id', needs('view'), async (req: Request<{ id: string }>, res: Response) => {
    const { id } = req.params
    // The scheme first: the API refuses some IDs that cannot be a scheme's, such as a space, when they are a filter
    const held = await fundingData.getScheme(id)
    if (!held) {
      notFound(res)
      return
    }
    const [origins, lists] = await Promise.all([fundingData.listSchemeOrigins({ id }), fundingData.getLists()])
    const origin = origins.schemes.find(scheme => scheme.id === id)
    const { scheme } = held
    // Said once, on the page shown after the change is saved
    const saved = req.session.schemeSaved === id
    if (saved) delete req.session.schemeSaved
    const added = req.session.schemeAdded === id
    if (added) delete req.session.schemeAdded
    res.render('pages/schemes/scheme', {
      scheme,
      saved,
      added,
      closed: scheme.status === 'closed-cyclical' || scheme.status === 'closed-permanent',
      version: held.version,
      origin: originShown(origin?.origin),
      sourceType: nameOf('sourceTypes', origin?.sourceType, lists),
      rows: schemeRows(scheme, lists),
    })
  })

  router.get('/schemes/:id/history', needs('change'), async (req: Request<{ id: string }>, res: Response) => {
    const { id } = req.params
    const [history, lists] = await Promise.all([fundingData.getSchemeHistory(id), fundingData.getLists()])
    if (!history) {
      notFound(res)
      return
    }
    const versions = historyShown(history, lists)
    res.render('pages/schemes/history', {
      id: history.id,
      name: history.versions[0]?.scheme.name ?? history.id,
      versions,
    })
  })

  return router
}
