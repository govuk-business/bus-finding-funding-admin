import type { FundingData } from '../data/fundingData/fundingData'
import FundingDataError, { type Problem } from '../data/fundingData/fundingDataError'
import type { ChangeSet, Lists, Scheme, SchemeInSet } from '../data/fundingData/types'
import type { Conversion, RowProblems } from './convert'
import { SHEETS } from './readWorkbook'

/**
 * What loading a workbook would change in the published schemes, and the set of changes that saves it. The funding data
 * API does the comparing: the workbook's schemes are sent to it to check, without saving, and it says which would be
 * added, changed or closed, and which stay the same.
 */

/**
 * Where the schemes came from. The name stays the same from one upload to the next, so that the API can tell which
 * schemes came from the workbook before. Every scheme copied from the old API has this origin too.
 */
export const WORKBOOK_ORIGIN = { kind: 'workbook', reference: 'one-platform-workbook' } as const

/** The most schemes the API takes in one set */
export const MOST_CHANGES = 1000

/** How many times the rows are sent to the API to check, taking out those it refuses each time, before giving up */
const MOST_CHECKS = 3

export type Closure = 'closed-cyclical' | 'closed-permanent'

export interface CheckedRow {
  id: string
  name: string
  sheet: string
  row: number
}

/** One property of a scheme that would change. Each value is one or more lines to show */
export interface Difference {
  label: string
  before: string[]
  after: string[]
}

export interface ChangedRow extends CheckedRow {
  /** The change closes the scheme */
  closes: boolean
  differences: Difference[]
}

/** A published scheme that came from the workbook before */
export interface HeldScheme {
  id: string
  name: string
  status: string
  version: number
  /** Open, so that the person can choose to close it */
  canClose: boolean
}

export interface Check {
  /** What was read from the workbook, with any rows that the API refused moved to the rows with a problem */
  conversion: Conversion
  added: CheckedRow[]
  changed: ChangedRow[]
  unchanged: CheckedRow[]
  /** Came from the workbook before, and are still in it, but their rows have a problem. They stay as they are */
  heldWithProblems: HeldScheme[]
  /** Came from the workbook before, and are no longer in it. They stay as they are unless the person closes them */
  notInWorkbook: HeldScheme[]
  /** The version each scheme in the workbook was checked against, to send back when saving */
  versions: Map<string, number>
  /** The published copy of each scheme that can be closed, to send back closed */
  closable: Map<string, Scheme>
}

const CLOSED = new Set(['closed-cyclical', 'closed-permanent'])

/** Labels for the properties of a scheme, in the order they are shown */
const LABELS: Record<string, string> = {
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
  sourceType: 'Source type',
  checkedBy: 'Who checked it',
}
const ORDER = Object.keys(LABELS)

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

