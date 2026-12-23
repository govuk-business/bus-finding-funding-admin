import type { Lists } from '../data/fundingData/types'
import type { Check, Draft, DraftItem, Evidence, Mark } from '../data/validator/types'
import { dateTimeShown, LABELS, ORDER, shown } from '../schemes/display'
import isSecureAddress from './addresses'

/**
 * How checks and drafts from the funding validator are shown to people. Text from an outside page is passed on as it is
 * and shown as plain text: the templates escape it, and it is never marked as safe.
 */

/** How each state of a check is shown, with the colour of its tag */
const STATES: Record<string, { text: string; colour: string }> = {
  waiting: { text: 'Waiting', colour: 'grey' },
  'being-checked': { text: 'Being checked', colour: 'blue' },
  'ready-for-review': { text: 'Ready for review', colour: 'green' },
  'could-not-be-checked': { text: 'Could not be checked', colour: 'red' },
}

/** Why a page could not be checked. The validator's README says more about each */
const REASONS: Record<string, string> = {
  'address-not-allowed': 'The address is not a secure web address on the public internet',
  'forbidden-by-site': 'The site’s rules for automated reading say not to read this page',
  'not-found': 'The site has no such page, or there is no such site',
  refused: 'The site would not give us the page, for example because it needs someone to sign in',
  'timed-out': 'The site took too long to answer',
  'site-failed': 'The site could not be reached, or had a problem of its own',
  'too-large': 'The page is too large to read',
  'not-readable': 'It is not a page that can be read yet, such as a PDF, or a page with no text until its scripts run',
  'too-many-redirects': 'The address led on to too many others',
  'fetching-not-set-up':
    'The validator has no contact address to give to sites, so it fetches nothing. A setting is missing',
  interrupted: 'The validator stopped part way through it too many times',
  'funding-data-not-set-up': 'The validator has not been told where the funding data API is. A setting is missing',
  'funding-data-not-available': 'The funding data API could not be read',
  'validator-failed': 'There was a problem in the validator',
}

/** Why another scheme may be the same. The validator's README says more about each */
const MATCH_REASONS: Record<string, string> = {
  'same-address': 'Same page',
  'same-provider-and-similar-name': 'Same provider and a similar name',
  'similar-name': 'Similar name',
}

const DRAFT_STATES: Record<string, string> = {
  'waiting-for-review': 'Waiting for review',
  'being-published': 'Approved, and being published',
  approved: 'Approved',
  rejected: 'Rejected',
}

/** The colour of the tag for a draft that a person has decided about */
const DECIDED_COLOURS: Record<string, string> = {
  'being-published': 'yellow',
  approved: 'turquoise',
  rejected: 'orange',
}

/** The state of a check until its page is read and a person decides about the draft, and then what they decided */
function stateShown({ state, draftState }: Check): { text: string; colour: string } {
  if (state === 'ready-for-review' && draftState && draftState !== 'waiting-for-review') {
    return { text: DRAFT_STATES[draftState] ?? draftState, colour: DECIDED_COLOURS[draftState] ?? 'grey' }
  }
  return STATES[state] ?? { text: state, colour: 'grey' }
}

/** The marks, in the order a person should look at them, with a heading and what each means */
const MARKS: Array<{ mark: Mark; heading: string; about: string }> = [
  {
    mark: 'unclear',
    heading: 'Unclear',
    about: 'The pages give more than one value, or a value that may be wrong or does not fit. Check each one.',
  },
  {
    mark: 'for-person-to-decide',
    heading: 'For a person to decide',
    about: 'These need judgement, so the validator does not choose. Read the parts of the pages below.',
  },
  { mark: 'page-does-not-say', heading: 'The pages do not say', about: 'Nothing was found for these.' },
  { mark: 'clear', heading: 'Clear', about: 'One value was found, where the page labels it.' },
]

export interface CheckShown {
  id: string
  address: string
  state: { text: string; colour: string }
  reason?: string
  requestedBy: string
  requestedAt: string
  finishedAt?: string
  draftId?: string
  /** The draft a person asked to add the page to, while it is not in it: still to be read, or it could not be */
  addingTo?: string
  /** Whether it has not ended yet */
  underWay: boolean
  couldNotBeChecked: boolean
}

