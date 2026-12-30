import type { Problem } from '../data/fundingData/fundingDataError'
import type { ChangedScheme, Lists, NewScheme, Scheme } from '../data/fundingData/types'
import { areasTyped } from './areas'
import { LABELS } from './display'

/**
 * The form for one scheme: how a scheme becomes the values of the form's fields, and how the fields sent back become a
 * scheme again. A property whose fields come back as they were sent keeps its value exactly as the API held it, so that
 * a page that changes one thing changes nothing else. This matters for `areas`: a scheme held for a whole county is
 * published with the districts, and must be sent back as it was read to stay held for the county.
 *
 * The form checks only what it must to build a scheme: that what is needed is there, that dates are real dates and
 * that amounts are whole numbers. The funding data API checks every rule when the change is saved, and its problems
 * are shown against these fields with `fieldErrors`.
 */

/** The values of the form's fields, as a browser sends them */
export type FormValues = Record<string, string | string[]>

/** A problem with one field, for the page to show next to it and in the summary at the top */
export interface FieldError {
  /** The ID of the field on the page, to link to */
  href: string
  text: string
}

type Kind =
  | { kind: 'text' }
  | { kind: 'date' }
  | { kind: 'checkboxes'; list: keyof Lists }
  | { kind: 'choice'; list: keyof Lists }
  | { kind: 'premisesTenure' }
  | { kind: 'yesNo' }
  | { kind: 'whole'; min: number; max: number }
  | { kind: 'lines' }

type Field = Kind & {
  property: string
  /** Needed in every scheme */
  required?: boolean
  /** Only for this type of scheme */
  forType?: string
  /** What to say when it is needed and missing, where the usual words do not read well */
  missing?: string
}

/** Each property the form changes, in the order the form asks for them. `type`, `id` and `origin` never change */
const FIELDS: Field[] = [
  { property: 'name', kind: 'text', required: true },
  { property: 'provider', kind: 'text', required: true },
  { property: 'summary', kind: 'text', required: true },
  { property: 'whoCanApply', kind: 'text' },
  { property: 'url', kind: 'text', required: true },
  { property: 'applicationUrl', kind: 'text' },
  { property: 'sourceType', kind: 'choice', list: 'sourceTypes' },
  { property: 'status', kind: 'choice', list: 'statuses', required: true },
  { property: 'statusCheckedOn', kind: 'date' },
  { property: 'replacedBy', kind: 'text' },
  { property: 'nextRound', kind: 'text' },
  { property: 'checkedOn', kind: 'date', required: true, missing: 'Enter the date its details were last checked' },
  { property: 'reviewBy', kind: 'date' },
  { property: 'closesOn', kind: 'date' },
  { property: 'sectors', kind: 'checkboxes', list: 'sectors' },
  { property: 'purposes', kind: 'checkboxes', list: 'purposes' },
  { property: 'businessStages', kind: 'checkboxes', list: 'businessStages' },
  { property: 'legalStructures', kind: 'checkboxes', list: 'legalStructures' },
  { property: 'spendTypes', kind: 'checkboxes', list: 'spendTypes' },
  { property: 'supportSpeed', kind: 'choice', list: 'supportSpeeds' },
  { property: 'decisionTime', kind: 'text' },
  { property: 'matchFundingRequired', kind: 'yesNo' },
  { property: 'matchFundingPercent', kind: 'whole', min: 0, max: 100 },
  { property: 'premisesRequired', kind: 'yesNo' },
  { property: 'premisesTenure', kind: 'premisesTenure' },
  { property: 'interestRate', kind: 'text', forType: 'loan' },
  { property: 'repaymentTerm', kind: 'text', forType: 'loan' },
  { property: 'fees', kind: 'text', forType: 'loan' },
  { property: 'contribution', kind: 'text', forType: 'grant' },
  { property: 'paidInArrears', kind: 'yesNo', forType: 'grant' },
  { property: 'subsidyControlApplies', kind: 'yesNo', forType: 'grant' },
  { property: 'investmentType', kind: 'text', forType: 'equity' },
  { property: 'ownershipExchangeRequired', kind: 'yesNo', forType: 'equity' },
  { property: 'followOnInvestmentAvailable', kind: 'yesNo', forType: 'equity' },
  { property: 'eligibility', kind: 'lines', required: true },
]