function dateShown(value: string): string {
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

function differences(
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

/** A problem the API found, in words for whoever keeps the workbook */
export function describeProblem(problem: Problem): string {
  return problem.field ? `${problem.field}: ${problem.message}` : problem.message
}

/** The problems the API found with each row it was sent, by the row's place, or nothing if they are not all like that */
function refusedRows(error: unknown, sent: number): Map<number, string[]> | undefined {
  if (!(error instanceof FundingDataError) || error.kind !== 'problems' || error.problems.length === 0) {
    return undefined
  }
  const byRow = new Map<number, string[]>()
  for (const problem of error.problems) {
    if (problem.index === undefined || problem.index < 0 || problem.index >= sent) {
      return undefined
    }
    byRow.set(problem.index, [
      ...(byRow.get(problem.index) ?? []),
      `The funding data API refused it: ${describeProblem(problem)}`,
    ])
  }
  return byRow
}

const SHEET_ORDER = Object.keys(SHEETS)
const inWorkbookOrder = (a: RowProblems, b: RowProblems) =>
  SHEET_ORDER.indexOf(a.sheet) - SHEET_ORDER.indexOf(b.sheet) || a.row - b.row

type Outcome = Awaited<ReturnType<FundingData['sendChangeSet']>>['results'][number]

/**
 * Takes out the rows whose successor_id is no longer a row that can be loaded, as convertWorkbook does, and adds them to
 * `refused`. Done again until nothing changes, because a scheme taken out stops the one it replaces, and so on.
 */
function withoutLostSuccessors(rows: Conversion['ready'], refused: RowProblems[]): Conversion['ready'] {
  let kept = rows
  let changed = true
  while (changed) {
    const ids = new Set(kept.map(({ scheme }) => scheme.id))
    const lost = kept.filter(({ scheme }) => scheme.replacedBy && !ids.has(scheme.replacedBy))
    lost.forEach(({ sheet, row, scheme }) =>
      refused.push({
        id: scheme.id,
        sheet,
        row,
        problems: [`successor_id ${scheme.replacedBy} is not a scheme that can be loaded`],
      }),
    )
    kept = kept.filter(item => !lost.includes(item))
    changed = lost.length > 0
  }
  return kept
}

/**
 * Sends the rows that can be loaded to the API to check, without saving. A row that the API refuses, although it passed
 * the checks here, is moved to the rows with a problem, and the rest are checked again.
 */
async function checkWithApi(
  fundingData: FundingData,
  read: Conversion,
): Promise<{ conversion: Conversion; outcomes: Map<string, Outcome> }> {
  let { ready } = read
  const refused: RowProblems[] = []
  const withRefused = (): Conversion => ({
    ...read,
    ready,
    rejected: [...read.rejected, ...refused].sort(inWorkbookOrder),
  })

  for (let check = 1; ready.length > 0; check += 1) {
    try {
      // Each check depends on the answer to the one before
      // eslint-disable-next-line no-await-in-loop
      const result = await fundingData.sendChangeSet({
        mode: 'check-only',
        origin: WORKBOOK_ORIGIN,
        changes: ready.map(({ scheme }) => ({ scheme })),
      })
      return { conversion: withRefused(), outcomes: new Map(result.results.map(outcome => [outcome.id, outcome])) }
    } catch (error) {
      const byRow = refusedRows(error, ready.length)
      if (!byRow) {
        throw error
      }
      const sent = ready
      sent.forEach(({ sheet, row, scheme }, index) => {
        const problems = byRow.get(index)
        if (problems) refused.push({ id: scheme.id, sheet, row, problems })
      })
      ready = withoutLostSuccessors(
        sent.filter((_, index) => !byRow.has(index)),
        refused,
      )
      if (ready.length > 0 && check === MOST_CHECKS) {
        throw error
      }
    }
  }
  return { conversion: withRefused(), outcomes: new Map() }
}

/** Checks what loading the workbook's rows would change. Nothing is saved */
export async function checkWorkbook(fundingData: FundingData, read: Conversion, lists: Lists): Promise<Check> {
  const { conversion, outcomes } = await checkWithApi(fundingData, read)
  const { schemes: held } = await fundingData.listSchemeOrigins({
    kind: WORKBOOK_ORIGIN.kind,
    reference: WORKBOOK_ORIGIN.reference,
  })
  const heldById = new Map(held.map(scheme => [scheme.id, scheme]))

  const outcomeOf = (id: string) => {
    const outcome = outcomes.get(id)
    if (!outcome) {
      throw new FundingDataError('unexpected', 'The funding data API did not say what would happen to every scheme')
    }
    return outcome
  }
  const rowsWith = (wanted: Array<Outcome['outcome']>) =>
    conversion.ready.filter(({ scheme }) => wanted.includes(outcomeOf(scheme.id).outcome))

  const inWorkbook = new Set(conversion.ready.map(({ scheme }) => scheme.id))
  const withProblems = new Set(conversion.rejected.map(({ id }) => id))
  const notInSet = held.filter(scheme => !inWorkbook.has(scheme.id))
  const changing = rowsWith(['changed', 'closed'])

  // The published copy is needed to compare a changed scheme, and to close one
  // Nothing can be closed unless something can be loaded, because a workbook with no row to load is probably broken
  const needed =
    changing.length > 0 ||
    (conversion.ready.length > 0 && notInSet.some(({ id, status }) => !withProblems.has(id) && !CLOSED.has(status)))
  const published = new Map(needed ? (await fundingData.listSchemes()).schemes.map(scheme => [scheme.id, scheme]) : [])

  const checked = ({ sheet, row, scheme }: (typeof conversion.ready)[number]): CheckedRow => ({
    id: scheme.id,
    name: scheme.name,
    sheet,
    row,
  })
  const heldScheme = ({ id, name, status, version }: (typeof held)[number]): HeldScheme => ({
    id,
    name,
    status: shown('status', status, lists)[0]!,
    version,
    canClose: !withProblems.has(id) && !CLOSED.has(status) && published.has(id),
  })
  const notInWorkbook = notInSet.filter(({ id }) => !withProblems.has(id)).map(heldScheme)

  return {
    conversion,
    added: rowsWith(['added']).map(checked),
    changed: changing.map(ready => {
      const { scheme } = ready
      const { sourceType, checkedBy } = heldById.get(scheme.id) ?? {}
      const before = { ...published.get(scheme.id), sourceType, checkedBy }
      const outcome = outcomeOf(scheme.id)
      return {
        ...checked(ready),
        closes: outcome.outcome === 'closed',
        differences: differences(before, scheme, outcome.changedProperties ?? [], lists),
      }
    }),
    unchanged: rowsWith(['unchanged']).map(checked),
    heldWithProblems: notInSet.filter(({ id }) => withProblems.has(id)).map(heldScheme),
    notInWorkbook,
    versions: new Map(
      [...outcomes.values()].flatMap(({ id, version }) => (version == null ? [] : [[id, version] as const])),
    ),
    closable: new Map(notInWorkbook.filter(({ canClose }) => canClose).map(({ id }) => [id, published.get(id)!])),
  }
}

/** Today in the UK, as the API writes a date */
export function today(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)
}

/**
 * The set that saves the workbook: every row that can be loaded, at the version it was checked against, and each scheme
 * the person chose to close. The API saves all of it or nothing, and refuses it if any scheme has changed since the check.
 */
export function changesToSave(check: Check, closures: Map<string, Closure>, on: string): ChangeSet {
  const versionOf = new Map(check.notInWorkbook.map(({ id, version }) => [id, version]))
  const closing = [...closures].flatMap(([id, status]) => {
    const scheme = check.closable.get(id)
    return scheme
      ? [{ scheme: { ...scheme, status, statusCheckedOn: on } as SchemeInSet, version: versionOf.get(id) }]
      : []
  })
  return {
    mode: 'save',
    origin: WORKBOOK_ORIGIN,
    changes: [
      ...check.conversion.ready.map(({ scheme }) => ({ scheme, version: check.versions.get(scheme.id) ?? null })),
      ...closing,
    ],
  }
}