export function checkShown(check: Check): CheckShown {
  return {
    id: check.id,
    address: check.address,
    state: stateShown(check),
    reason: check.reason ? (REASONS[check.reason] ?? check.reason) : undefined,
    requestedBy: check.requestedBy,
    requestedAt: dateTimeShown(check.requestedAt),
    finishedAt: check.finishedAt ? dateTimeShown(check.finishedAt) : undefined,
    // Only once the page is read is it known which draft it is in
    draftId: check.state === 'ready-for-review' ? check.draftId : undefined,
    addingTo: check.state === 'ready-for-review' ? undefined : check.draftId,
    underWay: check.state === 'waiting' || check.state === 'being-checked',
    couldNotBeChecked: check.state === 'could-not-be-checked',
  }
}

/** Where a value or a part came from */
export interface EvidenceShown {
  text: string
  address: string
  /** Only for a secure web address, so that a link can never run a script */
  link?: string
  fetchedAt: string
}

function evidenceShown(evidence: Evidence): EvidenceShown {
  return {
    text: evidence.text ?? '',
    address: evidence.address,
    link: isSecureAddress(evidence.address) ? evidence.address : undefined,
    fetchedAt: dateTimeShown(evidence.fetchedAt),
  }
}

export interface ValueShown {
  /** The value in the funding data API's format, as lines to show, or none if it does not fit */
  lines: string[]
  /** The site's own words, where they differ from what is shown */
  asRead?: string
  evidence: EvidenceShown[]
}

export interface ItemShown {
  name: string
  label: string
  values: ValueShown[]
  problems: string[]
  /** What a person has answered in its place, if they have */
  answer?: string[]
}

/** What the validator found for one question on the review page */
export interface FoundShown extends ItemShown {
  unclear: boolean
  /** Parts of the pages that may help to answer it */
  parts: Array<{ heading: string; evidence: EvidenceShown }>
}

export interface MarkGroup {
  heading: string
  about: string
  items: ItemShown[]
}

const labelOf = (name: string) => LABELS[name] ?? name

/** Values that are not one of the scheme's usual properties are shown as the API holds them */
function linesFor(name: string, value: unknown, lists: Lists): string[] {
  if (value === null || value === undefined) return []
  if (!(name in LABELS) && typeof value === 'object') return [JSON.stringify(value)]
  return shown(name, value, lists)
}

/**
 * What a person has answered, as lines to show. The two ends of an amount are shown on their own, so that an end with no
 * answer yet does not look like one with no limit
 */
export function answerShown(name: string, answer: unknown, lists: Lists): string[] {
  if (name === 'amount' && answer !== null && typeof answer === 'object') {
    const { min, max } = answer as { min?: number | null; max?: number | null }
    const end = (which: string, value: number | null | undefined) => {
      if (value === undefined) return `${which} amount: not answered yet`
      return value === null ? `No ${which.toLowerCase()} amount` : `${which} amount: £${value.toLocaleString('en-GB')}`
    }
    return [end('Smallest', min), end('Largest', max)]
  }
  const lines = linesFor(name, answer, lists)
  return lines.length ? lines : shown(name, null, lists)
}

function itemShown(name: string, item: DraftItem, lists: Lists): ItemShown {
  return {
    name,
    label: labelOf(name),
    values: item.values.map(found => {
      const lines = linesFor(name, found.value, lists)
      return {
        lines,
        asRead: found.asRead && !lines.includes(found.asRead) ? found.asRead : undefined,
        evidence: found.evidence.map(evidenceShown),
      }
    }),
    problems: item.problems,
    answer: item.answered ? answerShown(name, item.correction, lists) : undefined,
  }
}

/** What the validator found, for each question */
export function foundShown(draft: Draft, lists: Lists): Record<string, FoundShown> {
  return Object.fromEntries(
    Object.entries(draft.items).map(([name, item]) => [
      name,
      {
        ...itemShown(name, item, lists),
        unclear: item.mark === 'unclear',
        parts: draft.parts
          .filter(part => part.mayAnswer.includes(name))
          .map(part => ({ heading: part.heading, evidence: evidenceShown(part.evidence) })),
      },
    ]),
  )
}

/** The most pages a draft can have. The validator takes no more */
export const MOST_PAGES = 10

