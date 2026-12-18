import { randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import logger from '../../logger'
import FundingDataError from '../data/fundingData/fundingDataError'
import type { ChangeSetResult } from '../data/fundingData/types'
import { FILE_FIELD, MOST_UPLOAD_BYTES } from '../middleware/uploads'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import {
  changesToSave,
  checkWorkbook,
  describeProblem,
  MOST_CHANGES,
  today,
  type Check,
  type Closure,
} from '../workbook/changes'
import { convertWorkbook, problemsReport, type Conversion } from '../workbook/convert'
import PendingUploads from '../workbook/pendingUploads'
import { readWorkbook, WorkbookError } from '../workbook/readWorkbook'

/** The list of problems is kept until the next check, up to this size */
export const MOST_PROBLEMS_KEPT = 200 * 1024

const TOO_LARGE = `The file must be smaller than ${MOST_UPLOAD_BYTES / 1024 / 1024}MB`
const CLOSURES = new Set<string>(['closed-cyclical', 'closed-permanent'])

/** A checked workbook, held until the person confirms it, and while it is being saved. See PendingUploads */
interface CheckedUpload {
  /** New for each check, so that a page from an earlier check cannot save this one */
  id: string
  fileName: string
  /** What was read from the workbook, to check again if the published schemes change before it is saved */
  read: Conversion
  check: Check
  /** The list of problems to download, if there are any */
  problems?: string
  state: 'checked' | 'saving'
  /** The workbook was checked again, because the published schemes changed between the check and the save */
  checkedAgain?: boolean
  /** Why the API refused to save it, and the choices the person had made */
  refused?: { reasons: string[]; choices: Record<string, string> }
}

/** A saved workbook: only what the page that confirms it needs. The schemes are no longer held */
interface SavedUpload {
  id: string
  fileName: string
  problems?: string
  state: 'saved'
  saved: ChangeSetResult['counts']
}

type Upload = CheckedUpload | SavedUpload

const MINUTE = 60 * 1000

/** The name of the file, to show. It is not used for anything else */
function shownName(name: string): string {
  const printable = [...name].filter(character => character > '\u001f' && character !== '\u007f').join('')
  return printable.slice(0, 200) || 'The workbook'
}

/** Cut short if it is very long, so that what is held stays small */
function kept(report: string): string {
  if (report.length <= MOST_PROBLEMS_KEPT) return report
  const cut = report.slice(0, report.lastIndexOf('\n', MOST_PROBLEMS_KEPT) + 1)
  return `${cut}\nThe list stops here because it is very long. Put these problems right and check the workbook again.\n`
}

function newUpload(fileName: string, read: Conversion, check: Check): CheckedUpload {
  const { rejected } = check.conversion
  return {
    id: randomUUID(),
    fileName,
    read,
    check,
    problems: rejected.length ? kept(problemsReport(fileName, check.conversion)) : undefined,
    state: 'checked',
  }
}

/** Which schemes the person chose to close, by their place in the list of schemes no longer in the workbook */
function closuresChosen(body: Record<string, unknown>, check: Check): Map<string, Closure> {
  const closures = new Map<string, Closure>()
  check.notInWorkbook.forEach(({ id, canClose }, index) => {
    const choice = body[`close-${index}`]
    if (canClose && typeof choice === 'string' && CLOSURES.has(choice)) {
      closures.set(id, choice as Closure)
    }
  })
  return closures
}

/**
 * Loading a workbook: upload it, see what it would change in the published schemes and which rows cannot be loaded, then
 * confirm to save it. The file is read in memory and not kept. What was read from it is held until it is saved, for 30
 * minutes at most: see PendingUploads.
 */
export default function workbookRoutes({ fundingData }: Services): Router {
  const router = Router()
  const uploads = new PendingUploads<Upload>()
  setInterval(() => uploads.prune(), 5 * MINUTE).unref()

  const showUploadPage = (res: Response, fileError?: string) => {
    res.status(fileError ? 400 : 200).render('pages/workbook/upload', { fileError, fileField: FILE_FIELD })
  }

  const showCheckPage = (res: Response, upload: CheckedUpload, status = 200, values: Record<string, unknown> = {}) => {
    const { check } = upload
    res.status(status).render('pages/workbook/check', {
      upload,
      check,
      canSave: check.conversion.ready.length > 0,
      changesSomething: check.added.length + check.changed.length + check.closable.size > 0,
      choices: upload.refused?.choices ?? {},
      refusedList: upload.refused?.reasons.map(text => ({ text })),
      ...values,
    })
  }

  router.get('/workbook', needs('change'), (_req, res) => {
    showUploadPage(res)
  })

  router.post('/workbook', needs('change'), async (req: Request, res: Response) => {
    const { file } = req
    if (res.locals.uploadTooLarge) {
      showUploadPage(res, TOO_LARGE)
      return
    }
    if (!file || file.size === 0) {
      showUploadPage(res, 'Select a workbook')
      return
    }
    if (!/\.xlsx$/i.test(file.originalname)) {
      showUploadPage(res, 'The file must be an Excel workbook (.xlsx)')
      return
    }

    let workbook
    try {
      workbook = await readWorkbook(file.buffer)
    } catch (error) {
      if (error instanceof WorkbookError) {
        showUploadPage(res, error.message)
        return
      }
      throw error
    }

    const lists = await fundingData.getLists()
    const read = convertWorkbook(workbook, lists)
    if (read.ready.length > MOST_CHANGES) {
      showUploadPage(
        res,
        `The workbook has ${read.ready.length.toLocaleString('en-GB')} schemes that can be loaded. ` +
          `No more than ${MOST_CHANGES.toLocaleString('en-GB')} can be loaded at once`,
      )
      return
    }
    const check = await checkWorkbook(fundingData, read, lists)
    uploads.put(req.sessionID, newUpload(shownName(file.originalname), read, check))
    logger.info(
      {
        'workbook.rows': read.rowCount,
        'workbook.ready': check.conversion.ready.length,
        'workbook.added': check.added.length,
        'workbook.changed': check.changed.length,
        'workbook.unchanged': check.unchanged.length,
      },
      'A workbook was checked',
    )
    res.redirect(303, '/workbook/check')
  })

  router.get('/workbook/check', needs('change'), (req, res) => {
    const upload = uploads.get(req.sessionID)
    if (!upload) {
      res.redirect('/workbook')
      return
    }
    if (upload.state !== 'checked') {
      res.redirect('/workbook/saved')
      return
    }
    showCheckPage(res, upload)
  })

  router.post('/workbook/save', needs('change'), async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const upload = uploads.get(req.sessionID)
    if (!upload) {
      showUploadPage(res, 'The check of the workbook has ended, and nothing was saved. Upload the workbook again')
      return
    }
    // A page from an earlier check. The person sees the latest one instead
    if (body.upload !== upload.id) {
      res.redirect(303, '/workbook/check')
      return
    }
    // A second click on the button, or the page sent again: the first one is saving it, or has saved it
    if (upload.state !== 'checked') {
      res.redirect(303, '/workbook/saved')
      return
    }

    const { check } = upload
    const closures = closuresChosen(body, check)
    const choices = Object.fromEntries(
      check.notInWorkbook.map(({ id }, index) => [`close-${index}`, closures.get(id) ?? 'leave']),
    )
    if (check.conversion.ready.length === 0) {
      showCheckPage(res, upload, 400, {
        choices,
        saveError: 'No row in the workbook can be loaded, so nothing can be saved',
      })
      return
    }
    if (check.conversion.ready.length + closures.size > MOST_CHANGES) {
      showCheckPage(res, upload, 400, {
        choices,
        saveError: `No more than ${MOST_CHANGES.toLocaleString('en-GB')} schemes can be saved at once. Close fewer schemes`,
      })
      return
    }

    upload.state = 'saving'
    upload.refused = undefined
    // Replaced unless the person has checked another workbook meanwhile. Put back if it ended while saving
    const replace = (next: Upload) => {
      const held = uploads.get(req.sessionID)
      if (held === undefined || held === upload) uploads.put(req.sessionID, next)
    }
    let result
    try {
      result = await fundingData.sendChangeSet(changesToSave(check, closures, today()))
    } catch (error) {
      if (error instanceof FundingDataError && error.kind === 'changed') {
        // The published schemes changed after the check. Check again, and show the person the new answer. It stays
        // "saving" meanwhile, so that a second click waits rather than sending the old check
        try {
          const again = await checkWorkbook(fundingData, upload.read, await fundingData.getLists())
          replace({ ...newUpload(upload.fileName, upload.read, again), checkedAgain: true })
        } finally {
          upload.state = 'checked'
        }
        logger.info('A workbook was checked again, because the published schemes changed before it was saved')
        res.redirect(303, '/workbook/check')
        return
      }
      upload.state = 'checked'
      if (error instanceof FundingDataError && error.kind === 'problems') {
        upload.refused = {
          reasons: error.problems.map(problem =>
            problem.schemeId ? `${problem.schemeId}: ${describeProblem(problem)}` : describeProblem(problem),
          ),
          choices,
        }
        res.redirect(303, '/workbook/check')
        return
      }
      throw error
    }

    // Kept for another 30 minutes, so that the person sees that it was saved, but without the schemes
    replace({
      id: upload.id,
      fileName: upload.fileName,
      problems: upload.problems,
      state: 'saved',
      saved: result.counts,
    })
    logger.info(
      {
        'workbook.added': result.counts.added,
        'workbook.changed': result.counts.changed,
        'workbook.closed': result.counts.closed,
        'workbook.unchanged': result.counts.unchanged,
        'workbook.change_set_id': result.changeSetId ?? undefined,
      },
      'A workbook was saved',
    )
    res.redirect(303, '/workbook/saved')
  })

  router.get('/workbook/saved', needs('change'), (req, res) => {
    const upload = uploads.get(req.sessionID)
    if (!upload) {
      res.redirect('/workbook')
      return
    }
    if (upload.state === 'checked') {
      res.redirect('/workbook/check')
      return
    }
    res.render('pages/workbook/saved', { upload })
  })

  router.get('/workbook/problems.txt', needs('change'), (req, res) => {
    const problems = uploads.get(req.sessionID)?.problems
    if (!problems) {
      res.redirect('/workbook')
      return
    }
    res
      .set('Cache-Control', 'no-store')
      .attachment('workbook-problems.txt')
      .type('text/plain; charset=utf-8')
      .send(problems)
  })

  return router
}
