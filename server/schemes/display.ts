import type { Lists } from '../data/fundingData/types'

/**
 * How a scheme's values are shown to people: a label for each property, the names of codes from the fixed lists, dates
 * and amounts written out, and what an empty value means. Used by the workbook check and by the pages for one scheme.
 */

/** One property of a scheme that would change. Each value is one or more lines to show */
export interface Difference {
  label: string
  before: string[]
  after: string[]
}

/** Labels for the properties of a scheme, in the order they are shown */
export const LABELS: Record<string, string> = {
  name: 'Name',
  type: 'Type',
  provider: 'Provider',
  summary: 'Summary',
  whoCanApply: 'Who can apply',
  url: 'Web page',
  applicationUrl: 'Where to apply',
  status: 'Status',
  statusCheckedOn: 'Status checked on',
  replacedBy: 'Replaced by',
  nextRound: 'Next round',
  checkedOn: 'Checked on',
  reviewBy: 'Check again by',
  areas: 'Areas',
  amount: 'Amount',
  sectors: 'Sectors',
  purposes: 'Purposes',
  businessStages: 'Business stages',
  legalStructures: 'Types of organisation',
  spendTypes: 'What the money can be spent on',
  closesOn: 'Closes on',
  supportSpeed: 'How soon the money comes',
  decisionTime: 'How long a decision takes',
  matchFundingRequired: 'Match funding needed',
  matchFundingPercent: 'Match funding percentage',
  premisesRequired: 'Premises needed',
  premisesTenure: 'Premises owned or rented',
  interestRate: 'Interest rate',
  repaymentTerm: 'Repayment term',
  fees: 'Fees',
  contribution: 'Contribution',
  paidInArrears: 'Paid in arrears',
  subsidyControlApplies: 'Subsidy control applies',
  investmentType: 'Investment type',
  ownershipExchangeRequired: 'Shares given to investors',
  followOnInvestmentAvailable: 'Follow-on investment',
  eligibility: 'Eligibility',
  sourceType: 'How it was found',
  checkedBy: 'Who checked it',
}
export const ORDER = Object.keys(LABELS)

/** What an empty value means, where it means more than "none" */
const EMPTY: Record<string, string> = {
  areas: 'The whole of the UK',
  amount: 'No limit',
  sectors: 'Any',
  purposes: 'Any',
  businessStages: 'Any',
  legalStructures: 'Any',
  closesOn: 'No deadline',
}

const DATES = new Set(['statusCheckedOn', 'checkedOn', 'reviewBy', 'closesOn'])

/** The list in GET /v1/lists that names each code a property holds */
const LIST_FOR: Record<string, keyof Lists> = {
  type: 'fundingTypes',
  status: 'statuses',
  sourceType: 'sourceTypes',
  sectors: 'sectors',
  purposes: 'purposes',
  businessStages: 'businessStages',
  legalStructures: 'legalStructures',
  spendTypes: 'spendTypes',
  supportSpeed: 'supportSpeeds',
}

const pounds = (amount: number) => `£${amount.toLocaleString('en-GB')}`

export function dateShown(value: string): string {
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** A value of a scheme, as lines to show a person, with each code given its name */
export function shown(property: string, value: unknown, lists: Lists): string[] {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
    return [EMPTY[property] ?? 'None']
  }
  // A person's name is not shown or kept on the page
  if (property === 'checkedBy') return ['Not shown']
  if (typeof value === 'boolean') return [value ? 'Yes' : 'No']
  if (DATES.has(property) && typeof value === 'string') return [dateShown(value)]

  const list = LIST_FOR[property]
  if (list) {
    const names = new Map((lists[list] as Array<{ code: string; name: string }>).map(item => [item.code, item.name]))
    return [
      [value]
        .flat()
        .map(code => names.get(String(code)) ?? String(code))
        .join(', '),
    ]
  }
  if (property === 'amount') {
    const { min, max } = value as { min?: number | null; max?: number | null }
    if (min != null && max != null) return [`${pounds(min)} to ${pounds(max)}`]
    if (max != null) return [`Up to ${pounds(max)}`]
    return min != null ? [`From ${pounds(min)}`] : [EMPTY.amount]
  }
  if (property === 'areas') {
    const areas = value as {
      countries?: string[] | null
      regions?: string[] | null
      localAuthorities?: string[] | null
    }
    const names = new Map(lists.areas.map(area => [area.code, area.name]))
    const lines = [
      areas.countries?.length ? `Countries: ${areas.countries.join(', ')}` : '',
      areas.regions?.length ? `Regions: ${areas.regions.join(', ')}` : '',
      areas.localAuthorities?.length
        ? `Local authorities: ${areas.localAuthorities.map(code => names.get(code) ?? code).join(', ')}`
        : '',
    ].filter(Boolean)
    return lines.length ? lines : [EMPTY.areas]
  }
  if (Array.isArray(value)) return value.map(String)
  return [String(value)]
}

