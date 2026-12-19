import type { Lists, SchemeInSet } from '../data/fundingData/types'
import {
  BUSINESS_STAGES,
  GOALS,
  INVESTMENT_TYPES,
  SECTORS,
  SPEND_TYPES,
  STATUSES,
  SUPPORT_SPEEDS,
  UK_WIDE_AREAS,
} from './mapping'
import { FORMULA_ERROR, SHEETS, type Cell, type Workbook, type WorkbookRow } from './readWorkbook'

/**
 * Turns the rows of TPX's One Platform schema workbook into schemes in the funding data API's format, using the
 * mappings in mapping.ts and the API's fixed lists. A row with any problem is not turned into a scheme. Its problems are
 * listed instead, in words that whoever keeps the workbook can act on, so that they can be put right there.
 *
 * Moved from the old TypeScript funding data API (src/tpx/convert.ts). The checks match the API's own, so that a row
 * that passes here is not refused by the API for the same reason.
 */

export interface RowProblems {
  id: string
  sheet: string
  row: number
  problems: string[]
}

export interface ReadyRow {
  sheet: string
  row: number
  scheme: SchemeInSet
}

export interface Conversion {
  /** Every row read, in the order of the sheets */
  rowCount: number
  ready: ReadyRow[]
  rejected: RowProblems[]
  /** Workbook columns that are not read */
  ignoredColumns: string[]
}

/** Columns that are read. record_kind is always "opportunity", so it is not kept */
const COLUMNS = new Set([
  'scheme_id',
  'scheme_name',
  'help_type',
  'source_type',
  'support_goals',
  'provider_name',
  'min_amount',
  'max_amount',
  'summary_what',
  'summary_who',
  'summary_criteria',
  'interest_rate_text',
  'repayment_terms_text',
  'fees',
  'speed_to_support',
  'premises_required',
  'premises_tenure',
  'successor_id',
  'next_round_signal',
  'application_url',
  'stage',
  'sectors',
  'entity_types',
  'status',
  'source_url',
  'area_level',
  'area_codes',
  'status_checked_date',
  'verified_date',
  'verified_by',
  'record_kind',
  'review_by_date',
  'match_funding_percentage',
  'match_funding_required',
  'max_project_cost_coverage',
  'decision_time_typical',
  'paid_in_arrears',
  'spend_type',
  'closing_date',
  'subsidy_control_applies',
  'investment_type',
  'ownership_exchange_required',
  'follow_on_investment_available',
])

const ANY = 'any'
const YES_NO: Record<string, boolean> = { yes: true, no: false }

