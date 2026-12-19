import type { ChangeSetResult } from '../data/fundingData/types'
import type { Check } from './changes'
import type { Conversion } from './convert'

/** A checked workbook, held until the person confirms it, and while it is being saved. See PendingUploads */
export interface CheckedUpload {
  /** New for each check, so that a page from an earlier check cannot save this one */
  id: string
  fileName: string
  /** What was read from the workbook, to check again if the published schemes change before it is saved */
  read: Conversion
  check: Check
  /** The list of problems to download, if there are any */
  problems?: string
  /** "saving" is never held: it comes from PendingUploads, which knows when a save has started */
  state: 'checked' | 'saving'
  /** The workbook was checked again, because the published schemes changed between the check and the save */
  checkedAgain?: boolean
  /** Why the API refused to save it, and the choices the person had made */
  refused?: { reasons: string[]; choices: Record<string, string> }
}

/** A saved workbook: only what the page that confirms it needs. The schemes are no longer held */
export interface SavedUpload {
  /** Not the ID of the check that was saved, so that nothing can start saving that check again */
  id: string
  fileName: string
  problems?: string
  state: 'saved'
  saved: ChangeSetResult['counts']
}

export type Upload = CheckedUpload | SavedUpload