/** The most an amount can be, as the API's rules say */
const MOST_POUNDS = 2_147_483_647

export const PREMISES_TENURES = [
  { code: 'own', name: 'Owned' },
  { code: 'rent', name: 'Rented' },
  { code: 'either', name: 'Either' },
]

const DATE_PARTS = ['day', 'month', 'year'] as const

const YES_NO = new Map<unknown, string>([
  [true, 'yes'],
  [false, 'no'],
])
const ANSWERS = new Map<string, boolean>([
  ['yes', true],
  ['no', false],
])

/** Lower case, for the error messages, except where a label starts with a name */
const lowerFirst = (label: string) => label.charAt(0).toLowerCase() + label.slice(1)

const labelOf = (property: string) => LABELS[property] ?? property

/** The fields a scheme of this type has */
export const fieldsFor = (type: string): Field[] => FIELDS.filter(field => !field.forType || field.forType === type)

const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''))
const many = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : [value ?? '']).map(item => item.trim()).filter(Boolean)
const tidy = (value: string) => value.replace(/\r\n?/g, '\n').trim()

// ---------------------------------------------------------------------------------------------------------------------
// From a scheme to the form

type Areas = { countries?: string[] | null; regions?: string[] | null; localAuthorities?: string[] | null }

function areaValues(areas: Areas | null | undefined, lists: Lists): FormValues {
  const names = new Map(lists.areas.map(area => [area.code, area.name]))
  return {
    countries: [...(areas?.countries ?? [])],
    regions: [...(areas?.regions ?? [])],
    localAuthorities: (areas?.localAuthorities ?? []).map(code => names.get(code) ?? code).join('\n'),
  }
}

function amountValues(amount: { min?: number | null; max?: number | null } | null | undefined): FormValues {
  return {
    amountMin: amount?.min != null ? String(amount.min) : '',
    amountMax: amount?.max != null ? String(amount.max) : '',
  }
}

function fieldValues(field: Field, value: unknown): FormValues {
  const { property } = field
  switch (field.kind) {
    case 'date': {
      const [year, month, day] = typeof value === 'string' ? value.split('-') : []
      return {
        [`${property}-day`]: day ? String(Number(day)) : '',
        [`${property}-month`]: month ? String(Number(month)) : '',
        [`${property}-year`]: year ?? '',
      }
    }
    case 'checkboxes':
      return { [property]: Array.isArray(value) ? value.map(String) : [] }
    case 'yesNo':
      return { [property]: YES_NO.get(value as boolean | null | undefined) ?? '' }
    case 'lines':
      return { [property]: Array.isArray(value) ? value.join('\n') : '' }
    default:
      return { [property]: value == null ? '' : String(value) }
  }
}

/** The values of the form's fields for a scheme, and how it was found, which is held but not published */
export function toForm(scheme: Scheme, sourceType: string | null | undefined, lists: Lists): FormValues {
  const values = { ...scheme, sourceType } as Record<string, unknown>
  return Object.assign(
    {},
    ...fieldsFor(scheme.type).map(field => fieldValues(field, values[field.property])),
    areaValues(scheme.areas as Areas | null | undefined, lists),
    amountValues(scheme.amount),
  ) as FormValues
}

/** The values of every field, whatever the type of scheme, for a form where the type can still change */
export function valuesForEveryField(values: Record<string, unknown>, lists: Lists): FormValues {
  return Object.assign(
    { id: typeof values.id === 'string' ? values.id : '', type: typeof values.type === 'string' ? values.type : '' },
    ...FIELDS.map(field => fieldValues(field, values[field.property])),
    areaValues(values.areas as Areas | null | undefined, lists),
    amountValues(values.amount as { min?: number | null; max?: number | null } | null | undefined),
  ) as FormValues
}

// ---------------------------------------------------------------------------------------------------------------------
// From the form to a scheme

