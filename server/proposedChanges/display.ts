import { itemShown, labelOf, type FoundShown } from '../checks/display'
import isSecureAddress from '../checks/addresses'
import { hrefOf } from '../checks/review'
import type { Lists, Scheme } from '../data/fundingData/types'
import type { ProposedChange, ProposedChangeSummary, ProposedItem } from '../data/validator/types'
import { dateShown, dateTimeShown, ORDER, shown } from '../schemes/display'
import { isToClose } from './closing'

/**
 * How proposed changes to published schemes are shown to people. The words of the page are passed on as they are and
 * shown as plain text: the templates escape them, and they are never marked as safe.
 */

const STATES: Record<string, string> = {
  'waiting-for-review': 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
}

const inOrder = (a: string, b: string) => {
  const place = (name: string) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length)
  return place(a) - place(b) || a.localeCompare(b)
}

/** Why it is there. At least one is true */
const reasonsShown = ({ reasons, closingDatePassed }: Pick<ProposedChange, 'reasons' | 'closingDatePassed'>) => ({
  pageChanged: reasons.includes('page-changed'),
  pageGone: reasons.includes('page-gone'),
  closingDatePassed: reasons.includes('closing-date-passed') && closingDatePassed && dateShown(closingDatePassed),
})

export function summaryShown(change: ProposedChangeSummary) {
  return {
    href: `/proposed-changes/${encodeURIComponent(change.id)}`,
    name: change.schemeName,
    address: change.address,
    ...reasonsShown(change),
    differs: [...change.items].sort(inOrder).map(labelOf),
    foundAt: dateTimeShown(change.foundAt),
    outOfDate: change.outOfDate === true,
  }
}

/** A data item that differs, for its own page and beside its question on the review */
export interface ProposedItemShown extends FoundShown {
  /** Its question on the review */
  href: string
  published: string[]
}

const published = (name: string, item: ProposedItem, scheme: Scheme | undefined) =>
  scheme ? (scheme as unknown as Record<string, unknown>)[name] : item.published

/** @param scheme the scheme as it is now. Without it, what was published when the change was found is shown */
export function itemsShown(change: ProposedChange, scheme: Scheme | undefined, lists: Lists): ProposedItemShown[] {
  return Object.entries(change.items ?? {})
    .sort(([a], [b]) => inOrder(a, b))
    .map(([name, item]) => ({
      ...itemShown(name, { ...item, correction: null, answered: false }, lists, []),
      unclear: item.mark === 'unclear',
      parts: [],
      href: name === 'amount' ? '#amountMin' : hrefOf(name),
      published: shown(name, published(name, item, scheme), lists),
    }))
}

export function changeShown(change: ProposedChange) {
  return {
    id: change.id,
    name: change.schemeName,
    schemeId: change.schemeId,
    state: STATES[change.state] ?? change.state,
    waiting: change.state === 'waiting-for-review',
    withdrawn: change.state === 'withdrawn',
    ...reasonsShown(change),
    toClose: isToClose(change),
    sentToHomePage: change.pageGone?.sentToHomePage === true,
    goneFoundAt: change.pageGone && dateTimeShown(change.pageGone.foundAt),
    lastRead: change.lastRead && { at: dateTimeShown(change.lastRead.readAt), lines: change.lastRead.lines },
    approved: change.state === 'approved',
    outOfDate: change.outOfDate === true,
    address: change.address,
    link: isSecureAddress(change.address) ? change.address : undefined,
    foundAt: dateTimeShown(change.foundAt),
    updatedAt: change.updatedAt === change.foundAt ? undefined : dateTimeShown(change.updatedAt),
    /** Whether the details are still held. They go with the copies of the page, some time after it has ended */
    held: change.items !== null,
    linesRemoved: change.linesRemoved ?? [],
    linesAdded: change.linesAdded ?? [],
    decision: change.decision && {
      by: change.decision.decidedBy,
      at: dateTimeShown(change.decision.decidedAt),
      reason: change.decision.reason?.split('\n'),
    },
  }
}