export interface DraftShown {
  id: string
  /** The name found, if one was found, for the heading */
  name?: string
  state: string
  /** Whether it is still waiting for review */
  waiting: boolean
  /** Whether it is approved, but not yet known to be published */
  beingPublished: boolean
  /** What a person decided, if they have */
  decision?: { by: string; at: string; schemeId?: string; reason?: string[] }
  /** Earlier drafts from the same pages that were rejected, the latest first */
  rejectedBefore: Array<{ draftId: string; address: string; by: string; at: string; reason: string[] }>
  /** Whether a person has answered any of it */
  answered: boolean
  builtAt: string
  suggestedId?: string
  pages: Array<{ address: string; link?: string; fetchedAt: string; checkId: string }>
  /** The most pages it can have, only if it has that many, so that no more can be added */
  fullAt?: number
  missing: string[]
  groups: MarkGroup[]
  parts: Array<{ heading: string; mayAnswer: string[]; evidence: EvidenceShown }>
  /** Undefined once a person has decided */
  likelyMatches?: {
    /** Whether the validator could read the published list. If not, published is empty */
    publishedRead: boolean
    published: Array<{ id: string; name: string; provider: string; reason: string }>
    waitingForReview: Array<{ draftId: string; name?: string; provider?: string; reason: string }>
  }
}

/** The name of a draft's scheme, as a person gave it or as it was found */
export function draftName(draft: Draft): string | undefined {
  const read = draft.items.name?.values.find(found => typeof found.value === 'string')?.value as string | undefined
  const given = draft.items.name?.correction
  return typeof given === 'string' ? given : read
}

/** The draft for a page that only shows it. Its data items are grouped by mark, in the order scheme pages use */
export function draftShown(draft: Draft, lists: Lists): DraftShown {
  const place = (name: string) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length)
  const names = Object.keys(draft.items).sort((a, b) => place(a) - place(b) || a.localeCompare(b))
  return {
    id: draft.id,
    name: draftName(draft),
    state: DRAFT_STATES[draft.state] ?? draft.state,
    waiting: draft.state === 'waiting-for-review',
    beingPublished: draft.state === 'being-published',
    decision: draft.decision
      ? {
          by: draft.decision.decidedBy,
          at: dateTimeShown(draft.decision.decidedAt),
          schemeId: draft.decision.schemeId ?? undefined,
          reason: draft.decision.reason?.split('\n'),
        }
      : undefined,
    rejectedBefore: (draft.rejectedBefore ?? []).map(rejected => ({
      draftId: rejected.draftId,
      address: rejected.address,
      by: rejected.rejectedBy,
      at: dateTimeShown(rejected.rejectedAt),
      reason: rejected.reason.split('\n'),
    })),
    answered: Object.values(draft.items).some(item => item.answered),
    builtAt: dateTimeShown(draft.builtAt),
    suggestedId: draft.suggestedId ?? undefined,
    pages: draft.pages.map(page => ({
      address: page.address,
      link: isSecureAddress(page.address) ? page.address : undefined,
      fetchedAt: dateTimeShown(page.fetchedAt),
      checkId: page.checkId,
    })),
    fullAt: draft.pages.length >= MOST_PAGES ? MOST_PAGES : undefined,
    missing: draft.missing.map(labelOf),
    groups: [
      ...MARKS.map(({ mark, heading, about }) => ({
        heading,
        about,
        items: names
          .filter(itemName => draft.items[itemName].mark === mark)
          .map(itemName => itemShown(itemName, draft.items[itemName], lists)),
      })),
      // A mark the website does not know yet, so that nothing the validator found is left off the page
      {
        heading: 'Other',
        about: 'The validator marked these in a way this page does not know yet.',
        items: names
          .filter(itemName => !MARKS.some(({ mark }) => draft.items[itemName].mark === mark))
          .map(itemName => itemShown(itemName, draft.items[itemName], lists)),
      },
    ].filter(group => group.items.length > 0),
    parts: draft.parts.map(part => ({
      heading: part.heading,
      mayAnswer: part.mayAnswer.map(labelOf),
      evidence: evidenceShown(part.evidence),
    })),
    likelyMatches: !draft.likelyMatches
      ? undefined
      : {
          publishedRead: draft.likelyMatches.published !== null,
          published: (draft.likelyMatches.published ?? []).map(scheme => ({
            id: scheme.id,
            name: scheme.name,
            provider: scheme.provider,
            reason: MATCH_REASONS[scheme.reason] ?? scheme.reason,
          })),
          waitingForReview: draft.likelyMatches.waitingForReview.map(other => ({
            draftId: other.draftId,
            name: other.name ?? undefined,
            provider: other.provider ?? undefined,
            reason: MATCH_REASONS[other.reason] ?? other.reason,
          })),
        },
  }
}
