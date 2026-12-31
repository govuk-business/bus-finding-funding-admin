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
  /** The draft the page is in, once it has been read. Set from the start if it was asked for as an addition to a draft */
  draftId?: string
  /** Where that draft has got to: whether a person still has to decide about it, or what they decided */
  draftState?: DraftState
  /** The name of that draft's scheme, once there is one: what a person gave, or else what was read */
  schemeName?: string
}

/** A draft with every check for it, or one check that has no draft */
export interface CheckGroup {
  draftId?: string
  draftState?: DraftState
  /** The name of the draft's scheme, once there is one */
  schemeName?: string
  /** In the order they were asked for. Some may not have ended, and the pages of some may not have been read */
  checks: Check[]
}

/** One page of the list of checks, grouped by draft */
export interface CheckGroupList {
  groups: CheckGroup[]
  /** How many groups there are on all the pages */
  total: number
  /** How many pages there are, or 0 if there are no groups */
  pages: number
}

export type Mark = 'clear' | 'unclear' | 'page-does-not-say' | 'for-person-to-decide'

/** Where a value or a part of a page came from */
export interface Evidence {
  address: string
  /** The words on the page. Plain text from an outside site: never shown as part of the page's own markup */
  text: string | null
  /** What read it: "code", or "ai" for what the validator's AI reader suggests. That is never the value of a clear data item */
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
  /** What a person gave in its place, or null */
  correction: unknown
  /** Whether a person has answered it. Answered with no correction, it was left blank on purpose */
  answered: boolean
}

/**
 * What a person has answered about a draft so far, under each data item's name. Null is a blank left on purpose, and in
 * an amount, no limit at that end. A data item with no answer yet is left out
 */
export type Answers = Record<string, unknown>

/** A part of a page for a person to read, such as "Who can apply" */
export interface DraftPart {
  heading: string
  /** The data items it may help to decide */
  mayAnswer: string[]
  evidence: Evidence
}

/** What the validator's AI reader says of one data item on a page */
export interface AiItem {
  /**
   * `given`: what it suggests is among the data item's values. `no-limit`: the page says there is none, such as the
   * whole of the UK or any sector. `not-said`: the page does not say, or what it said did not pass the validator's checks
   */
  said: string
  /** The sentence that says there is no limit. Plain text from an outside site. Only for `no-limit` */
  words?: string | null
}

/**
 * What came of the validator's AI reader reading one page of a draft. It is a second reader, beside the code, and only
 * suggests. The validator's README says what it checks before anything reaches a draft
 */
export interface AiReading {
  address: string
  fetchedAt: string
  /** `read`, or why the reading did not happen, such as `took-too-long`. The validator's README lists the reasons. The draft is then built from what code read alone */
  outcome: string
  /** When it was asked */
  readAt: string
  /** What read the page. `made-up` is the validator's made-up reader, which calls no model. Null if it was not read */
  model?: string | null
  /** `one-scheme`, `several-schemes` or `not-funding`. Only a page about one scheme gives values. Null if it was not read */
  pageKind?: string | null
  /** The words of the page that show what kind it is, if it gave any. Plain text from an outside site */
  pageKindWords?: string | null
  amount?: AiItem | null
  areas?: AiItem | null
  sectors?: AiItem | null
}

/** `being-published` is approved, and the funding data API is not yet known to have the scheme */
export type DraftState = 'waiting-for-review' | 'being-published' | 'approved' | 'rejected'

/** What a person decided about a draft */
export interface Decision {
  /** The person's staff reference */
  decidedBy: string
  decidedAt: string
  /** The scheme's ID in the funding data API. Only if the draft was approved */
  schemeId?: string | null
  /** Why it was rejected. Only if it was */
  reason?: string | null
}

/** An earlier draft from one of the same pages, which was rejected */
export interface RejectedBefore {
  draftId: string
  address: string
  rejectedBy: string
  rejectedAt: string
  reason: string
}

