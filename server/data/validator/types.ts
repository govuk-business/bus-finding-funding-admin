/**
 * What the funding validator sends, as its published specification (/openapi.json) describes it. Only what the website
 * reads is here.
 */

export type CheckState = 'waiting' | 'being-checked' | 'ready-for-review' | 'could-not-be-checked'

/** A page that a member of staff asked to be checked, and how that is getting on */
export interface Check {
  id: string
  address: string
  state: CheckState
  /** Why the page could not be checked, such as "not-found". Only when the state is could-not-be-checked */
  reason?: string
  /** The staff reference of the person who asked */
  requestedBy: string
  requestedAt: string
  finishedAt?: string
  /** The draft the page is in, once it has been read */
  draftId?: string
}

export interface CheckList {
  checks: Check[]
}

export type Mark = 'clear' | 'unclear' | 'page-does-not-say' | 'for-person-to-decide'

/** Where a value or a part of a page came from */
export interface Evidence {
  address: string
  /** The words on the page. Plain text from an outside site: never shown as part of the page's own markup */
  text: string | null
  /** What read it, such as "code" */
  readBy: string
  fetchedAt: string
}

/** One value found for a data item */
export interface FoundValue {
  /** In the funding data API's format, or null where what was read does not fit it */
  value: unknown
  /** The site's own words */
  asRead: string | null
  evidence: Evidence[]
}

/** What was found for one data item */
export interface DraftItem {
  mark: Mark
  values: FoundValue[]
  /** Why a value does not fit the funding data API, in words that can be shown */
  problems: string[]
  correction: unknown
}

/** A part of a page for a person to read, such as "Who can apply" */
export interface DraftPart {
  heading: string
  /** The data items it may help to decide */
  mayAnswer: string[]
  evidence: Evidence
}

export type DraftState = 'waiting-for-review' | 'approved' | 'rejected'

/** A scheme read from one or more pages, in the funding data API's format, for a person to review */
export interface Draft {
  id: string
  state: DraftState
  pages: Array<{ checkId: string; address: string; fetchedAt: string }>
  builtAt: string
  /** Every data item the funding data API has, under its name in the API */
  items: Record<string, DraftItem>
  parts: DraftPart[]
  suggestedId: string | null
  /** The data items a scheme must have before it can be published, and that have no value yet */
  missing: string[]
}