// The same rules as the API's
const ID = /^[a-z0-9]+([_-][a-z0-9]+)*$/
const LONGEST_ID = 100
const HTTPS_ADDRESS = /^https:\/\/[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+(?::\d{1,5})?(?:[/?#]\S*)?$/u
const LARGEST_AMOUNT = 2147483647
const MOST_ELIGIBILITY_STATEMENTS = 100

/** The API's fixed lists, in the forms the checks need */
export interface Allowed {
  statuses: Set<string>
  sourceTypes: Set<string>
  spendTypes: Set<string>
  purposes: Set<string>
  businessStages: Set<string>
  legalStructures: Set<string>
  supportSpeeds: Set<string>
  /** Sector names in lower case, to their codes */
  sectors: Map<string, string>
  areas: Map<string, { name: string; level: string; districts: string[] }>
}

export function allowedFrom(lists: Lists): Allowed {
  const codes = (values: Array<{ code: string }> | undefined) => new Set((values ?? []).map(value => value.code))
  return {
    statuses: codes(lists.statuses),
    sourceTypes: codes(lists.sourceTypes),
    spendTypes: codes(lists.spendTypes),
    purposes: codes(lists.purposes),
    businessStages: codes(lists.businessStages),
    legalStructures: codes(lists.legalStructures),
    supportSpeeds: codes(lists.supportSpeeds),
    sectors: new Map((lists.sectors ?? []).map(sector => [sector.name.toLowerCase(), sector.code])),
    areas: new Map(
      (lists.areas ?? []).map(area => [
        area.code,
        { name: area.name, level: area.level, districts: area.districts ?? [] },
      ]),
    ),
  }
}

/** A code in lower case with underscores, the form the mapping keys use */
function key(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

function code(value: string): string {
  return key(value).replace(/_/g, '-')
}

/** The date as YYYY-MM-DD, or undefined if it is not a date the API can hold */
function isoDate(date: Date): string | undefined {
  const year = date.getUTCFullYear()
  return Number.isNaN(date.getTime()) || year < 1 || year > 9999 ? undefined : date.toISOString().slice(0, 10)
}

/** The entry for this key in a mapping, if the mapping has one of its own (not, for example, "constructor") */
function mapped<T>(mapping: Record<string, T>, value: string): T | undefined {
  return Object.hasOwn(mapping, value) ? mapping[value] : undefined
}

/** Reads one row, collecting its problems rather than stopping at the first */
class RowReader {
  readonly problems: string[] = []

  constructor(
    private readonly values: Record<string, Cell>,
    private readonly allowed: Allowed,
  ) {}

  problem(message: string): void {
    this.problems.push(message)
  }

  /** Text with line breaks and repeated spaces tidied, or undefined if it is blank */
  text(column: string): string | undefined {
    const value = this.values[column]
    if (value === null || value === undefined) return undefined
    if (value instanceof Date) return isoDate(value)
    const text = String(value).replace(/\s+/g, ' ').trim()
    return text === '' ? undefined : text
  }

  required(column: string): string {
    const text = this.text(column)
    if (text === undefined) this.problem(`${column} is missing`)
    return text ?? ''
  }

  /** A list separated by "|", as the workbook uses */
  list(column: string): string[] {
    return (this.text(column) ?? '')
      .split('|')
      .map(item => item.trim())
      .filter(Boolean)
  }

  url(column: string, required: boolean): string | undefined {
    const url = required ? this.required(column) : this.text(column)
    if (url && !HTTPS_ADDRESS.test(url)) this.problem(`${column} must be a web address starting https://, not ${url}`)
    return url
  }

  date(column: string, { required = false, allowRolling = false } = {}): string | undefined {
    const value = this.values[column]
    if (value instanceof Date && isoDate(value)) return isoDate(value)

    const text = this.text(column)
    if (text === undefined) {
      if (required) this.problem(`${column} is missing`)
      return undefined
    }
    if (allowRolling && text.toUpperCase() === 'ROLLING') return undefined
    // A real day, not one such as 30 February, which JavaScript would move to 2 March
    if (/^\d{4}-\d{2}-\d{2}$/.test(text) && isoDate(new Date(text)) === text) return text

    this.problem(`${column} must be a date${allowRolling ? ' or ROLLING' : ''}, not "${text}"`)
    return undefined
  }

  yesNo(column: string): boolean | undefined {
    const text = this.text(column)
    if (text === undefined) return undefined
    const answer = mapped(YES_NO, text.toLowerCase())
    if (answer === undefined) this.problem(`${column} must be Yes or No, not "${text}"`)
    return answer
  }

  amount(column: string, { max = LARGEST_AMOUNT }: { max?: number } = {}): number | undefined {
    const value = this.values[column]
    if (value === null || value === undefined || value === '') return undefined
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
      this.problem(`${column} must be a whole number from 0 to ${max}, not "${String(value)}"`)
      return undefined
    }
    return value
  }

  /** One value from a fixed list, or a value the mapping turns into one */
  choice(column: string, allowed: Set<string>, mapping: Record<string, string> = {}): string | undefined {
    const text = this.text(column)
    if (text === undefined) return undefined
    const value = mapped(mapping, key(text)) ?? code(text)
    if (!allowed.has(value)) {
      this.problem(`${column} "${text}" is not on our list and has no mapping`)
      return undefined
    }
    return value
  }

  /** Whether the list says "any", which means open to all. Listing it with other values is a problem */
  any(column: string, items: string[]): boolean {
    if (!items.some(item => item.toLowerCase() === ANY)) return false
    if (items.length > 1) this.problem(`${column} lists "any" with other values`)
    return true
  }

  /** Values from a fixed list. "any", or nothing, means open to all */
  choices(column: string, allowed: Set<string>, mapping: Record<string, string | string[]> = {}): string[] {
    const items = this.list(column)
    if (this.any(column, items)) return []

    const codes = items.flatMap(item => {
      const fromMapping = mapped(mapping, key(item))
      const result = fromMapping === undefined ? [code(item)] : ([] as string[]).concat(fromMapping)
      if (result.some(value => !allowed.has(value))) {
        this.problem(`${column} "${item}" is not on our list and has no mapping`)
      }
      return result
    })
    return [...new Set(codes)]
  }

  sectors(): string[] {
    const items = this.list('sectors')
    if (this.any('sectors', items)) return []

    const codes = items.flatMap(item => {
      const sector = this.allowed.sectors.get(item.toLowerCase())
      if (sector) return [sector]
      const sectors = mapped(SECTORS, key(item))
      if (sectors) return sectors
      this.problem(`sectors "${item}" is not on our list and has no mapping`)
      return []
    })
    const onList = new Set(this.allowed.sectors.values())
    for (const sector of new Set(codes)) {
      if (!onList.has(sector)) this.problem(`the mapping for sectors uses ${sector}, which is not on our list`)
    }
    return [...new Set(codes)]
  }

  purposes(): string[] {
    const goals = this.list('support_goals')
    const problemsBefore = this.problems.length
    const purposes = goals.flatMap(goal => {
      const goalPurposes = mapped(GOALS, key(goal))
      if (goalPurposes === undefined) this.problem(`support_goals "${goal}" has no mapping`)
      return goalPurposes ?? []
    })
    if (goals.length && !purposes.length && this.problems.length === problemsBefore) {
      this.problem(
        `support_goals ${goals.join(', ')} have no matching purposes, so the scheme would look open to every purpose`,
      )
    }
    for (const purpose of new Set(purposes)) {
      if (!this.allowed.purposes.has(purpose)) {
        this.problem(`the mapping for support_goals uses ${purpose}, which is not on our list`)
      }
    }
    return [...new Set(purposes)]
  }

  /** Countries and regions by name, and local authorities by code, as the API takes them. A county is its districts */
  areas(): SchemeInSet['areas'] {
    const level = this.text('area_level')?.toLowerCase()
    const codes = this.list('area_codes').map(value => value.toUpperCase())
    const ukWide = codes.filter(value => Object.hasOwn(UK_WIDE_AREAS, value))

    // Either would quietly change where the scheme is available
    if (ukWide.length && ukWide.length < codes.length) {
      this.problem(`area_codes mixes UK-wide codes with other areas: ${codes.join(', ')}`)
    } else if (new Set(ukWide).size > 1) {
      this.problem(`area_codes has more than one UK-wide code: ${codes.join(', ')}`)
    }
    if (!codes.length && level !== 'national') {
      this.problem(`area_codes is empty for a ${level ?? 'scheme with no area level'}`)
    }

    const countries = new Set<string>()
    const regions = new Set<string>()
    const localAuthorities = new Set<string>()
    for (const areaCode of new Set(codes.flatMap(value => mapped(UK_WIDE_AREAS, value) ?? [value]))) {
      const area = this.allowed.areas.get(areaCode)
      if (!area) {
        this.problem(`area_codes ${areaCode} is not a current ONS country, region, county or local authority code`)
      } else if (area.level === 'country') {
        countries.add(area.name)
      } else if (area.level === 'region') {
        regions.add(area.name)
      } else if (area.level === 'county') {
        // A county with no districts would leave the scheme open to the whole UK
        if (!area.districts.length) this.problem(`area_codes ${areaCode} is a county with no districts on our list`)
        area.districts.forEach(district => localAuthorities.add(district))
      } else {
        localAuthorities.add(areaCode)
      }
    }

    const listed = (values: Set<string>) => (values.size ? [...values] : undefined)
    if (!countries.size && !regions.size && !localAuthorities.size) return undefined
    return { countries: listed(countries), regions: listed(regions), localAuthorities: listed(localAuthorities) }
  }
}

const orNothing = <T>(values: T[]): T[] | undefined => (values.length ? values : undefined)

/** The details that only one type of funding has. The API refuses those of another type */
function detailsFor(type: string, r: RowReader): Partial<SchemeInSet> {
  if (type === 'loan') {
    return {
      interestRate: r.text('interest_rate_text'),
      repaymentTerm: r.text('repayment_terms_text'),
      fees: r.text('fees'),
    }
  }
  if (type === 'grant') {
    return {
      contribution: r.text('max_project_cost_coverage'),
      paidInArrears: r.yesNo('paid_in_arrears'),
      subsidyControlApplies: r.yesNo('subsidy_control_applies'),
    }
  }
  const investmentType = r.text('investment_type')
  return {
    investmentType: investmentType && (mapped(INVESTMENT_TYPES, key(investmentType)) ?? investmentType),
    ownershipExchangeRequired: r.yesNo('ownership_exchange_required'),
    followOnInvestmentAvailable: r.yesNo('follow_on_investment_available'),
  }
}

function convertRow({ sheet, values }: WorkbookRow, allowed: Allowed): { scheme: SchemeInSet; problems: string[] } {
  // A formula that went wrong is reported, and read as empty, rather than quietly taken as empty
  const formulaErrors = Object.entries(values).filter(
    ([column, value]) => COLUMNS.has(column) && typeof value === 'string' && FORMULA_ERROR.test(value),
  )
  const r = new RowReader(
    { ...values, ...Object.fromEntries(formulaErrors.map(([column]) => [column, null])) },
    allowed,
  )
  formulaErrors.forEach(([column, value]) => r.problem(`${column} has a formula that gives ${String(value)}`))
  const id = r.required('scheme_id')
  if (id && !ID.test(id)) r.problem('scheme_id must use lower case letters and numbers, joined by underscores')
  if (id.length > LONGEST_ID) r.problem(`scheme_id must be ${LONGEST_ID} characters or fewer`)

  const type = SHEETS[sheet]
  const helpType = r.text('help_type')
  if (helpType?.toLowerCase() !== type)
    r.problem(`help_type is ${helpType ?? 'missing'}, but the scheme is on the ${sheet} sheet`)

  const statusText = r.text('status')
  const status = r.choice('status', allowed.statuses, STATUSES)
  if (statusText === undefined) r.problem('status is missing')

  const min = r.amount('min_amount')
  const max = r.amount('max_amount')
  if (min !== undefined && max !== undefined && min > max) r.problem(`min_amount ${min} is more than max_amount ${max}`)

  const checkedOn = r.date('verified_date', { required: true })
  const reviewBy = r.date('review_by_date')
  if (checkedOn && reviewBy && reviewBy < checkedOn)
    r.problem(`review_by_date ${reviewBy} is before verified_date ${checkedOn}`)

  // The API refuses a list that holds the same statement twice
  const eligibility = [...new Set(r.list('summary_criteria'))]
  if (!eligibility.length) r.problem('summary_criteria is missing')
  if (eligibility.length > MOST_ELIGIBILITY_STATEMENTS) {
    r.problem(`summary_criteria has more than ${MOST_ELIGIBILITY_STATEMENTS} statements`)
  }

  const tenure = r.text('premises_tenure')?.toLowerCase()
  if (tenure && !['own', 'rent', 'either'].includes(tenure)) {
    r.problem(`premises_tenure must be own, rent or either, not "${tenure}"`)
  }

  const spendTypes = r.choices('spend_type', allowed.spendTypes, SPEND_TYPES)

  // In the order the old API read them, so that a row's problems are listed in the same order
  const scheme: SchemeInSet = {
    id,
    type,
    name: r.required('scheme_name'),
    provider: r.required('provider_name'),
    summary: r.required('summary_what'),
    whoCanApply: r.text('summary_who'),
    url: r.url('source_url', true) ?? '',
    applicationUrl: r.url('application_url', false),
    status: (status ?? '') as SchemeInSet['status'],
    replacedBy: r.text('successor_id'),
    nextRound: r.text('next_round_signal'),
    // The API keeps what it holds for these when they are left out, so a blank is sent as null, to clear it
    sourceType: r.choice('source_type', allowed.sourceTypes) ?? null,
    amount: min === undefined && max === undefined ? undefined : { min, max },
    matchFundingRequired: r.yesNo('match_funding_required'),
    matchFundingPercent: r.amount('match_funding_percentage', { max: 100 }),
    closesOn: r.date('closing_date', { allowRolling: true }),
    supportSpeed: r.choice('speed_to_support', allowed.supportSpeeds, SUPPORT_SPEEDS) as SchemeInSet['supportSpeed'],
    decisionTime: r.text('decision_time_typical'),
    premisesRequired: r.yesNo('premises_required'),
    premisesTenure: tenure as SchemeInSet['premisesTenure'],
    checkedOn: checkedOn ?? '',
    checkedBy: r.text('verified_by') ?? null,
    statusCheckedOn: r.date('status_checked_date'),
    reviewBy,
    ...detailsFor(type, r),
    sectors: orNothing(r.sectors()),
    purposes: orNothing(r.purposes()),
    areas: r.areas(),
    businessStages: orNothing(r.choices('stage', allowed.businessStages, BUSINESS_STAGES)),
    legalStructures: orNothing(r.choices('entity_types', allowed.legalStructures)),
    spendTypes: orNothing(spendTypes),
    eligibility,
  }

  return { scheme, problems: r.problems }
}

/** Leaves out what has no value, as the API takes a scheme */
function withoutBlanks(scheme: SchemeInSet): SchemeInSet {
  return Object.fromEntries(Object.entries(scheme).filter(([, value]) => value !== undefined)) as SchemeInSet
}

/**
 * Turns the workbook's rows into schemes. With `keepWhoChecked` false, `verified_by` is read but not kept, as when the API
 * does not record who made each change: the API would not keep it, and it is a person's name, so it is not held while
 * the workbook waits to be confirmed.
 */
export function convertWorkbook({ rows, columns }: Workbook, lists: Lists, { keepWhoChecked = true } = {}): Conversion {
  const allowed = allowedFrom(lists)
  const converted = rows.map(row => ({ row, ...convertRow(row, allowed) }))

  // A scheme that appears more than once is reported every time, because there is no way to tell which row is right
  const byId = new Map<string, typeof converted>()
  for (const item of converted) {
    if (item.scheme.id) byId.set(item.scheme.id, [...(byId.get(item.scheme.id) ?? []), item])
  }
  for (const item of converted) {
    const others = (byId.get(item.scheme.id) ?? []).filter(other => other !== item)
    if (others.length) {
      item.problems.push(
        `scheme_id is also used on ${others.map(other => `${other.row.sheet} row ${other.row.row}`).join(', ')}`,
      )
    }
  }

  // A replacement scheme must be another scheme in the workbook, ready to load. Checked again until nothing changes,
  // because a scheme that cannot be loaded stops the one it replaces, and so on along the chain
  const good = new Set(converted.filter(({ problems }) => !problems.length).map(({ scheme }) => scheme.id))
  // Reported on every row, including one with other problems, so that the keeper sees them all at once
  const reported = new Set<(typeof converted)[number]>()
  let changed = true
  while (changed) {
    changed = false
    for (const item of converted) {
      const { scheme, problems } = item
      const { replacedBy } = scheme
      if (replacedBy && !reported.has(item) && (replacedBy === scheme.id || !good.has(replacedBy))) {
        problems.push(
          replacedBy === scheme.id
            ? 'successor_id is the scheme itself'
            : `successor_id ${replacedBy} is not a scheme that can be loaded`,
        )
        reported.add(item)
        good.delete(scheme.id)
        changed = true
      }
    }
  }

  const ignoredColumns = [...new Set(Object.values(columns).flat())].filter(column => !COLUMNS.has(column)).sort()

  return {
    rowCount: rows.length,
    ready: converted
      .filter(({ problems }) => !problems.length)
      .map(({ row, scheme }) => ({
        sheet: row.sheet,
        row: row.row,
        scheme: withoutBlanks(keepWhoChecked ? scheme : { ...scheme, checkedBy: null }),
      })),
    rejected: converted
      .filter(({ problems }) => problems.length)
      .map(({ row, scheme, problems }) => ({
        id: scheme.id || '(no scheme_id)',
        sheet: row.sheet,
        row: row.row,
        problems,
      })),
    ignoredColumns,
  }
}

/** The problems, as text to send to whoever keeps the workbook */
export function problemsReport(fileName: string, { rowCount, ready, rejected, ignoredColumns }: Conversion): string {
  const lines = [`${fileName}: ${rowCount} rows, ${ready.length} can be loaded, ${rejected.length} cannot.`]

  for (const { id, sheet, row, problems } of rejected) {
    lines.push('', `${id} (${sheet} sheet, row ${row})`, ...problems.map(problem => `- ${problem}`))
  }
  if (ignoredColumns.length) lines.push('', `Columns that are not read: ${ignoredColumns.join(', ')}`)

  return `${lines.join('\n')}\n`
}
