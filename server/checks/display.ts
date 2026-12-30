import type { Lists } from '../data/fundingData/types'
import type {
  AiReading,
  Check,
  CheckGroup,
  Draft,
  DraftItem,
  Evidence,
  FoundValue,
  Mark,
} from '../data/validator/types'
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
function stateShown({ state, draftState }: Pick<Check, 'state' | 'draftState'>): { text: string; colour: string } {
  if (state === 'ready-for-review' && draftState && draftState !== 'waiting-for-review') {
    return { text: DRAFT_STATES[draftState] ?? draftState, colour: DECIDED_COLOURS[draftState] ?? 'grey' }
  }
  return STATES[state] ?? { text: state, colour: 'grey' }
}

/** Whether a draft can be deleted. An approved one is the record of who approved a scheme, so it stays */
export const canDeleteDraft = (state: string | undefined) => state === 'waiting-for-review' || state === 'rejected'

/** The page that deletes a check, if it can be deleted. One whose page was read goes with its draft */
const deleteCheckHref = ({ id, state }: Check) =>
  state === 'could-not-be-checked' ? `/checks/${encodeURIComponent(id)}/delete` : undefined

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
  /** The page that deletes it, if it can be deleted */
  deleteAddress?: string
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
    deleteAddress: deleteCheckHref(check),
  }
}

/** The most pages of one draft that are listed by address. The rest are counted */
const PAGES_LISTED = 3

/** One row of the list: a draft, or a check that has no draft */
export interface GroupShown {
  /** The name of the draft's scheme, or the address of the page if there is no draft */
  name: string
  /** The draft's page, or the check's */
  href: string
  hasDraft: boolean
  /** The addresses of the first pages that were read for the draft */
  pages: string[]
  /** How many more were read */
  morePages: number
  /** The pages asked for as additions to the draft that are not in it: still to be read, or they could not be */
  notRead: Array<{ address: string; href: string; state: string }>
  state: { text: string; colour: string }
  /** When a page was last asked for, and by whom */
  lastAskedAt: string
  lastAskedBy: string
  /** The page that deletes the draft or the check, if it can be deleted, and what it deletes */
  deletes?: { href: string; text: string }
}

