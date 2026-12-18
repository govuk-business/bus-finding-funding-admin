import { Router, type Request, type Response } from 'express'
import logger from '../../logger'
import { FILE_FIELD, MOST_UPLOAD_BYTES } from '../middleware/uploads'
import type { Services } from '../services'
import { needs } from '../signIn/levels'
import { convertWorkbook, problemsReport } from '../workbook/convert'
import { readWorkbook, WorkbookError } from '../workbook/readWorkbook'

/** The list of problems is kept with the session until the next check, up to this size */
export const MOST_PROBLEMS_KEPT = 200 * 1024

const TOO_LARGE = `The file must be smaller than ${MOST_UPLOAD_BYTES / 1024 / 1024}MB`

/** The name of the file, to show. It is not used for anything else */
function shownName(name: string): string {
  const printable = [...name].filter(character => character > '\u001f' && character !== '\u007f').join('')
  return printable.slice(0, 200) || 'The workbook'
}

/** Cut short if it is very long, so that what is kept with the session stays small */
function kept(report: string): string {
  if (report.length <= MOST_PROBLEMS_KEPT) return report
  const cut = report.slice(0, report.lastIndexOf('\n', MOST_PROBLEMS_KEPT) + 1)
  return `${cut}\nThe list stops here because it is very long. Put these problems right and check the workbook again.\n`
}

/**
 * Checking a workbook: upload it, and see which rows can be loaded and which cannot, with the reason for each. Nothing
 * is saved to the funding data API. The file is read in memory and not kept.
 */
export default function workbookRoutes({ fundingData }: Services): Router {
  const router = Router()

  const showUploadPage = (res: Response, fileError?: string) => {
    res.status(fileError ? 400 : 200).render('pages/workbook/upload', { fileError, fileField: FILE_FIELD })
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

    const conversion = convertWorkbook(workbook, await fundingData.getLists())
    const fileName = shownName(file.originalname)
    // Only when there is a list to download. Any list from an earlier workbook goes
    req.session.workbookProblems = conversion.rejected.length ? kept(problemsReport(fileName, conversion)) : undefined
    logger.info(
      { 'workbook.rows': conversion.rowCount, 'workbook.ready': conversion.ready.length },
      'A workbook was checked',
    )

    res.render('pages/workbook/result', { fileName, conversion })
  })

  router.get('/workbook/problems.txt', needs('change'), (req, res) => {
    const problems = req.session.workbookProblems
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