/** The names of a field's values, to compare what was sent with what the form was given */
function namesOf(field: Field): string[] {
  return field.kind === 'date' ? DATE_PARTS.map(part => `${field.property}-${part}`) : [field.property]
}

/** Whether these fields hold the same in both */
export const isSame = (sent: FormValues, given: FormValues, names: string[]): boolean =>
  names.every(name => normalised(sent[name]) === normalised(given[name]))

/** A field's value for comparing. A browser sends one ticked box as text and none at all, not as a list */
function normalised(value: string | string[] | undefined): string {
  return Array.isArray(value) ? [...many(value)].sort().join('\n') : tidy(value ?? '')
}

interface Parsed {
  value?: unknown
  error?: FieldError
}

function dateFrom(sent: FormValues, field: Field): Parsed {
  const { property } = field
  const [day, month, year] = DATE_PARTS.map(part => one(sent[`${property}-${part}`]).trim())
  const href = `#${property}-day`
  const label = lowerFirst(labelOf(property))
  if (!day && !month && !year) {
    return field.required ? { error: { href, text: field.missing ?? `Enter ${label}` } } : { value: null }
  }
  if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^\d{4}$/.test(year)) {
    return { error: { href, text: `${labelOf(property)} must be a real date, such as 27 3 2026` } }
  }
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  if (date.getUTCDate() !== Number(day) || date.getUTCMonth() !== Number(month) - 1) {
    return { error: { href, text: `${labelOf(property)} must be a real date, such as 27 3 2026` } }
  }
  return { value: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` }
}

function wholeFrom(text: string, label: string, href: string, min: number, max: number): Parsed {
  const cleaned = text.replace(/[£,\s]/g, '')
  if (!cleaned) return { value: null }
  if (!/^\d+$/.test(cleaned) || Number(cleaned) < min || Number(cleaned) > max) {
    return {
      error: {
        href,
        text: `${label} must be a whole number from ${min.toLocaleString('en-GB')} to ${max.toLocaleString('en-GB')}`,
      },
    }
  }
  return { value: Number(cleaned) }
}

function fieldFrom(field: Field, sent: FormValues, lists: Lists): Parsed {
  const { property } = field
  const href = `#${property}`
  const label = lowerFirst(labelOf(property))
  switch (field.kind) {
    case 'date':
      return dateFrom(sent, field)
    case 'checkboxes': {
      const allowed = new Set((lists[field.list] as Array<{ code: string }>).map(item => item.code))
      const chosen = [...new Set(many(sent[property]))]
      return chosen.every(code => allowed.has(code))
        ? { value: chosen.length ? chosen : null }
        : { error: { href, text: `Choose ${label} from the list` } }
    }
    case 'choice':
    case 'premisesTenure': {
      const code = one(sent[property]).trim()
      if (!code) return field.required ? { error: { href, text: `Choose the ${label}` } } : { value: null }
      const allowed = field.kind === 'choice' ? (lists[field.list] as Array<{ code: string }>) : PREMISES_TENURES
      return allowed.some(item => item.code === code)
        ? { value: code }
        : { error: { href, text: `Choose the ${label} from the list` } }
    }
    case 'yesNo': {
      const answer = one(sent[property])
      return { value: ANSWERS.get(answer) ?? null }
    }
    case 'whole':
      return wholeFrom(one(sent[property]), labelOf(property), href, field.min, field.max)
    case 'lines': {
      const lines = tidy(one(sent[property]))
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
      if (!lines.length && field.required) return { error: { href, text: `Enter at least one ${label} statement` } }
      return { value: lines.length ? lines : null }
    }
    default: {
      const text = tidy(one(sent[property]))
      if (!text && field.required) return { error: { href, text: `Enter the ${label}` } }
      return { value: text || null }
    }
  }
}