/** A scheme read from one or more pages, in the funding data API's format, for a person to review */
export interface Draft {
  id: string
  /** Goes up with every change. Sent back with a person's answers, so that they are not saved over someone else's */
  version: number
  state: DraftState
  pages: Array<{ checkId: string; address: string; fetchedAt: string }>
  builtAt: string
  /** Every data item the funding data API has, under its name in the API */
  items: Record<string, DraftItem>
  parts: DraftPart[]
  suggestedId: string | null
  /** The data items a scheme must have before it can be published, and that have no value yet */
  missing: string[]
  /** One for each page the AI reader was asked to read. Left out while the AI reader is switched off */
  aiReadings?: AiReading[]
  /** Null once a person has decided. Left out by a validator from before they were added */
  likelyMatches?: LikelyMatches | null
  /** The latest first. Null once a person has decided */
  rejectedBefore?: RejectedBefore[] | null
  /** Null while the draft is waiting for review */
  decision?: Decision | null
}

/** `withdrawn` is one whose page went back to what it said before anyone decided. All but the first are final */
export type ProposedChangeState = 'waiting-for-review' | 'approved' | 'rejected' | 'withdrawn'

/** A data item that a changed page gives differently from what is published */
export interface ProposedItem {
  /** What was published when the change was found, or null if there was nothing */
  published: unknown
  mark: Mark
  /** What the page says now. None if it no longer says */
  values: FoundValue[]
  /** Why a value does not fit the funding data API, in words that can be shown */
  problems: string[]
}

/** Why there is something to decide about a published scheme. The last two are reasons to close it */
export type ProposedChangeReason = 'page-changed' | 'page-gone' | 'closing-date-passed'

/** A proposed change in the list, without its details */
export interface ProposedChangeSummary {
  id: string
  schemeId: string
  schemeName: string
  address: string
  /** At least one */
  reasons: ProposedChangeReason[]
  /** The closing date that is published, if that is a reason */
  closingDatePassed: string | null
  foundAt: string
  updatedAt: string
  /** The names of the data items that differ. Empty if only other words of the page have changed, or none have */
  items: string[]
  /** Whether the scheme has been changed or removed since. Null if the validator could not tell */
  outOfDate: boolean | null
}

/** Something for a person to decide about a published scheme */
export interface ProposedChange extends Omit<ProposedChangeSummary, 'items'> {
  /** Goes up with every change. Sent back with a decision */
  version: number
  state: ProposedChangeState
  /** Under their names in the API. Null once it has ended and the copies of the page have been removed */
  items: Record<string, ProposedItem> | null
  /** How it is known that the page has gone, if that is a reason */
  pageGone: { sentToHomePage: boolean; foundAt: string } | null
  /** What the page said the last time it was read, if there is a reason to close the scheme. Null if it was never read.
   * The lines are null once the copy is removed, and are only ever shown as plain text */
  lastRead: { readAt: string; lines: string[] | null } | null
  /** Lines of an outside page, only ever shown as plain text. Null when `items` is */
  linesRemoved: string[] | null
  linesAdded: string[] | null
  /** Null until a person has decided, and if it was withdrawn. The reason is only for a rejection */
  decision: { decidedBy: string; decidedAt: string; reason: string | null } | null
}

/** Why another scheme may be the same as a draft's, strongest first */
export type MatchReason = 'same-address' | 'same-provider-and-similar-name' | 'similar-name'

/** Schemes that may be the same as a draft's, most alike first. Nothing is joined without a person deciding */
export interface LikelyMatches {
  /** On the funding data API's published list, or null if the validator could not read it */
  published: Array<{ id: string; name: string; provider: string; reason: MatchReason }> | null
  /** Other drafts that are waiting for review or being published */
  waitingForReview: Array<{
    draftId: string
    name: string | null
    provider: string | null
    reason: MatchReason
  }>
}