/** As it is listed, where every address starts the same way */
const withoutHttps = (address: string) => address.replace(/^https:\/\//, '')

const checkHref = (check: Check) => `/checks/${encodeURIComponent(check.id)}`

export function groupShown({ draftId, draftState, schemeName, checks }: CheckGroup): GroupShown {
  const last = checks[checks.length - 1]!
  const common = { lastAskedAt: dateTimeShown(last.requestedAt), lastAskedBy: last.requestedBy }
  if (!draftId) {
    const href = checkHref(last)
    const deleteHref = deleteCheckHref(last)
    return {
      ...common,
      name: withoutHttps(last.address),
      href,
      hasDraft: false,
      pages: [],
      morePages: 0,
      notRead: [],
      state: stateShown(last),
      deletes: deleteHref ? { href: deleteHref, text: 'Delete check' } : undefined,
    }
  }
  const href = `/drafts/${encodeURIComponent(draftId)}`
  const read = checks.filter(check => check.state === 'ready-for-review')
  // One that was asked for again, since it could not be read, is only shown as it is now
  const notRead = checks.filter(
    (check, place) =>
      check.state !== 'ready-for-review' && !checks.slice(place + 1).some(later => later.address === check.address),
  )
  return {
    ...common,
    name: schemeName?.trim() || 'No name found',
    href,
    hasDraft: true,
    pages: read.slice(0, PAGES_LISTED).map(check => withoutHttps(check.address)),
    morePages: Math.max(read.length - PAGES_LISTED, 0),
    notRead: notRead.map(check => ({
      address: withoutHttps(check.address),
      href: checkHref(check),
      state: stateShown(check).text.toLowerCase(),
    })),
    state: stateShown({ state: 'ready-for-review', draftState }),
    deletes: canDeleteDraft(draftState)
      ? { href: `${href}/delete`, text: read.length > 1 ? `Delete draft and its ${read.length} pages` : 'Delete draft' }
      : undefined,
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

export function evidenceShown(evidence: Evidence): EvidenceShown {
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
  /**
   * How it is tagged if the validator's AI reader suggested it, and not set for what code read. A suggestion is never
   * filled in for the person: see review.ts
   */
  aiTag?: string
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

export const labelOf = (name: string) => LABELS[name] ?? name

/** What the validator puts in a value's evidence when its AI reader read it */
const READ_BY_AI = 'ai'

/** The model the validator names for its made-up reader. It calls no model, and is for trying these pages out */
const MADE_UP = 'made-up'

/** If the made-up reader read any page of a draft, nothing on the draft is passed off as read by an AI model */
const isMadeUp = (readings: AiReading[]) => readings.some(reading => reading.model === MADE_UP)

/** Whether the validator's AI reader suggested a value, and its code did not read it */
export const suggestedByAi = (found: FoundValue) =>
  found.evidence.length > 0 && found.evidence.every(evidence => evidence.readBy === READ_BY_AI)

/** The tag on what the AI reader suggested. The pages are worded for an AI model, so the made-up reader's tag says so */
const aiTagFor = (readings: AiReading[]) => (isMadeUp(readings) ? 'Read by AI (made up)' : 'Read by AI')

/** What the AI reader took a page to be */
const PAGE_KINDS: Record<string, string> = {
  'one-scheme': 'a page about one scheme',
  'several-schemes': 'a page that lists several schemes',
  'not-funding': 'a page that is not about funding',
}

/** Why a page was not read by the AI reader, and what a person can do about it. The reasons are the validator's */
const WHY_NOT_READ: Record<string, string> = {
  'took-too-long': 'The AI model took too long to answer. Check the page again to retry.',
  busy: 'The AI service was busy. Check the page again later.',
  declined: 'The AI model would not read this page. Checking it again is unlikely to help.',
  'cut-short': 'The AI model’s answer was too long to finish. Checking the page again may not help.',
  'page-too-long': 'The page is too long to send to the AI model.',
  'monthly-limit-reached': 'This month’s spending limit for AI has been reached. Check the page again next month.',
  failed: 'Something went wrong. If it happens again, tell the team that runs the validator.',
}

/**
 * Where the AI reader found that a page says there is no limit, as a line to show with the page's sentence. It is not
 * a value, and the person still answers: in a published scheme a blank for either of these says exactly this.
 *
 * Only for sectors and areas. The validator never says it of an amount: it takes that as not said
 */
function noLimitShown(name: string, readings: AiReading[]): ValueShown[] {
  const said = (reading: AiReading) => {
    if (name === 'sectors') return { item: reading.sectors, text: 'The page says it is open to all sectors' }
    if (name === 'areas') return { item: reading.areas, text: 'The page says it covers the whole of the UK' }
    return undefined
  }
  return readings.flatMap(reading => {
    const found = said(reading)
    if (reading.outcome !== 'read' || found?.item?.said !== 'no-limit' || !found.item.words?.trim()) return []
    const evidence = {
      address: reading.address,
      text: found.item.words,
      readBy: READ_BY_AI,
      fetchedAt: reading.fetchedAt,
    }
    return [{ lines: [found.text], evidence: [evidenceShown(evidence)], aiTag: aiTagFor(readings) }]
  })
}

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

export function itemShown(name: string, item: DraftItem, lists: Lists, readings: AiReading[]): ItemShown {
  const values = item.values.map(found => {
    const lines = linesFor(name, found.value, lists)
    return {
      lines,
      asRead: found.asRead && !lines.includes(found.asRead) ? found.asRead : undefined,
      evidence: found.evidence.map(evidenceShown),
      aiTag: suggestedByAi(found) ? aiTagFor(readings) : undefined,
    }
  })
  return {
    name,
    label: labelOf(name),
    // A clear value stands by itself. What the AI reader said about it is then not shown
    values: item.mark === 'clear' ? values : [...values, ...noLimitShown(name, readings)],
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
        ...itemShown(name, item, lists, draft.aiReadings ?? []),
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
  canDelete: boolean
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
  /** What came of the validator's AI reader reading the pages. Not set if it was not asked to read any */
  ai?: AiShown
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

/** What came of the validator's AI reader reading a draft's pages */
export interface AiShown {
  /** The tag on what it suggested */
  tag: string
  /** Whether it was the validator's made-up reader, which uses no AI model. The page then warns of it at the top */
  madeUp: boolean
  /** Whether it read any of the pages. If not, the page must not say that it did */
  anyRead: boolean
  /** Whether anything on the page is tagged, so that the review can say how to treat it */
  suggested: boolean
  /**
   * Each page it was asked to read, and what came of it. `kind` is what it took the page to be, if it read it. `whyNot`
   * is why it did not, unless the validator gave a reason this website does not know
   */
  readings: Array<{ address: string; link?: string; readAt: string; kind?: string; whyNot?: string }>
  /** Whether it did not read one of the pages or more */
  anyNotRead: boolean
  /** The pages it took to list several schemes, each with the words that show it, if it gave any */
  severalSchemes: EvidenceShown[]
}

function aiShown(readings: AiReading[], groups: MarkGroup[]): AiShown | undefined {
  if (!readings.length) return undefined
  const wasRead = (reading: AiReading) => reading.outcome === 'read'
  return {
    tag: aiTagFor(readings),
    madeUp: isMadeUp(readings),
    anyRead: readings.some(wasRead),
    suggested: groups.some(group => group.items.some(item => item.values.some(value => value.aiTag))),
    readings: readings.map(reading => ({
      address: reading.address,
      link: isSecureAddress(reading.address) ? reading.address : undefined,
      readAt: dateTimeShown(reading.readAt),
      kind: wasRead(reading)
        ? (PAGE_KINDS[reading.pageKind ?? ''] ?? 'a page of a kind this website does not know')
        : undefined,
      whyNot: wasRead(reading) ? undefined : WHY_NOT_READ[reading.outcome],
    })),
    anyNotRead: !readings.every(wasRead),
    severalSchemes: readings
      .filter(reading => wasRead(reading) && reading.pageKind === 'several-schemes')
      .map(reading =>
        evidenceShown({
          address: reading.address,
          text: reading.pageKindWords ?? null,
          readBy: READ_BY_AI,
          fetchedAt: reading.fetchedAt,
        }),
      ),
  }
}

/**
 * What is said under a mark's heading. The validator's mark is what its code found. So where its code found nothing and
 * the AI reader says the page gives no limit, that is said too, and the heading does not contradict it
 */
const aboutShown = (mark: Mark, about: string, items: ItemShown[]) =>
  mark === 'page-does-not-say' && items.some(item => item.values.length > 0)
    ? 'The validator’s code found nothing for these. Anything shown here is tagged with what found it, for you to check.'
    : about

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
  const readings = draft.aiReadings ?? []
  const itemsWith = (has: (mark: Mark) => boolean) =>
    names
      .filter(itemName => has(draft.items[itemName].mark))
      .map(itemName => itemShown(itemName, draft.items[itemName], lists, readings))
  const groups = [
    ...MARKS.map(({ mark, heading, about }) => {
      const items = itemsWith(one => one === mark)
      return { heading, about: aboutShown(mark, about, items), items }
    }),
    // A mark the website does not know yet, so that nothing the validator found is left off the page
    {
      heading: 'Other',
      about: 'The validator marked these in a way this page does not know yet.',
      items: itemsWith(one => !MARKS.some(({ mark }) => one === mark)),
    },
  ].filter(group => group.items.length > 0)
  return {
    id: draft.id,
    name: draftName(draft),
    state: DRAFT_STATES[draft.state] ?? draft.state,
    waiting: draft.state === 'waiting-for-review',
    canDelete: canDeleteDraft(draft.state),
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
    ai: aiShown(readings, groups),
    fullAt: draft.pages.length >= MOST_PAGES ? MOST_PAGES : undefined,
    missing: draft.missing.map(labelOf),
    groups,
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