function areasFrom(sent: FormValues, lists: Lists): Parsed {
  const named = (level: string) => new Set(lists.areas.filter(area => area.level === level).map(area => area.name))
  const countries = [...new Set(many(sent.countries))]
  const regions = [...new Set(many(sent.regions))]
  if (!countries.every(name => named('country').has(name))) {
    return { error: { href: '#countries', text: 'Choose the countries from the list' } }
  }
  if (!regions.every(name => named('region').has(name))) {
    return { error: { href: '#regions', text: 'Choose the regions from the list' } }
  }
  const typed = areasTyped(one(sent.localAuthorities), lists)
  if (typed.problems.length) {
    const { problems: shown, moreProblems: more } = typed
    if (more) shown.push(`There ${more === 1 ? 'is 1 more problem' : `are ${more} more problems`} like this`)
    return {
      error: {
        href: '#localAuthorities',
        text: shown.reduce((all, next) => `${all}${all.endsWith('?') ? '' : '.'} ${next}`),
      },
    }
  }
  // A country or region that was typed counts as ticked
  countries.push(...typed.countries.filter(name => !countries.includes(name)))
  regions.push(...typed.regions.filter(name => !regions.includes(name)))
  const codes = typed.localAuthorities
  if (!countries.length && !regions.length && !codes.length) return { value: null }
  return {
    value: {
      ...(countries.length ? { countries } : {}),
      ...(regions.length ? { regions } : {}),
      ...(codes.length ? { localAuthorities: codes } : {}),
    },
  }
}

function amountFrom(sent: FormValues): { value?: unknown; errors: FieldError[] } {
  const min = wholeFrom(one(sent.amountMin), 'The smallest amount', '#amountMin', 0, MOST_POUNDS)
  const max = wholeFrom(one(sent.amountMax), 'The largest amount', '#amountMax', 0, MOST_POUNDS)
  const errors = [min.error, max.error].filter((error): error is FieldError => Boolean(error))
  if (errors.length) return { errors }
  if (min.value != null && max.value != null && (min.value as number) > (max.value as number)) {
    return { errors: [{ href: '#amountMin', text: 'The smallest amount must not be more than the largest' }] }
  }
  if (min.value == null && max.value == null) return { value: null, errors }
  return {
    value: { ...(min.value != null ? { min: min.value } : {}), ...(max.value != null ? { max: max.value } : {}) },
    errors,
  }
}

const AREA_FIELDS = ['countries', 'regions', 'localAuthorities']

/** Every property with fields on the form, but the amount, which has two ends, and the ID and type, which come first */
export const PROPERTIES = [...FIELDS.map(field => field.property), 'areas']

const fieldNamed = (property: string) => FIELDS.find(field => field.property === property)

/** Whether it is answered by choosing one of a few, where "Not known" is one of them unless it is needed */
export const isChoice = (property: string): boolean =>
  ['choice', 'premisesTenure', 'yesNo'].includes(fieldNamed(property)?.kind ?? '')

/** Whether every scheme must have it */
export const isNeeded = (property: string): boolean => fieldNamed(property)?.required ?? false

/** The only type of scheme that has it, or undefined if every type does */
export const typeWith = (property: string): string | undefined => fieldNamed(property)?.forType

/** What was entered for one property. Nothing entered is null, or an error if `needed` */
export function enteredFor(property: string, sent: FormValues, lists: Lists, needed = false): Parsed {
  const field = fieldNamed(property)
  return field ? fieldFrom({ ...field, required: needed }, sent, lists) : areasFrom(sent, lists)
}

/** The names of the form's fields for one property */
export function fieldsOf(property: string): string[] {
  const field = fieldNamed(property)
  return field ? namesOf(field) : AREA_FIELDS
}

/** Whether what was entered for one property is as the form was given it */
export const isAsGiven = (property: string, sent: FormValues, given: FormValues): boolean =>
  isSame(sent, given, fieldsOf(property))

/** What was entered for the two ends of the amount */
export function amountEntered(sent: FormValues): { min: number | null; max: number | null; errors: FieldError[] } {
  const { value, errors } = amountFrom(sent)
  const { min = null, max = null } = (value ?? {}) as { min?: number; max?: number }
  return { min, max, errors }
}

export interface FromForm {
  /** The whole scheme to send. Left out when there are errors */
  scheme?: ChangedScheme
  errors: FieldError[]
}

