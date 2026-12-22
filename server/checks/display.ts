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
  approved: 'Approved',
  rejected: 'Rejected',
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
  /** Whether it has not ended yet */
  underWay: boolean
}

export function checkShown(check: Check): CheckShown {
  return {
    id: check.id,
    address: check.address,
    state: STATES[check.state] ?? { text: check.state, colour: 'grey' },
    reason: check.reason ? (REASONS[check.reason] ?? check.reason) : undefined,
    requestedBy: check.requestedBy,
    requestedAt: dateTimeShown(check.requestedAt),
    finishedAt: check.finishedAt ? dateTimeShown(check.finishedAt) : undefined,
    // Only once the page is read is it known which draft it is in
    draftId: check.state === 'ready-for-review' ? check.draftId : undefined,
    underWay: check.state === 'waiting' || check.state === 'being-checked',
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
  }
}

export interface DraftShown {
  id: string
  /** The name found, if one was found, for the heading */
  name?: string
  state: string
  builtAt: string
  suggestedId?: string
  pages: Array<{ address: string; link?: string; fetchedAt: string; checkId: string }>
  missing: string[]
  groups: MarkGroup[]
  parts: Array<{ heading: string; mayAnswer: string[]; evidence: EvidenceShown }>
  /** Undefined once the draft has been approved or rejected */
  likelyMatches?: {
    /** Whether the validator could read the published list. If not, published is empty */
    publishedRead: boolean
    published: Array<{ id: string; name: string; provider: string; reason: string }>
    waitingForReview: Array<{ draftId: string; name?: string; provider?: string; reason: string }>
  }
}

/** The draft for a page that only shows it. Its data items are grouped by mark, in the order scheme pages use */
export function draftShown(draft: Draft, lists: Lists): DraftShown {
  const place = (name: string) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length)
  const names = Object.keys(draft.items).sort((a, b) => place(a) - place(b) || a.localeCompare(b))
  const name = draft.items.name?.values.find(found => typeof found.value === 'string')?.value as string | undefined
  return {
    id: draft.id,
    name,
    state: DRAFT_STATES[draft.state] ?? draft.state,
    builtAt: dateTimeShown(draft.builtAt),
    suggestedId: draft.suggestedId ?? undefined,
    pages: draft.pages.map(page => ({
      address: page.address,
      link: isSecureAddress(page.address) ? page.address : undefined,
      fetchedAt: dateTimeShown(page.fetchedAt),
      checkId: page.checkId,
    })),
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