/** The properties that differ, in the order they are shown, with their values before and after */
export function differences(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  properties: string[],
  lists: Lists,
): Difference[] {
  const place = (property: string) => (ORDER.includes(property) ? ORDER.indexOf(property) : ORDER.length)
  return [...properties]
    .sort((a, b) => place(a) - place(b))
    .map(property => ({
      label: LABELS[property] ?? property,
      before: shown(property, before[property], lists),
      after: shown(property, after[property], lists),
    }))
}

/** The details that only a scheme of one type has, as the API's rules say */
const DETAILS_FOR_TYPE: Record<string, string[]> = {
  loan: ['interestRate', 'repaymentTerm', 'fees'],
  grant: ['contribution', 'paidInArrears', 'subsidyControlApplies'],
  equity: ['investmentType', 'ownershipExchangeRequired', 'followOnInvestmentAvailable'],
}
const TYPE_DETAILS = new Set(Object.values(DETAILS_FOR_TYPE).flat())

/** Held for each scheme, but not in its published format */
const NOT_PUBLISHED = new Set(['sourceType', 'checkedBy'])

export interface Row {
  label: string
  lines: string[]
}

/**
 * Every published property of a scheme, in the order they are shown, with the details for other types of scheme left
 * out. The ID is not included, because pages show it on its own
 */
export function schemeRows(scheme: object, lists: Lists): Row[] {
  const values = scheme as Record<string, unknown>
  const type = typeof values.type === 'string' ? values.type : ''
  return ORDER.filter(property => !NOT_PUBLISHED.has(property))
    .filter(property => !TYPE_DETAILS.has(property) || DETAILS_FOR_TYPE[type]?.includes(property))
    .map(property => ({ label: LABELS[property], lines: shown(property, values[property], lists) }))
}

/** The name of a code from one of the fixed lists, or the code itself if the list does not have it */
export function nameOf(list: keyof Lists, code: string | null | undefined, lists: Lists): string {
  if (!code) return 'None'
  const item = (lists[list] as Array<{ code: string; name: string }>).find(value => value.code === code)
  return item?.name ?? code
}

/** Where a scheme came from, in words */
export function originShown(origin: { kind: string; reference?: string | null } | undefined): string {
  if (!origin) return 'Not known'
  switch (origin.kind) {
    case 'workbook':
      return `Loaded from a workbook (${origin.reference})`
    case 'validator':
      return `Found by the validator at ${origin.reference}`
    case 'entered-by-hand':
      return 'Entered by hand'
    default:
      return origin.kind
  }
}

/** A moment, as a date and time in the UK, such as "18 December 2026 at 1:04pm" */
export function dateTimeShown(value: string): string {
  const moment = new Date(value)
  if (Number.isNaN(moment.getTime())) return value
  const date = moment.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/London',
  })
  const time = moment
    .toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Europe/London' })
    .replace(' ', '')
    .toLowerCase()
  return `${date} at ${time}`
}

/**
 * What differs between two copies of a scheme, as a person sees it. A value held in a different way that is shown the
 * same, such as an empty list and none, is not a difference. The ID never changes, so it is not compared
 */
export function shownChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  lists: Lists,
): Difference[] {
  const properties = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(property => property !== 'id')
  return differences(before, after, properties, lists).filter(
    difference => JSON.stringify(difference.before) !== JSON.stringify(difference.after),
  )
}