/** Sorts errors in the order of the form. Where and the amounts come after the types of organisation */
export function downTheForm(a: FieldError, b: FieldError): number {
  const names = FIELDS.flatMap(namesOf)
  const after = names.indexOf('legalStructures') + 1
  const order = [
    'id',
    'type',
    ...names.slice(0, after),
    ...AREA_FIELDS,
    'amountMin',
    'amountMax',
    ...names.slice(after),
  ]
  const place = (error: FieldError) => {
    const at = order.indexOf(error.href.slice(1))
    return at >= 0 ? at : order.length
  }
  return place(a) - place(b)
}

/**
 * The scheme as the person left the form, built on the scheme as it was read so that nothing the form does not show is
 * lost. `given` is what the form was filled with: a property whose fields are as they were keeps its value as it was
 * held. How it was found is sent only if it changed, because the API keeps it when it is left out.
 *
 * For a new scheme there is nothing as it was, so `given` is left out and every field is read
 */
export function fromForm(sent: FormValues, scheme: Scheme, given: FormValues | undefined, lists: Lists): FromForm {
  const errors: FieldError[] = []
  const changed: Record<string, unknown> = structuredClone(scheme) as unknown as Record<string, unknown>

  fieldsFor(scheme.type).forEach(field => {
    if (given && isSame(sent, given, namesOf(field))) {
      return
    }
    const parsed = fieldFrom(field, sent, lists)
    if (parsed.error) errors.push(parsed.error)
    else changed[field.property] = parsed.value
  })

  if (!given || !isSame(sent, given, ['countries', 'regions', 'localAuthorities'])) {
    const areas = areasFrom(sent, lists)
    if (areas.error) errors.push(areas.error)
    else changed.areas = areas.value
  }
  if (!given || !isSame(sent, given, ['amountMin', 'amountMax'])) {
    const amount = amountFrom(sent)
    errors.push(...amount.errors)
    if (!amount.errors.length) changed.amount = amount.value
  }

  errors.sort(downTheForm)
  return errors.length ? { errors } : { scheme: changed as unknown as ChangedScheme, errors }
}

/** The questions for a type of scheme, with the fields of each */
const questionsFor = (type: string): Array<[property: string, fields: string[]]> => [
  ...fieldsFor(type).map((field): [string, string[]] => [field.property, namesOf(field)]),
  ['areas', AREA_FIELDS],
  ['amount', ['amountMin']],
  ['amount', ['amountMax']],
]

/**
 * The form for a scheme that changed while the person was working on it. Each question they changed stays as they left
 * it, and the others are as they are now. Each end of the amount counts as a question.
 *
 * @param given what the form was given when it was opened. Without it, everything entered is kept
 */
export function onLatest(
  sent: FormValues,
  given: FormValues | undefined,
  latest: FormValues,
  type: string,
): FormValues {
  if (!given) return sent
  const values: FormValues = {}
  questionsFor(type).forEach(([, fields]) => {
    const from = isSame(sent, given, fields) ? latest : sent
    fields.forEach(name => {
      values[name] = from[name] ?? ''
    })
  })
  return values
}

/** The properties whose answers are not the same in two forms for a type of scheme */
export function differing(form: FormValues, other: FormValues, type: string): string[] {
  const names = questionsFor(type)
    .filter(([, fields]) => !isSame(form, other, fields))
    .map(([property]) => property)
  return [...new Set(names)]
}

/** The fields that take more than one value: the checkboxes */
const LIST_FIELDS = [
  ...FIELDS.filter(field => field.kind === 'checkboxes').map(field => field.property),
  'countries',
  'regions',
]

/**
 * The values ready for the page. A browser sends one ticked box as text, and the GOV.UK checkboxes would match text by
 * part, ticking "Engineering" for "Specialist engineering". So each set of checkboxes is given a list
 */
export function forPage(values: FormValues): FormValues {
  const shown = { ...values }
  LIST_FIELDS.forEach(name => {
    shown[name] = many(values[name])
  })
  return shown
}

/** An ID as the API takes it: lower case letters and numbers, joined by hyphens or underscores */
const ID = /^[a-z0-9]+([_-][a-z0-9]+)*$/
const LONGEST_ID = 100

/** What is wrong with an ID for a new scheme, or undefined if nothing is */
export function idProblem(id: string): string | undefined {
  if (!id) return 'Enter an ID for the scheme'
  if (id === 'new') return 'The ID cannot be "new", because that is the address of this page. Choose another'
  if (id.length > LONGEST_ID || !ID.test(id)) {
    return `The ID must be lower case letters and numbers, joined by hyphens or underscores, and at most ${LONGEST_ID} characters`
  }
  return undefined
}

export const CHOOSE_TYPE = 'Choose whether it is a loan, a grant or equity investment'

export interface FromNewForm {
  scheme?: NewScheme
  errors: FieldError[]
}

/**
 * A new scheme from the form that adds one. Its ID and type come first, because the type decides which details it can
 * have. Details for other types are not kept. A scheme added here is entered by hand
 */
export function newSchemeFrom(sent: FormValues, lists: Lists): FromNewForm {
  const errors: FieldError[] = []
  const id = one(sent.id).trim()
  const type = one(sent.type).trim()
  const problem = idProblem(id)
  if (problem) errors.push({ href: '#id', text: problem })
  if (!lists.fundingTypes.some(item => item.code === type)) {
    errors.push({ href: '#type', text: CHOOSE_TYPE })
  }
  const base = { id, type } as unknown as Scheme
  const { scheme, errors: fieldErrorsFound } = fromForm(sent, base, undefined, lists)
  errors.push(...fieldErrorsFound)
  if (errors.length || !scheme) return { errors }
  return { scheme: { ...(scheme as unknown as NewScheme), origin: { kind: 'entered-by-hand' } }, errors }
}

// ---------------------------------------------------------------------------------------------------------------------
// The API's problems, against the fields

const DATES = new Set(FIELDS.filter(field => field.kind === 'date').map(field => field.property))
const IN_FORM = new Set(FIELDS.map(field => field.property))

/** The field on the page that a problem the API found is about, such as amountMin for "amount.min" */
function hrefFor(field: string | undefined, adding: boolean): string | undefined {
  if (!field) return undefined
  const [first, second] = field.split('.')
  if (first === 'amount') return second === 'max' ? '#amountMax' : '#amountMin'
  if (first === 'areas') {
    return second === 'countries' || second === 'regions' ? `#${second}` : '#localAuthorities'
  }
  if (DATES.has(first)) return `#${first}-day`
  // Only on the page that adds a scheme
  if (first === 'id' || first === 'type') return adding ? `#${first}` : undefined
  return IN_FORM.has(first) ? `#${first}` : undefined
}

/**
 * The problems the API found, each against the field it is about where there is one. A problem that is about no field
 * on the page, such as one about the whole scheme, is given with no link
 */
export function fieldErrors(problems: Problem[], adding = false): { errors: FieldError[]; others: string[] } {
  const errors: FieldError[] = []
  const others: string[] = []
  problems.forEach(problem => {
    const href = hrefFor(problem.field, adding)
    if (href) {
      const label = problem.field ? labelFor(problem.field) : ''
      errors.push({ href, text: label ? `${label}: ${problem.message}` : problem.message })
    } else {
      others.push(problem.field ? `${problem.field}: ${problem.message}` : problem.message)
    }
  })
  return { errors, others }
}

/** A label for a problem's field, such as "Amount" for "amount.min" */
function labelFor(field: string): string {
  const [first] = field.split('.')
  return first === 'id' ? 'ID' : labelOf(first)
}

/** The errors by field ID, for each field on the page to show its own */
export function errorsByField(errors: FieldError[]): Record<string, string> {
  const byField: Record<string, string> = {}
  errors.forEach(error => {
    const id = error.href.slice(1).replace(/-day$/, '')
    byField[id] = byField[id] ? `${byField[id]}. ${error.text}` : error.text
  })
  return byField
}
